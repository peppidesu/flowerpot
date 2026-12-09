//! Embedding -> genome: 16 floats in `[0,1]`, `genome[i] = sigmoid(K * dot(e, P_i))` rounded to 4 decimals.
//!
//! `P_i` are 16 fixed pseudo-random unit vectors generated from a hand-rolled splitmix64 stream with a
//! constant seed (no thread RNG, no platform dependence: only integer maths and add/sub on floats).
//!
//! # Calibrating `K`
//!
//! For an L2-normalised embedding `e` and a random unit vector `P`, `dot(e, P)` is roughly N(0, 1/384), i.e.
//! a standard deviation of about 0.05, and the sentences in a retro all live in one fairly narrow cone of the
//! embedding space, so the spread *between notes* is smaller still. `K` is the gain that stretches that
//! tiny range over most of `(0, 1)`. It was calibrated empirically with
//! `cargo run --release --bin genome_stats` (see `src/bin/genome_stats.rs`), which prints per-gene
//! min/max/mean/std over [`CALIBRATION_SENTENCES`] (positive, negative, ideas, short, long). The value
//! below (`K = 22`) was chosen so that, with the real MiniLM model, the genes of those sentences cover roughly
//! `[0.05, 0.95]` with a mean std around 0.2 (numbers in the `K` doc comment).

use crate::protocol::GENOME_LEN;

/// Gain `K` for `sigmoid(K * dot)`. See module docs for how it was calibrated.
///
/// Calibration results on [`CALIBRATION_SENTENCES`] (`cargo run --release --bin genome_stats`, `K=<n>` overrides):
///
/// | K  | all-MiniLM-L6-v2 min..max | mean per-gene std |
/// |----|---------------------------|-------------------|
/// | 14 | 0.149 .. 0.917            | 0.140             |
/// | 18 | 0.097 .. 0.956            | 0.171             |
/// | 22 | 0.061 .. 0.978            | 0.198  (chosen)   |
/// | 48 | 0.003 .. 1.000            | 0.309 (saturates)  |
///
/// `K = 22` gives the target spread of roughly `[0.05, 0.95]`; the hash fallback embedder lands in the same
/// range at this gain, so a single constant serves both.
pub const K: f64 = 22.0;

const SEED: u64 = 0xF107_E4C0_FFEE;

/// Fixed sample set used for calibration (and by the `genome_stats` dev tool).
pub const CALIBRATION_SENTENCES: [&str; 18] = [
    "Great teamwork this sprint, everyone really pulled together!",
    "Loved the demo, the customer was thrilled.",
    "Thanks Sam for staying late to help me fix the release.",
    "The new onboarding doc saved me hours.",
    "Nice!",
    "The deploy pipeline is painfully slow and keeps failing at random.",
    "Too many meetings, I never get a block of focus time.",
    "Requirements changed three times in the last week without anyone telling QA.",
    "Flaky tests.",
    "Nobody owns the on-call rota and it always lands on the same two people.",
    "What if we let customers vote on the roadmap directly inside the app?",
    "Idea: a weekly no-meeting afternoon for deep work.",
    "Pair-program on every bug fix for a month and measure the effect on regressions.",
    "Automatic changelog generation from commit messages.",
    "Lunch was delicious and the weather was lovely on Friday.",
    "We spent most of the retrospective arguing about the definition of done, which in the end only led to a longer document that nobody will read, while the actual blockers on the payment integration stayed untouched for yet another sprint.",
    "Code review turnaround went from two days to a few hours since we introduced the review rota, which made merging so much less stressful for everybody involved.",
    "Docs are out of date.",
];

#[derive(Debug, Clone)]
pub struct Projections {
    vectors: Vec<Vec<f64>>,
}

struct SplitMix64(u64);

impl SplitMix64 {
    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    /// Uniform in [0,1) with 53 bits.
    fn next_f64(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / (1u64 << 53) as f64
    }

    /// Approximately standard normal (Irwin-Hall: sum of 12 uniforms minus 6). Only +/- so it is
    /// bit-for-bit reproducible everywhere.
    fn next_gauss(&mut self) -> f64 {
        (0..12).map(|_| self.next_f64()).sum::<f64>() - 6.0
    }
}

impl Projections {
    pub fn new(dim: usize) -> Self {
        let mut rng = SplitMix64(SEED);
        let vectors = (0..GENOME_LEN)
            .map(|_| {
                let mut v: Vec<f64> = (0..dim).map(|_| rng.next_gauss()).collect();
                let norm = v.iter().map(|x| x * x).sum::<f64>().sqrt();
                for x in &mut v {
                    *x /= norm;
                }
                v
            })
            .collect();
        Self { vectors }
    }

    /// Genome for an (L2-normalised) embedding. Always `GENOME_LEN` values in `[0,1]`, 4 decimals.
    pub fn genome(&self, embedding: &[f32]) -> Vec<f32> {
        self.genome_with_gain(embedding, K)
    }

    /// Same as [`Projections::genome`] with an explicit gain (used by the calibration tool).
    pub fn genome_with_gain(&self, embedding: &[f32], k: f64) -> Vec<f32> {
        self.vectors
            .iter()
            .map(|p| {
                let dot: f64 = p.iter().zip(embedding).map(|(a, b)| a * f64::from(*b)).sum();
                round4(sigmoid(k * dot))
            })
            .collect()
    }
}

fn sigmoid(x: f64) -> f64 {
    1.0 / (1.0 + (-x).exp())
}

fn round4(v: f64) -> f32 {
    ((v.clamp(0.0, 1.0) * 10_000.0).round() / 10_000.0) as f32
}

/// Euclidean distance between two genomes.
pub fn genome_distance(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(x, y)| (x - y) * (x - y)).sum::<f32>().sqrt()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::embed::hash::HashEmbedder;
    use crate::embed::{EMBED_DIM, Embedder};

    #[test]
    fn projections_are_deterministic_unit_vectors() {
        let a = Projections::new(EMBED_DIM);
        let b = Projections::new(EMBED_DIM);
        assert_eq!(a.vectors, b.vectors);
        assert_eq!(a.vectors.len(), GENOME_LEN);
        for v in &a.vectors {
            assert_eq!(v.len(), EMBED_DIM);
            let n: f64 = v.iter().map(|x| x * x).sum::<f64>().sqrt();
            assert!((n - 1.0).abs() < 1e-9);
        }
        // Pinned first components so an accidental change of seed/algorithm is caught: the frontend art
        // and stored genomes depend on these staying put.
        // (Literal values: comparing against a second `Projections::new` would pin nothing.)
        assert_eq!(a.vectors[0][0], 0.054838821353725614);
        assert_eq!(a.vectors[0][1], -0.028108984862474973);
        assert_eq!(a.vectors[15][383], -0.058240414380325956);
        // Different projections are roughly orthogonal.
        let d: f64 = a.vectors[0].iter().zip(&a.vectors[1]).map(|(x, y)| x * y).sum();
        assert!(d.abs() < 0.3);
    }

    /// End-to-end pin of embed -> project -> sigmoid -> round with the deterministic fallback embedder.
    #[test]
    fn genome_pinned_for_hash_embedder() {
        let g = Projections::new(EMBED_DIM)
            .genome(&HashEmbedder::new().embed("The deploy pipeline is flaky and slow").unwrap());
        let want = [
            0.2145, 0.2004, 0.8128, 0.7774, 0.3981, 0.2442, 0.2343, 0.1951, 0.1717, 0.6406, 0.8594, 0.1698, 0.4859,
            0.2656, 0.367, 0.1121,
        ];
        assert_eq!(g, want);
    }

    #[test]
    fn genome_shape_range_and_rounding() {
        let p = Projections::new(EMBED_DIM);
        let e = HashEmbedder::new();
        for s in CALIBRATION_SENTENCES {
            let g = p.genome(&e.embed(s).unwrap());
            assert_eq!(g.len(), GENOME_LEN);
            for v in &g {
                assert!((0.0..=1.0).contains(v), "{v} out of range");
                let scaled = f64::from(*v) * 10_000.0;
                assert!((scaled - scaled.round()).abs() < 1e-2, "{v} not rounded to 4 decimals");
            }
        }
    }

    #[test]
    fn genome_is_deterministic() {
        let p1 = Projections::new(EMBED_DIM);
        let p2 = Projections::new(EMBED_DIM);
        let e = HashEmbedder::new().embed("same text").unwrap();
        assert_eq!(p1.genome(&e), p2.genome(&e));
    }

    #[test]
    fn zero_embedding_is_neutral() {
        let g = Projections::new(EMBED_DIM).genome(&vec![0.0; EMBED_DIM]);
        assert!(g.iter().all(|v| (*v - 0.5).abs() < 1e-6));
    }

    /// With the offline hash embedder the assertion is weaker than with the real model
    /// (`tests/real_model.rs`), but lexical overlap must still pull genomes together.
    #[test]
    fn similar_sentences_have_closer_genomes_hash() {
        let p = Projections::new(EMBED_DIM);
        let e = HashEmbedder::new();
        let g = |s: &str| p.genome(&e.embed(s).unwrap());
        let a = g("The deploy pipeline is too slow");
        let b = g("Our deploy pipeline is slow and flaky");
        let c = g("Lunch on friday was delicious");
        assert!(genome_distance(&a, &b) < genome_distance(&a, &c));
    }
}
