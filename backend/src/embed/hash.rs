//! Deterministic offline fallback embedder: signed feature hashing of words, word bigrams and character
//! n-grams into 384 dimensions, sublinear term weighting, L2-normalised. No model, no network.

use super::{EMBED_DIM, EmbedError, Embedder, l2_normalize};

pub const HASH_EMBEDDER_NAME: &str = "hash-ngram-384 (fallback)";

#[derive(Debug, Default, Clone, Copy)]
pub struct HashEmbedder;

impl HashEmbedder {
    pub fn new() -> Self {
        Self
    }
}

/// FNV-1a 64 with a final avalanche so low bits are usable.
fn hash64(seed: u64, bytes: &[u8]) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325u64 ^ seed.wrapping_mul(0x9e37_79b9_7f4a_7c15);
    for &b in bytes {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h ^= h >> 33;
    h = h.wrapping_mul(0xff51_afd7_ed55_8ccd);
    h ^= h >> 33;
    h
}

fn add_feature(acc: &mut [f32; EMBED_DIM], kind: u64, feature: &str, weight: f32) {
    let h = hash64(kind, feature.as_bytes());
    // Two buckets per feature (each gets half weight) to soften collisions.
    for (i, w) in [(0u32, weight), (1u32, weight * 0.5)] {
        let hh = h.rotate_left(i * 29) ^ u64::from(i).wrapping_mul(0xa24b_aed4_963e_e407);
        let idx = (hh % EMBED_DIM as u64) as usize;
        let sign = if (hh >> 40) & 1 == 0 { 1.0 } else { -1.0 };
        acc[idx] += sign * w;
    }
}

impl Embedder for HashEmbedder {
    fn name(&self) -> &str {
        HASH_EMBEDDER_NAME
    }

    fn embed(&self, text: &str) -> Result<Vec<f32>, EmbedError> {
        let lower = text.to_lowercase();
        let words: Vec<&str> = lower.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
        let mut acc = [0f32; EMBED_DIM];

        for w in &words {
            add_feature(&mut acc, 1, w, 1.0);
            // Character n-grams over the padded word give typo / inflection tolerance.
            let padded: Vec<char> = std::iter::once('^').chain(w.chars()).chain(std::iter::once('$')).collect();
            for n in 3..=4 {
                if padded.len() >= n {
                    for win in padded.windows(n) {
                        let g: String = win.iter().collect();
                        add_feature(&mut acc, 2 + n as u64, &g, 0.45);
                    }
                }
            }
        }
        for pair in words.windows(2) {
            add_feature(&mut acc, 7, &format!("{} {}", pair[0], pair[1]), 0.6);
        }
        if words.is_empty() {
            // Emoji- or punctuation-only notes ("🔥🔥🔥", "?!") have no words: use the characters themselves,
            // otherwise every such note would embed to zero and get the same neutral genome.
            let chars: Vec<char> = lower.chars().filter(|c| !c.is_whitespace()).collect();
            for c in &chars {
                add_feature(&mut acc, 8, c.encode_utf8(&mut [0; 4]), 1.0);
            }
            for pair in chars.windows(2) {
                add_feature(&mut acc, 9, &pair.iter().collect::<String>(), 0.6);
            }
        }

        // Sublinear compression keeps long notes from being dominated by a few repeated features.
        let mut v: Vec<f32> = acc.iter().map(|x| x.signum() * x.abs().sqrt()).collect();
        l2_normalize(&mut v);
        Ok(v)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wordless_notes_get_distinct_embeddings() {
        let e = HashEmbedder::new();
        let a = e.embed("🔥🔥🔥").unwrap();
        let b = e.embed("🌧️ 😢").unwrap();
        let c = e.embed("?!").unwrap();
        for v in [&a, &b, &c] {
            assert!((v.iter().map(|x| x * x).sum::<f32>() - 1.0).abs() < 1e-4, "not normalised / all zero");
        }
        assert!(dot(&a, &b) < 0.99 && dot(&a, &c) < 0.99 && dot(&b, &c) < 0.99);
    }

    fn dot(a: &[f32], b: &[f32]) -> f32 {
        a.iter().zip(b).map(|(x, y)| x * y).sum()
    }

    #[test]
    fn unit_length_and_deterministic() {
        let e = HashEmbedder::new();
        let a = e.embed("Great teamwork this sprint!").unwrap();
        let b = e.embed("Great teamwork this sprint!").unwrap();
        assert_eq!(a, b);
        assert_eq!(a.len(), EMBED_DIM);
        assert!((dot(&a, &a) - 1.0).abs() < 1e-4);
    }

    #[test]
    fn related_texts_are_closer() {
        let e = HashEmbedder::new();
        let a = e.embed("The deploy pipeline is too slow").unwrap();
        let b = e.embed("Our deploy pipeline is slow and flaky").unwrap();
        let c = e.embed("Lunch on friday was delicious").unwrap();
        assert!(dot(&a, &b) > dot(&a, &c) + 0.1);
    }

    #[test]
    fn empty_input_does_not_panic() {
        let e = HashEmbedder::new();
        let v = e.embed("").unwrap();
        assert_eq!(v.len(), EMBED_DIM);
        let v = e.embed("!!! ???").unwrap();
        assert_eq!(v.len(), EMBED_DIM);
    }
}
