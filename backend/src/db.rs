//! SQLite persistence. `rusqlite` is synchronous, so every call runs on tokio's blocking pool behind a
//! single connection mutex (SQLite serialises writers anyway; WAL keeps readers cheap).

use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{Connection, OptionalExtension, params};

use crate::identity::author_tag;
use crate::protocol::{Author, Kind, MAX_PLANTS_PER_ROOM, Plant};

#[derive(Debug, thiserror::Error)]
pub enum DbError {
    #[error("sqlite: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("room is full")]
    RoomFull,
    #[error("the board is locked")]
    Locked,
    #[error("the board is not locked yet")]
    NotLocked,
    #[error("no such plant")]
    NoSuchPlant,
    #[error("own plant")]
    OwnPlant,
    #[error("not your note")]
    NotAllowed,
    #[error("no water left")]
    NoWaterLeft { budget: u32 },
    #[error("corrupt row: {0}")]
    Corrupt(String),
    #[error("database task failed: {0}")]
    Task(String),
}

pub struct NewPlant {
    pub kind: Kind,
    pub text: String,
    pub author: Author,
    pub genome: Vec<f32>,
    pub embedding: Vec<f32>,
    pub author_uid: String,
}

/// What a joining connection needs from the database.
pub struct JoinInfo {
    /// The room's owner (the joiner, if the room had none yet).
    pub owner_uid: String,
    pub locked: bool,
    pub water_used: u32,
    pub plants: Vec<Plant>,
}

/// Result of a successful water.
pub struct Watered {
    /// The plant's new total.
    pub waters: u32,
    /// The waterer's spend in this room.
    pub used: u32,
}

#[derive(Clone)]
pub struct Db {
    conn: Arc<Mutex<Connection>>,
}

const MIGRATIONS: &[&str] = &[
    // v1
    "CREATE TABLE IF NOT EXISTS rooms (
         slug TEXT PRIMARY KEY,
         created_at INTEGER NOT NULL
     );
     CREATE TABLE IF NOT EXISTS plants (
         id TEXT PRIMARY KEY,
         room TEXT NOT NULL REFERENCES rooms(slug),
         slot INTEGER NOT NULL,
         kind TEXT NOT NULL CHECK (kind IN ('flower','weed','seed')),
         text TEXT NOT NULL,
         author_name TEXT NOT NULL,
         author_color TEXT NOT NULL,
         genome TEXT NOT NULL,
         embedding BLOB,
         waters INTEGER NOT NULL DEFAULT 0,
         created_at INTEGER NOT NULL
     );
     CREATE UNIQUE INDEX IF NOT EXISTS plants_room_slot ON plants(room, slot);",
    // v2: room owner + lock, note authors, per-person water budgets
    "ALTER TABLE rooms ADD COLUMN owner_uid TEXT;
     ALTER TABLE rooms ADD COLUMN locked INTEGER NOT NULL DEFAULT 0;
     ALTER TABLE plants ADD COLUMN author_uid TEXT;
     CREATE TABLE IF NOT EXISTS water_log (
         room TEXT NOT NULL REFERENCES rooms(slug),
         uid TEXT NOT NULL,
         plant_id TEXT NOT NULL REFERENCES plants(id),
         created_at INTEGER NOT NULL
     );
     CREATE INDEX IF NOT EXISTS water_log_room_uid ON water_log(room, uid);",
];

fn lock(m: &Mutex<Connection>) -> MutexGuard<'_, Connection> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

impl Db {
    /// Open (creating if needed) and migrate. Blocking: call at startup or from `spawn_blocking`.
    pub fn open(path: &Path) -> Result<Db, DbError> {
        let conn = Connection::open(path)?;
        Self::from_connection(conn)
    }

    pub fn open_in_memory() -> Result<Db, DbError> {
        Self::from_connection(Connection::open_in_memory()?)
    }

    fn from_connection(mut conn: Connection) -> Result<Db, DbError> {
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        // journal_mode returns a row, so it cannot go through execute()/pragma_update.
        let _mode: String = conn.query_row("PRAGMA journal_mode = WAL", [], |r| r.get(0))?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        migrate(&mut conn)?;
        Ok(Db { conn: Arc::new(Mutex::new(conn)) })
    }

    async fn run<T, F>(&self, f: F) -> Result<T, DbError>
    where
        T: Send + 'static,
        F: FnOnce(&mut Connection) -> Result<T, DbError> + Send + 'static,
    {
        let conn = Arc::clone(&self.conn);
        tokio::task::spawn_blocking(move || f(&mut lock(&conn))).await.map_err(|e| DbError::Task(e.to_string()))?
    }

    /// Create the room if needed, make `uid` its owner if it has none (the creator; also adopts rooms from
    /// before owners existed), and load everything a joining connection needs.
    pub async fn join(&self, room: &str, uid: &str) -> Result<JoinInfo, DbError> {
        let (room, uid) = (room.to_owned(), uid.to_owned());
        self.run(move |c| {
            let tx = c.transaction()?;
            tx.execute("INSERT OR IGNORE INTO rooms(slug, created_at) VALUES (?1, ?2)", params![room, now_ms()])?;
            tx.execute("UPDATE rooms SET owner_uid = ?2 WHERE slug = ?1 AND owner_uid IS NULL", params![room, uid])?;
            let (owner_uid, locked): (String, bool) =
                tx.query_row("SELECT owner_uid, locked FROM rooms WHERE slug = ?1", params![room], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })?;
            let water_used = water_used(&tx, &room, &uid)?;
            let plants = load_plants(&tx, &room)?;
            tx.commit()?;
            Ok(JoinInfo { owner_uid, locked, water_used, plants })
        })
        .await
    }

    pub async fn set_locked(&self, room: &str, locked: bool) -> Result<(), DbError> {
        let room = room.to_owned();
        self.run(move |c| {
            c.execute("UPDATE rooms SET locked = ?2 WHERE slug = ?1", params![room, locked])?;
            Ok(())
        })
        .await
    }

    pub async fn set_owner(&self, room: &str, uid: &str) -> Result<(), DbError> {
        let (room, uid) = (room.to_owned(), uid.to_owned());
        self.run(move |c| {
            c.execute("UPDATE rooms SET owner_uid = ?2 WHERE slug = ?1", params![room, uid])?;
            Ok(())
        })
        .await
    }

    /// All plants of a room ordered by slot. Unknown rooms are simply empty.
    pub async fn plants(&self, room: &str) -> Result<Vec<Plant>, DbError> {
        let room = room.to_owned();
        self.run(move |c| load_plants(c, &room)).await
    }

    pub async fn insert_plant(&self, room: &str, new: NewPlant) -> Result<Plant, DbError> {
        let room = room.to_owned();
        self.run(move |c| {
            let tx = c.transaction()?;
            tx.execute("INSERT OR IGNORE INTO rooms(slug, created_at) VALUES (?1, ?2)", params![room, now_ms()])?;
            let (count, next_slot): (i64, i64) = tx.query_row(
                "SELECT COUNT(*), COALESCE(MAX(slot) + 1, 0) FROM plants WHERE room = ?1",
                params![room],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            let locked: bool = tx.query_row("SELECT locked FROM rooms WHERE slug = ?1", params![room], |r| r.get(0))?;
            if locked {
                return Err(DbError::Locked);
            }
            if count as usize >= MAX_PLANTS_PER_ROOM {
                return Err(DbError::RoomFull);
            }
            let plant = Plant {
                id: uuid::Uuid::new_v4().to_string(),
                kind: new.kind,
                text: new.text,
                author: new.author,
                genome: new.genome,
                slot: u32::try_from(next_slot).map_err(|_| DbError::Corrupt("slot overflow".into()))?,
                waters: 0,
                created_at: now_ms(),
                author_tag: author_tag(&room, Some(&new.author_uid)),
            };
            let genome_json = serde_json::to_string(&plant.genome).map_err(|e| DbError::Corrupt(e.to_string()))?;
            tx.execute(
                "INSERT INTO plants(id, room, slot, kind, text, author_name, author_color, genome, embedding, waters, created_at, author_uid)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0, ?10, ?11)",
                params![
                    plant.id,
                    room,
                    plant.slot,
                    plant.kind.as_str(),
                    plant.text,
                    plant.author.name,
                    plant.author.color,
                    genome_json,
                    embedding_blob(&new.embedding),
                    plant.created_at,
                    new.author_uid
                ],
            )?;
            tx.commit()?;
            Ok(plant)
        })
        .await
    }

    /// How many waters `uid` has spent in a room.
    pub async fn water_used_of(&self, room: &str, uid: &str) -> Result<u32, DbError> {
        let (room, uid) = (room.to_owned(), uid.to_owned());
        self.run(move |c| water_used(c, &room, &uid)).await
    }

    /// The author rewrites their own note, only while the board is unlocked. The genome is recomputed by the
    /// caller; waters on the note are cleared (they voted for the old text) and the voters' budgets refunded.
    /// Returns the updated plant and the uids to refund.
    #[allow(clippy::too_many_arguments)]
    pub async fn edit_plant(
        &self,
        room: &str,
        plant_id: &str,
        uid: &str,
        kind: Kind,
        text: String,
        genome: Vec<f32>,
        embedding: Vec<f32>,
    ) -> Result<(Plant, Vec<String>), DbError> {
        let (room, id, uid) = (room.to_owned(), plant_id.to_owned(), uid.to_owned());
        self.run(move |c| {
            let tx = c.transaction()?;
            let locked: bool = tx.query_row("SELECT locked FROM rooms WHERE slug = ?1", params![room], |r| r.get(0))?;
            if locked {
                return Err(DbError::Locked);
            }
            let author: Option<String> = tx
                .query_row("SELECT author_uid FROM plants WHERE id = ?1 AND room = ?2", params![id, room], |r| r.get(0))
                .optional()?
                .ok_or(DbError::NoSuchPlant)?;
            if author.as_deref() != Some(uid.as_str()) {
                return Err(DbError::NotAllowed);
            }
            let refunded = refund_waters(&tx, &id)?;
            let genome_json = serde_json::to_string(&genome).map_err(|e| DbError::Corrupt(e.to_string()))?;
            tx.execute(
                "UPDATE plants SET kind = ?2, text = ?3, genome = ?4, embedding = ?5, waters = 0 WHERE id = ?1",
                params![id, kind.as_str(), text, genome_json, embedding_blob(&embedding)],
            )?;
            let plant = load_plants(&tx, &room)?.into_iter().find(|p| p.id == id).ok_or(DbError::NoSuchPlant)?;
            tx.commit()?;
            Ok((plant, refunded))
        })
        .await
    }

    /// Remove a note: its author while the board is unlocked, or the room owner (`is_owner`) at any time.
    /// Waters cast on it are refunded; returns the uids to refund.
    pub async fn remove_plant(
        &self,
        room: &str,
        plant_id: &str,
        uid: &str,
        is_owner: bool,
    ) -> Result<Vec<String>, DbError> {
        let (room, id, uid) = (room.to_owned(), plant_id.to_owned(), uid.to_owned());
        self.run(move |c| {
            let tx = c.transaction()?;
            let locked: bool = tx.query_row("SELECT locked FROM rooms WHERE slug = ?1", params![room], |r| r.get(0))?;
            let author: Option<String> = tx
                .query_row("SELECT author_uid FROM plants WHERE id = ?1 AND room = ?2", params![id, room], |r| r.get(0))
                .optional()?
                .ok_or(DbError::NoSuchPlant)?;
            let mine = author.as_deref() == Some(uid.as_str());
            if !is_owner {
                if !mine {
                    return Err(DbError::NotAllowed);
                }
                if locked {
                    return Err(DbError::Locked);
                }
            }
            let refunded = refund_waters(&tx, &id)?;
            tx.execute("DELETE FROM plants WHERE id = ?1", params![id])?;
            tx.commit()?;
            Ok(refunded)
        })
        .await
    }

    /// `uid` waters a plant once. Only while the board is locked, never your own note, and at most as many
    /// waters in total as the room has plants (stacking several on one plant is fine).
    pub async fn water(&self, room: &str, plant_id: &str, uid: &str) -> Result<Watered, DbError> {
        let (room, id, uid) = (room.to_owned(), plant_id.to_owned(), uid.to_owned());
        self.run(move |c| {
            let tx = c.transaction()?;
            let locked: bool = tx
                .query_row("SELECT locked FROM rooms WHERE slug = ?1", params![room], |r| r.get(0))
                .optional()?
                .unwrap_or(false);
            if !locked {
                return Err(DbError::NotLocked);
            }
            let author: Option<String> = tx
                .query_row("SELECT author_uid FROM plants WHERE id = ?1 AND room = ?2", params![id, room], |r| r.get(0))
                .optional()?
                .ok_or(DbError::NoSuchPlant)?;
            if author.as_deref() == Some(uid.as_str()) {
                return Err(DbError::OwnPlant);
            }
            let budget: u32 =
                tx.query_row("SELECT COUNT(*) FROM plants WHERE room = ?1", params![room], |r| r.get(0))?;
            let used = water_used(&tx, &room, &uid)?;
            if used >= budget {
                return Err(DbError::NoWaterLeft { budget });
            }
            tx.execute(
                "INSERT INTO water_log(room, uid, plant_id, created_at) VALUES (?1, ?2, ?3, ?4)",
                params![room, uid, id, now_ms()],
            )?;
            let waters: u32 = tx.query_row(
                "UPDATE plants SET waters = waters + 1 WHERE id = ?1 RETURNING waters",
                params![id],
                |r| r.get(0),
            )?;
            tx.commit()?;
            Ok(Watered { waters, used: used + 1 })
        })
        .await
    }
}

/// Delete every water cast on `plant_id` and return the uids who cast them (their budget is refunded).
fn refund_waters(c: &Connection, plant_id: &str) -> Result<Vec<String>, DbError> {
    let uids = {
        let mut stmt = c.prepare("SELECT DISTINCT uid FROM water_log WHERE plant_id = ?1")?;
        let rows = stmt.query_map(params![plant_id], |r| r.get::<_, String>(0))?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    c.execute("DELETE FROM water_log WHERE plant_id = ?1", params![plant_id])?;
    Ok(uids)
}

fn migrate(conn: &mut Connection) -> Result<(), DbError> {
    let version: usize = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(version) {
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", i + 1)?;
        tx.commit()?;
    }
    Ok(())
}

fn water_used(c: &Connection, room: &str, uid: &str) -> Result<u32, DbError> {
    Ok(c.query_row("SELECT COUNT(*) FROM water_log WHERE room = ?1 AND uid = ?2", params![room, uid], |r| r.get(0))?)
}

fn embedding_blob(e: &[f32]) -> Vec<u8> {
    e.iter().flat_map(|v| v.to_le_bytes()).collect()
}

fn load_plants(c: &Connection, room: &str) -> Result<Vec<Plant>, DbError> {
    let mut stmt = c.prepare_cached(
        "SELECT id, kind, text, author_name, author_color, genome, slot, waters, created_at, author_uid
         FROM plants WHERE room = ?1 ORDER BY slot",
    )?;
    let rows = stmt.query_map(params![room], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, String>(4)?,
            r.get::<_, String>(5)?,
            r.get::<_, u32>(6)?,
            r.get::<_, u32>(7)?,
            r.get::<_, i64>(8)?,
            r.get::<_, Option<String>>(9)?,
        ))
    })?;
    let mut plants = Vec::new();
    for row in rows {
        let (id, kind, text, name, color, genome, slot, waters, created_at, author_uid) = row?;
        let kind = Kind::parse(&kind).ok_or_else(|| DbError::Corrupt(format!("kind {kind:?} of plant {id}")))?;
        let genome: Vec<f32> =
            serde_json::from_str(&genome).map_err(|e| DbError::Corrupt(format!("genome of plant {id}: {e}")))?;
        let author_tag = author_tag(room, author_uid.as_deref());
        plants.push(Plant {
            id,
            kind,
            text,
            author: Author { name, color },
            genome,
            slot,
            waters,
            created_at,
            author_tag,
        });
    }
    Ok(plants)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn new_plant(text: &str) -> NewPlant {
        by("ada-0000000000000000", text)
    }

    fn by(uid: &str, text: &str) -> NewPlant {
        NewPlant {
            kind: Kind::Flower,
            text: text.into(),
            author: Author { name: "Ada".into(), color: "#112233".into() },
            genome: vec![0.5; 16],
            embedding: vec![0.0; 384],
            author_uid: uid.into(),
        }
    }

    #[tokio::test]
    async fn insert_load_water_roundtrip() {
        const ADA: &str = "ada-0000000000000000";
        const BOB: &str = "bob-0000000000000000";
        let db = Db::open_in_memory().unwrap();
        assert!(db.plants("r").await.unwrap().is_empty());
        let info = db.join("r", ADA).await.unwrap();
        assert_eq!((info.owner_uid.as_str(), info.locked, info.water_used), (ADA, false, 0));
        assert_eq!(db.join("r", BOB).await.unwrap().owner_uid, ADA, "first joiner stays owner");
        let a = db.insert_plant("r", by(ADA, "one")).await.unwrap();
        let b = db.insert_plant("r", by(BOB, "two")).await.unwrap();
        assert_eq!((a.slot, b.slot), (0, 1));
        assert!(!a.author_tag.is_empty() && a.author_tag != b.author_tag);

        // watering opens only once the board is locked
        assert!(matches!(db.water("r", &a.id, BOB).await, Err(DbError::NotLocked)));
        db.set_locked("r", true).await.unwrap();
        assert!(matches!(db.insert_plant("r", by(ADA, "late")).await, Err(DbError::Locked)));
        assert!(matches!(db.water("r", &a.id, ADA).await, Err(DbError::OwnPlant)));
        assert!(matches!(db.water("r", "nope", BOB).await, Err(DbError::NoSuchPlant)));
        assert!(matches!(db.water("other", &a.id, BOB).await, Err(DbError::NotLocked)));
        // budget = number of plants (2); stacking on one plant is fine
        let w = db.water("r", &a.id, BOB).await.unwrap();
        assert_eq!((w.waters, w.used), (1, 1));
        let w = db.water("r", &a.id, BOB).await.unwrap();
        assert_eq!((w.waters, w.used), (2, 2));
        assert!(matches!(db.water("r", &a.id, BOB).await, Err(DbError::NoWaterLeft { budget: 2 })));
        assert_eq!(db.join("r", BOB).await.unwrap().water_used, 2, "spend survives reconnects");
        assert_eq!(db.water("r", &b.id, ADA).await.unwrap().used, 1, "budgets are per person");

        let plants = db.plants("r").await.unwrap();
        assert_eq!(plants.len(), 2);
        assert_eq!(plants[0].waters, 2);
        assert_eq!(plants[0].author_tag, a.author_tag);
        assert_eq!(plants[1].text, "two");
        assert_eq!(plants[0].genome, vec![0.5; 16]);
        assert!(db.plants("other").await.unwrap().is_empty());

        db.set_owner("r", BOB).await.unwrap();
        assert_eq!(db.join("r", ADA).await.unwrap().owner_uid, BOB);
    }

    #[tokio::test]
    async fn edit_and_remove_rules_and_refunds() {
        const ADA: &str = "ada-0000000000000000";
        const BOB: &str = "bob-0000000000000000";
        let db = Db::open_in_memory().unwrap();
        db.join("r", ADA).await.unwrap();
        let a = db.insert_plant("r", by(ADA, "ada's note")).await.unwrap();
        let b = db.insert_plant("r", by(BOB, "bob's note")).await.unwrap();
        let g2 = vec![0.25; 16];

        // only the author edits, only while unlocked; waters reset, kind/text/genome replaced, slot kept
        assert!(matches!(
            db.edit_plant("r", &b.id, ADA, Kind::Weed, "hijack".into(), g2.clone(), vec![0.0; 384]).await,
            Err(DbError::NotAllowed)
        ));
        assert!(matches!(
            db.edit_plant("r", "nope", BOB, Kind::Weed, "x".into(), g2.clone(), vec![0.0; 384]).await,
            Err(DbError::NoSuchPlant)
        ));
        let (e, refunded) = db
            .edit_plant("r", &b.id, BOB, Kind::Weed, "bob rewrote it".into(), g2.clone(), vec![0.0; 384])
            .await
            .unwrap();
        assert_eq!((e.text.as_str(), e.kind, e.slot, e.waters), ("bob rewrote it", Kind::Weed, b.slot, 0));
        assert_eq!(e.genome, g2);
        assert!(refunded.is_empty());

        // waters are refunded when the note changes or goes away
        db.set_locked("r", true).await.unwrap();
        assert_eq!(db.water("r", &b.id, ADA).await.unwrap().used, 1);
        assert!(matches!(
            db.edit_plant("r", &b.id, BOB, Kind::Weed, "late".into(), g2.clone(), vec![0.0; 384]).await,
            Err(DbError::Locked)
        ));
        // locked: the author can't remove either, a non-author never can, the owner can
        assert!(matches!(db.remove_plant("r", &b.id, BOB, false).await, Err(DbError::Locked)));
        assert!(matches!(db.remove_plant("r", &b.id, "eve-0000000000000000", false).await, Err(DbError::NotAllowed)));
        let refunded = db.remove_plant("r", &b.id, ADA, true).await.unwrap();
        assert_eq!(refunded, vec![ADA.to_owned()]);
        assert_eq!(db.water_used_of("r", ADA).await.unwrap(), 0, "the spent water came back");
        assert_eq!(db.plants("r").await.unwrap().len(), 1);
        assert!(matches!(db.remove_plant("r", &b.id, ADA, true).await, Err(DbError::NoSuchPlant)));

        // unlocked: the author removes their own note; edit also refunds
        db.set_locked("r", false).await.unwrap();
        let c = db.insert_plant("r", by(BOB, "another")).await.unwrap();
        db.set_locked("r", true).await.unwrap();
        db.water("r", &c.id, ADA).await.unwrap();
        db.set_locked("r", false).await.unwrap();
        let (_, refunded) =
            db.edit_plant("r", &c.id, BOB, Kind::Seed, "better".into(), g2.clone(), vec![0.0; 384]).await.unwrap();
        assert_eq!(refunded, vec![ADA.to_owned()]);
        assert_eq!(db.water_used_of("r", ADA).await.unwrap(), 0);
        db.remove_plant("r", &c.id, BOB, false).await.unwrap();
        assert_eq!(
            db.plants("r").await.unwrap().iter().map(|p| p.id.as_str()).collect::<Vec<_>>(),
            vec![a.id.as_str()]
        );
        // a new slot is (highest remaining slot + 1): slots order notes, they are not permanent ids
        assert_eq!(db.insert_plant("r", by(BOB, "after")).await.unwrap().slot, 1);
    }

    #[tokio::test]
    async fn room_capacity_is_enforced() {
        let db = Db::open_in_memory().unwrap();
        for i in 0..MAX_PLANTS_PER_ROOM {
            db.insert_plant("full", new_plant(&format!("p{i}"))).await.unwrap();
        }
        assert!(matches!(db.insert_plant("full", new_plant("one too many")).await, Err(DbError::RoomFull)));
        // other rooms are unaffected
        db.insert_plant("other", new_plant("fine")).await.unwrap();
    }

    #[test]
    fn migrations_are_idempotent() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("t.db");
        drop(Db::open(&path).unwrap());
        drop(Db::open(&path).unwrap());
    }
}
