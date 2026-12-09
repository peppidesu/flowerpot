//! Wire types shared by HTTP and WebSocket (see SPEC.md, "WebSocket protocol").

use serde::{Deserialize, Serialize};

pub const GENOME_LEN: usize = 16;
pub const MAX_TEXT_CHARS: usize = 280;
pub const MAX_NAME_CHARS: usize = 24;
pub const MAX_PEERS_PER_ROOM: usize = 64;
pub const MAX_PLANTS_PER_ROOM: usize = 500;

/// Allow-list for `reaction` messages (icon names; the client draws them as outline doodles).
pub const REACTION_ICONS: [&str; 3] = ["laugh", "heart", "thumbs-up"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Flower,
    Weed,
    Seed,
}

impl Kind {
    pub fn as_str(self) -> &'static str {
        match self {
            Kind::Flower => "flower",
            Kind::Weed => "weed",
            Kind::Seed => "seed",
        }
    }

    pub fn parse(s: &str) -> Option<Kind> {
        match s {
            "flower" => Some(Kind::Flower),
            "weed" => Some(Kind::Weed),
            "seed" => Some(Kind::Seed),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Peer {
    pub id: String,
    pub name: String,
    pub color: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PeerPos {
    #[serde(flatten)]
    pub peer: Peer,
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Author {
    pub name: String,
    pub color: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Plant {
    pub id: String,
    pub kind: Kind,
    pub text: String,
    pub author: Author,
    pub genome: Vec<f32>,
    pub slot: u32,
    pub waters: u32,
    /// Unix milliseconds.
    pub created_at: i64,
    /// Pseudonymous author id (see `identity::author_tag`): lets a client recognise its own notes.
    #[serde(default)]
    pub author_tag: String,
}

/// The receiving peer, plus its own author tag.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct You {
    #[serde(flatten)]
    pub peer: Peer,
    pub tag: String,
}

/// Shared retro state. `owners` / `done` list the *connected* peer ids that own the room / are done.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct RoomMeta {
    /// Locked: no new notes; watering is open.
    pub locked: bool,
    /// Plant the owner is spotlighting for everyone.
    pub focus: Option<String>,
    pub owners: Vec<String>,
    pub done: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoomState {
    pub room: String,
    pub plants: Vec<Plant>,
}

/// Messages sent server -> client.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum ServerMsg {
    Welcome {
        you: You,
        peers: Vec<PeerPos>,
        plants: Vec<Plant>,
        room: RoomMeta,
        /// Waters this person has already spent in this room (their budget is the number of plants).
        #[serde(rename = "waterUsed")]
        water_used: u32,
    },
    /// Room state changed (lock, focus, ownership, done, presence).
    Room {
        room: RoomMeta,
    },
    /// Sent only to the person who watered: their updated spend.
    Budget {
        used: u32,
    },
    PeerJoin {
        peer: Peer,
    },
    PeerLeave {
        id: String,
    },
    Cursor {
        id: String,
        x: f64,
        y: f64,
    },
    Typing {
        id: String,
        kind: Option<Kind>,
    },
    PlantAdded {
        plant: Plant,
    },
    /// A note was edited (text and/or kind; the genome is recomputed, waters are cleared).
    PlantUpdated {
        plant: Plant,
    },
    PlantRemoved {
        id: String,
    },
    PlantWatered {
        id: String,
        waters: u32,
        by: String,
    },
    Reaction {
        id: String,
        icon: String,
        x: f64,
        y: f64,
    },
    Error {
        message: String,
    },
}

impl ServerMsg {
    pub fn to_json(&self) -> String {
        // Serialising these plain structs cannot fail; fall back to a fixed error frame regardless.
        serde_json::to_string(self).unwrap_or_else(|_| r#"{"t":"error","message":"internal error"}"#.to_owned())
    }

    pub fn error(message: impl Into<String>) -> Self {
        ServerMsg::Error { message: message.into() }
    }
}

/// Messages sent client -> server. Anything that does not parse into this is ignored.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum ClientMsg {
    Cursor {
        x: f64,
        y: f64,
    },
    Typing {
        #[serde(default)]
        kind: Option<Kind>,
    },
    AddPlant {
        kind: Kind,
        text: String,
    },
    Water {
        id: String,
    },
    /// Author only, while the board is unlocked.
    EditPlant {
        id: String,
        kind: Kind,
        text: String,
    },
    /// Author while unlocked; the room owner at any time.
    RemovePlant {
        id: String,
    },
    Reaction {
        icon: String,
        x: f64,
        y: f64,
    },
    /// "I'm done writing" (toggle).
    Done {
        done: bool,
    },
    /// Owner only: lock / unlock the board.
    Lock {
        locked: bool,
    },
    /// Owner only: spotlight a plant for everyone (`null` to stop).
    Focus {
        #[serde(default)]
        id: Option<String>,
    },
    /// Owner only: hand the room to another connected peer.
    TransferOwner {
        to: String,
    },
}

/// Slug rule: `^[a-z0-9-]{1,32}$`.
pub fn valid_room_slug(s: &str) -> bool {
    (1..=32).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// Validate and normalise a display name: trimmed, control characters removed, 1..=24 chars.
pub fn sanitize_name(raw: &str) -> Option<String> {
    let cleaned: String = raw.chars().filter(|c| !c.is_control()).collect();
    let cleaned = cleaned.trim();
    let n = cleaned.chars().count();
    (1..=MAX_NAME_CHARS).contains(&n).then(|| cleaned.to_owned())
}

/// Validate and normalise note text: control chars (newlines, tabs) become spaces, trimmed, 1..=280 chars.
pub fn sanitize_text(raw: &str) -> Result<String, &'static str> {
    let normalised: String = raw.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let t = normalised.trim();
    let n = t.chars().count();
    if n == 0 {
        Err("note is empty")
    } else if n > MAX_TEXT_CHARS {
        Err("note is too long (max 280 characters)")
    } else {
        Ok(t.to_owned())
    }
}

/// Clamp a client coordinate to `[0,1]`; non-finite values are rejected.
pub fn clamp_unit(v: f64) -> Option<f64> {
    v.is_finite().then(|| v.clamp(0.0, 1.0))
}

pub fn valid_reaction(icon: &str) -> bool {
    REACTION_ICONS.contains(&icon)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slug_rules() {
        assert!(valid_room_slug("retro-2024"));
        assert!(valid_room_slug(&"a".repeat(32)));
        assert!(!valid_room_slug(&"a".repeat(33)));
        assert!(!valid_room_slug(""));
        assert!(!valid_room_slug("Retro"));
        assert!(!valid_room_slug("a b"));
        assert!(!valid_room_slug("a/b"));
        assert!(!valid_room_slug("é"));
    }

    #[test]
    fn name_rules() {
        assert_eq!(sanitize_name("  Ada \n").as_deref(), Some("Ada"));
        assert_eq!(sanitize_name(""), None);
        assert_eq!(sanitize_name("   "), None);
        assert_eq!(sanitize_name(&"x".repeat(24)).as_deref(), Some(&*"x".repeat(24)));
        assert_eq!(sanitize_name(&"x".repeat(25)), None);
        assert_eq!(sanitize_name(&"é".repeat(24)).map(|s| s.chars().count()), Some(24));
    }

    #[test]
    fn text_rules() {
        assert_eq!(sanitize_text("  hi there \n").unwrap(), "hi there");
        assert_eq!(sanitize_text("a\nb").unwrap(), "a b");
        assert!(sanitize_text("   \n\t").is_err());
        assert!(sanitize_text(&"y".repeat(280)).is_ok());
        assert!(sanitize_text(&"y".repeat(281)).is_err());
        // Counted in chars, not bytes.
        assert!(sanitize_text(&"🌸".repeat(280)).is_ok());
    }

    #[test]
    fn coordinates() {
        assert_eq!(clamp_unit(-3.0), Some(0.0));
        assert_eq!(clamp_unit(7.0), Some(1.0));
        assert_eq!(clamp_unit(0.25), Some(0.25));
        assert_eq!(clamp_unit(f64::NAN), None);
        assert_eq!(clamp_unit(f64::INFINITY), None);
    }

    #[test]
    fn reactions_allow_list() {
        for e in REACTION_ICONS {
            assert!(valid_reaction(e));
        }
        assert!(!valid_reaction("poop"));
        assert!(!valid_reaction("❤️")); // emoji are no longer accepted
        assert!(!valid_reaction("Heart"));
    }

    #[test]
    fn client_msgs_parse_and_garbage_does_not() {
        let m: ClientMsg = serde_json::from_str(r#"{"t":"add_plant","kind":"seed","text":"x"}"#).unwrap();
        assert!(matches!(m, ClientMsg::AddPlant { kind: Kind::Seed, .. }));
        let m: ClientMsg = serde_json::from_str(r#"{"t":"typing","kind":null}"#).unwrap();
        assert!(matches!(m, ClientMsg::Typing { kind: None }));
        assert!(serde_json::from_str::<ClientMsg>(r#"{"t":"nope"}"#).is_err());
        assert!(serde_json::from_str::<ClientMsg>(r#"{"t":"add_plant","kind":"tree","text":"x"}"#).is_err());
        assert!(serde_json::from_str::<ClientMsg>("[1,2]").is_err());
    }

    #[test]
    fn server_msg_shape() {
        let v: serde_json::Value =
            serde_json::from_str(&ServerMsg::PlantWatered { id: "a".into(), waters: 3, by: "p".into() }.to_json())
                .unwrap();
        assert_eq!(v["t"], "plant_watered");
        assert_eq!(v["waters"], 3);
        let p = Plant {
            id: "i".into(),
            kind: Kind::Weed,
            text: "t".into(),
            author: Author { name: "n".into(), color: "#000000".into() },
            genome: vec![0.5; 16],
            slot: 0,
            waters: 0,
            created_at: 1,
            author_tag: "abc".into(),
        };
        let v = serde_json::to_value(&p).unwrap();
        assert_eq!(v["createdAt"], 1);
        assert_eq!(v["authorTag"], "abc");
        let w = ServerMsg::Welcome {
            you: You { peer: Peer { id: "p".into(), name: "n".into(), color: "#000000".into() }, tag: "t".into() },
            peers: vec![],
            plants: vec![],
            room: RoomMeta::default(),
            water_used: 2,
        };
        let v: serde_json::Value = serde_json::from_str(&w.to_json()).unwrap();
        assert_eq!(
            (v["you"]["id"].as_str(), v["you"]["tag"].as_str(), v["waterUsed"].as_u64()),
            (Some("p"), Some("t"), Some(2))
        );
        assert_eq!(v["room"], serde_json::json!({ "locked": false, "focus": null, "owners": [], "done": [] }));
        let c: ClientMsg = serde_json::from_str(r#"{"t":"transfer_owner","to":"x"}"#).unwrap();
        assert!(matches!(c, ClientMsg::TransferOwner { to } if to == "x"));
        let c: ClientMsg = serde_json::from_str(r#"{"t":"focus","id":null}"#).unwrap();
        assert!(matches!(c, ClientMsg::Focus { id: None }));
        assert_eq!(serde_json::to_value(&p).unwrap()["kind"], "weed");
    }
}
