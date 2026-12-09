//! Per-browser identity.
//!
//! A `uid` is a random secret the browser generates once and keeps in localStorage. It is sent only in the
//! WebSocket handshake and never broadcast. It ties ownership, "done" state, authorship and water budgets
//! to a person across reloads (peer ids change on every connection). There is no auth: clearing storage
//! simply makes you a new person.

use std::collections::hash_map::RandomState;
use std::hash::BuildHasher;
use std::sync::OnceLock;

/// `uid` rule: 16..=64 characters of `[A-Za-z0-9-]`.
pub fn valid_uid(s: &str) -> bool {
    (16..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// A fresh uid for clients that did not send one (CLIs, tests): an identity for this connection only.
pub fn new_uid() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

static TAG_KEY: OnceLock<RandomState> = OnceLock::new();

/// Public pseudonym for "the author of this note", so a client can recognise its own notes without
/// anyone learning someone else's uid. Keyed with a per-process random key: unforgeable, and not linkable
/// across server restarts or rooms. Notes with no recorded author get an empty tag (nobody's).
pub fn author_tag(room: &str, uid: Option<&str>) -> String {
    match uid {
        Some(uid) => format!("{:016x}", TAG_KEY.get_or_init(RandomState::new).hash_one((room, uid))),
        None => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uid_rules() {
        assert!(valid_uid(&new_uid()));
        assert!(valid_uid("0123456789abcdef"));
        assert!(!valid_uid("short"));
        assert!(!valid_uid(&"a".repeat(65)));
        assert!(!valid_uid("0123456789abcdef'; drop"));
    }

    #[test]
    fn tags_are_stable_per_room_and_distinct() {
        let (a, b) = (new_uid(), new_uid());
        assert_eq!(author_tag("r", Some(&a)), author_tag("r", Some(&a)));
        assert_ne!(author_tag("r", Some(&a)), author_tag("r", Some(&b)));
        assert_ne!(author_tag("r", Some(&a)), author_tag("other", Some(&a)));
        assert_eq!(author_tag("r", None), "");
        assert!(!author_tag("r", Some(&a)).contains(&a));
    }
}
