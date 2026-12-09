//! Genome behaviour with the REAL all-MiniLM-L6-v2 model (candle). Uses the model cache
//! (`FLOWERPOT_MODEL_DIR`, default ~/.cache/flowerpot/models) and downloads it if missing. If the model cannot
//! be loaded (offline CI), the tests print a notice and pass vacuously; the hash-embedder tests in
//! `src/genome.rs` still cover the pipeline. Run with `-- --nocapture` to see the numbers.

use flowerpot_backend::embed::{EMBED_DIM, Embedder, EmbedderChoice, default_model_dir, load_embedder};
use flowerpot_backend::genome::{CALIBRATION_SENTENCES, Projections, genome_distance};

fn model() -> Option<std::sync::Arc<dyn Embedder>> {
    let dir = std::env::var_os("FLOWERPOT_MODEL_DIR").map(Into::into).unwrap_or_else(default_model_dir);
    match load_embedder(EmbedderChoice::Model, &dir) {
        Ok(e) => Some(e),
        Err(e) => {
            eprintln!("SKIPPING real-model test: {e}");
            None
        }
    }
}

fn dot(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

#[test]
fn embeddings_are_unit_length_and_semantic() {
    let Some(m) = model() else { return };
    assert_eq!(m.name(), "all-MiniLM-L6-v2");
    let a = m.embed("The deploy pipeline is painfully slow").unwrap();
    let b = m.embed("Our CI builds take forever to finish").unwrap();
    let c = m.embed("The cake at the party was delicious").unwrap();
    assert_eq!(a.len(), EMBED_DIM);
    assert!((dot(&a, &a) - 1.0).abs() < 1e-3);
    println!("cos(similar) = {:.3}   cos(unrelated) = {:.3}", dot(&a, &b), dot(&a, &c));
    assert!(dot(&a, &b) > dot(&a, &c) + 0.2);
    // deterministic
    assert_eq!(a, m.embed("The deploy pipeline is painfully slow").unwrap());
    // very long input is truncated, not an error
    assert!(m.embed(&"word ".repeat(2000)).is_ok());
}

#[test]
fn similar_sentences_have_closer_genomes() {
    let Some(m) = model() else { return };
    let p = Projections::new(EMBED_DIM);
    let g = |s: &str| p.genome(&m.embed(s).unwrap());

    // (anchor, paraphrase, unrelated)
    let triples = [
        (
            "The deploy pipeline is painfully slow",
            "Our CI builds take forever to finish",
            "The cake at the party was delicious",
        ),
        (
            "Great teamwork this sprint",
            "Everyone collaborated really well lately",
            "The printer on the second floor is broken",
        ),
        ("Too many meetings every day", "My calendar is full of pointless calls", "I loved the new coffee machine"),
        (
            "What if we paired on every bug fix?",
            "Idea: pair programming for all defects",
            "The office was freezing on Tuesday",
        ),
        ("Documentation is out of date", "The docs are stale and wrong", "Thanks for organising the team dinner"),
        (
            "Customers loved the demo",
            "The client was thrilled with our presentation",
            "The build server ran out of disk space",
        ),
    ];
    let mut ratios = Vec::new();
    let mut wins = 0;
    for (a, b, c) in triples {
        let (ga, gb, gc) = (g(a), g(b), g(c));
        let (near, far) = (genome_distance(&ga, &gb), genome_distance(&ga, &gc));
        println!("near {near:.3}  far {far:.3}   {a:?}");
        wins += usize::from(near < far);
        ratios.push(near / far);
    }
    let mean_ratio = ratios.iter().sum::<f32>() / ratios.len() as f32;
    println!("wins {wins}/{}, mean near/far ratio {mean_ratio:.3}", triples.len());
    assert!(wins >= triples.len() - 1, "paraphrases should nearly always be closer");
    assert!(mean_ratio < 0.8);

    // identical text -> identical genome
    assert_eq!(g("same"), g("same"));
}

#[test]
fn genome_spread_matches_calibration_target() {
    let Some(m) = model() else { return };
    let p = Projections::new(EMBED_DIM);
    let genomes: Vec<Vec<f32>> = CALIBRATION_SENTENCES.iter().map(|s| p.genome(&m.embed(s).unwrap())).collect();
    let all: Vec<f32> = genomes.iter().flatten().copied().collect();
    let (min, max) = all.iter().fold((1f32, 0f32), |(a, b), v| (a.min(*v), b.max(*v)));
    let mean = all.iter().sum::<f32>() / all.len() as f32;
    let std = (all.iter().map(|v| (v - mean).powi(2)).sum::<f32>() / all.len() as f32).sqrt();
    println!("genome values: min {min:.3} max {max:.3} mean {mean:.3} std {std:.3}");
    assert!(min < 0.12 && max > 0.88, "genes should span most of [0,1]");
    assert!(min > 0.0 && max < 1.0, "sigmoid should not saturate completely");
    assert!(std > 0.15, "genes should be well spread");
    // no gene is stuck
    for i in 0..16 {
        let col: Vec<f32> = genomes.iter().map(|g| g[i]).collect();
        let (mn, mx) = col.iter().fold((1f32, 0f32), |(a, b), v| (a.min(*v), b.max(*v)));
        assert!(mx - mn > 0.3, "gene {i} barely varies: {mn}..{mx}");
    }
}
