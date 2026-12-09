//! Markdown retro summary (`GET /api/rooms/:room/export.md`).

use crate::protocol::{Kind, Plant};

/// Escape characters that would otherwise be interpreted as inline Markdown.
fn escape_md(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 8);
    for c in s.chars() {
        if matches!(c, '\\' | '`' | '*' | '_' | '[' | ']' | '<' | '>' | '|' | '#') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

pub fn render_markdown(room: &str, plants: &[Plant]) -> String {
    let mut out = format!("# Flowerpot retro: {room}\n");
    let sections = [(Kind::Flower, "🌸 Flowers"), (Kind::Weed, "🌱 Weeds"), (Kind::Seed, "💡 Seeds")];
    for (kind, title) in sections {
        let mut items: Vec<&Plant> = plants.iter().filter(|p| p.kind == kind).collect();
        items.sort_by(|a, b| b.waters.cmp(&a.waters).then(a.created_at.cmp(&b.created_at)).then(a.slot.cmp(&b.slot)));
        out.push_str(&format!("\n## {title}\n\n"));
        if items.is_empty() {
            out.push_str("_Nothing here yet._\n");
        }
        for p in items {
            out.push_str(&format!("- {} — {} ({} 💧)\n", escape_md(&p.text), escape_md(&p.author.name), p.waters));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::Author;

    fn plant(kind: Kind, text: &str, waters: u32, created_at: i64, slot: u32) -> Plant {
        Plant {
            id: format!("id{slot}"),
            kind,
            text: text.into(),
            author: Author { name: "Ada".into(), color: "#000000".into() },
            genome: vec![0.5; 16],
            slot,
            waters,
            created_at,
            author_tag: String::new(),
        }
    }

    #[test]
    fn sections_sorted_by_waters_then_time() {
        let md = render_markdown(
            "demo",
            &[
                plant(Kind::Flower, "old", 1, 10, 0),
                plant(Kind::Flower, "popular", 5, 30, 1),
                plant(Kind::Flower, "newer", 1, 20, 2),
                plant(Kind::Weed, "slow *ci*", 0, 5, 3),
            ],
        );
        let pop = md.find("popular").unwrap();
        let old = md.find("- old").unwrap();
        let newer = md.find("newer").unwrap();
        assert!(pop < old && old < newer, "{md}");
        assert!(md.contains("## 🌸 Flowers") && md.contains("## 🌱 Weeds") && md.contains("## 💡 Seeds"));
        assert!(md.contains("slow \\*ci\\*"), "{md}");
        assert!(md.contains("(5 💧)"));
        assert!(md.contains("_Nothing here yet._")); // empty seeds
    }
}
