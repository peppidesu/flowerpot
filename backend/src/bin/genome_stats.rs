//! Dev tool: print genome spread statistics for the calibration sentences with the configured embedder.
//!
//!   cargo run --release --bin genome_stats            # real model if available (FLOWERPOT_EMBEDDER=hash for the fallback)
//!   K=30 cargo run --release --bin genome_stats       # try another gain

use flowerpot_backend::embed::{EMBED_DIM, EmbedderChoice, default_model_dir, load_embedder};
use flowerpot_backend::genome::{CALIBRATION_SENTENCES, K, Projections};

fn main() {
    let choice = EmbedderChoice::parse(&std::env::var("FLOWERPOT_EMBEDDER").unwrap_or_default())
        .unwrap_or_else(|e| panic!("{e}"));
    let dir = std::env::var_os("FLOWERPOT_MODEL_DIR").map(Into::into).unwrap_or_else(default_model_dir);
    let embedder = load_embedder(choice, &dir).unwrap_or_else(|e| panic!("{e}"));
    let k: f64 = std::env::var("K").ok().and_then(|v| v.parse().ok()).unwrap_or(K);
    println!("embedder: {}   K = {k}", embedder.name());

    let proj = Projections::new(EMBED_DIM);
    let genomes: Vec<Vec<f32>> =
        CALIBRATION_SENTENCES.iter().map(|s| proj.genome_with_gain(&embedder.embed(s).expect("embed"), k)).collect();

    println!("\nper-gene stats over {} sentences", genomes.len());
    println!("gene    min    max   mean    std");
    let (mut all_min, mut all_max, mut std_sum) = (1f32, 0f32, 0f32);
    for i in 0..16 {
        let col: Vec<f32> = genomes.iter().map(|g| g[i]).collect();
        let n = col.len() as f32;
        let mean = col.iter().sum::<f32>() / n;
        let std = (col.iter().map(|v| (v - mean).powi(2)).sum::<f32>() / n).sqrt();
        let (mn, mx) = col.iter().fold((1f32, 0f32), |(a, b), v| (a.min(*v), b.max(*v)));
        all_min = all_min.min(mn);
        all_max = all_max.max(mx);
        std_sum += std;
        println!("{i:>4} {mn:>6.3} {mx:>6.3} {mean:>6.3} {std:>6.3}");
    }
    println!("\noverall min {all_min:.3}  max {all_max:.3}  mean per-gene std {:.3}", std_sum / 16.0);

    println!("\ngenomes:");
    for (s, g) in CALIBRATION_SENTENCES.iter().zip(&genomes) {
        let short: String = s.chars().take(40).collect();
        let g: Vec<String> = g.iter().map(|v| format!("{v:.2}")).collect();
        println!("{short:<42} {}", g.join(" "));
    }
}
