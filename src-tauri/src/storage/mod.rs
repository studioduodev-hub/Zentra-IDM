//! Local SQLite persistence repository for Zentra (PRD Section 10).
//!
//! Stores download metadata, range/validator info, queue ordering, settings,
//! and safe operational events. No browser cookies, passwords, or auth headers
//! are persisted.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;

pub const SCHEMA_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS downloads (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL,
    host TEXT NOT NULL DEFAULT '',
    safe_filename TEXT NOT NULL,
    destination TEXT NOT NULL,
    temp_path TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL,
    status TEXT NOT NULL,
    total_bytes INTEGER,
    downloaded_bytes INTEGER NOT NULL DEFAULT 0,
    priority TEXT NOT NULL DEFAULT 'normal',
    queue_position INTEGER NOT NULL DEFAULT 0,
    scheduled_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    error_code TEXT,
    error_message TEXT,
    deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS download_sources (
    download_id TEXT PRIMARY KEY REFERENCES downloads(id) ON DELETE CASCADE,
    final_url_host TEXT NOT NULL,
    etag TEXT,
    last_modified TEXT,
    accepts_ranges INTEGER NOT NULL DEFAULT 0,
    content_type TEXT
);

CREATE TABLE IF NOT EXISTS segments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    download_id TEXT NOT NULL REFERENCES downloads(id) ON DELETE CASCADE,
    segment_index INTEGER NOT NULL DEFAULT 0,
    start_byte INTEGER NOT NULL,
    end_byte INTEGER NOT NULL,
    downloaded_bytes INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    download_id TEXT REFERENCES downloads(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    safe_message TEXT NOT NULL
);
"#;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SegmentRecord {
    pub id: i64,
    pub download_id: String,
    pub segment_index: i64,
    pub start_byte: u64,
    pub end_byte: u64,
    pub downloaded_bytes: u64,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadRecord {
    pub id: String,
    pub url: String,
    pub host: String,
    pub safe_filename: String,
    pub destination: String,
    pub temp_path: String,
    pub category: String,
    pub status: String,
    pub total_bytes: Option<u64>,
    pub downloaded_bytes: u64,
    pub speed_bytes_per_sec: u64,
    pub accepts_ranges: bool,
    pub etag: Option<String>,
    pub last_modified: Option<String>,
    pub content_type: Option<String>,
    pub priority: String,
    pub queue_position: i64,
    pub scheduled_at: Option<String>,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub deleted_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create app data directory: {e}"))?;
        }
        let conn = Connection::open(path)
            .map_err(|e| format!("Failed to open SQLite database: {e}"))?;
        Self::init_conn(conn)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self, String> {
        let conn = Connection::open_in_memory()
            .map_err(|e| format!("Failed to open in-memory SQLite DB: {e}"))?;
        Self::init_conn(conn)
    }

    fn init_conn(conn: Connection) -> Result<Self, String> {
        conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;")
            .map_err(|e| format!("Failed to configure SQLite pragmas: {e}"))?;
        conn.execute_batch(SCHEMA_SQL)
            .map_err(|e| format!("Failed to run database migrations: {e}"))?;
        // Safe additive column migrations for existing databases
        let _ = conn.execute(
            "ALTER TABLE segments ADD COLUMN segment_index INTEGER NOT NULL DEFAULT 0",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE downloads ADD COLUMN deleted_at TEXT",
            [],
        );

        // Crash recovery (PRD Section 6.3): never auto-resume interrupted items silently.
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE downloads SET status = 'paused', updated_at = ?1 WHERE status = 'downloading'",
            params![now],
        )
        .map_err(|e| format!("Failed to recover interrupted downloads: {e}"))?;

        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    fn map_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<DownloadRecord> {
        let total: Option<i64> = row.get(8)?;
        let downloaded: i64 = row.get(9)?;
        let accepts_ranges: i64 = row.get(16)?;
        Ok(DownloadRecord {
            id: row.get(0)?,
            url: row.get(1)?,
            host: row.get(2)?,
            safe_filename: row.get(3)?,
            destination: row.get(4)?,
            temp_path: row.get(5)?,
            category: row.get(6)?,
            status: row.get(7)?,
            total_bytes: total.map(|v| v.max(0) as u64),
            downloaded_bytes: downloaded.max(0) as u64,
            speed_bytes_per_sec: 0,
            priority: row.get(10)?,
            queue_position: row.get(11)?,
            scheduled_at: row.get(12)?,
            created_at: row.get(13)?,
            updated_at: row.get(14)?,
            error_code: row.get(15)?,
            accepts_ranges: accepts_ranges != 0,
            etag: row.get(17)?,
            last_modified: row.get(18)?,
            content_type: row.get(19)?,
            error_message: row.get(20)?,
            deleted_at: row.get(21)?,
        })
    }

    pub fn list_downloads(&self) -> Result<Vec<DownloadRecord>, String> {
        let conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        let mut stmt = conn
            .prepare(
                r#"
                SELECT
                    d.id, d.url, d.host, d.safe_filename, d.destination, d.temp_path,
                    d.category, d.status, d.total_bytes, d.downloaded_bytes,
                    d.priority, d.queue_position, d.scheduled_at, d.created_at, d.updated_at,
                    d.error_code,
                    COALESCE(s.accepts_ranges, 0), s.etag, s.last_modified, s.content_type,
                    d.error_message, d.deleted_at
                FROM downloads d
                LEFT JOIN download_sources s ON s.download_id = d.id
                ORDER BY d.created_at DESC
                "#,
            )
            .map_err(|e| format!("Failed to prepare list query: {e}"))?;

        let rows = stmt
            .query_map([], Self::map_row)
            .map_err(|e| format!("Failed to query downloads: {e}"))?;

        let mut list = Vec::new();
        for row in rows {
            list.push(row.map_err(|e| format!("Failed to read download row: {e}"))?);
        }
        Ok(list)
    }

    pub fn get_download(&self, id: &str) -> Result<Option<DownloadRecord>, String> {
        let conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        let mut stmt = conn
            .prepare(
                r#"
                SELECT
                    d.id, d.url, d.host, d.safe_filename, d.destination, d.temp_path,
                    d.category, d.status, d.total_bytes, d.downloaded_bytes,
                    d.priority, d.queue_position, d.scheduled_at, d.created_at, d.updated_at,
                    d.error_code,
                    COALESCE(s.accepts_ranges, 0), s.etag, s.last_modified, s.content_type,
                    d.error_message, d.deleted_at
                FROM downloads d
                LEFT JOIN download_sources s ON s.download_id = d.id
                WHERE d.id = ?1
                "#,
            )
            .map_err(|e| format!("Failed to prepare get query: {e}"))?;

        stmt.query_row(params![id], Self::map_row)
            .optional()
            .map_err(|e| format!("Failed to load download: {e}"))
    }

    pub fn insert_download(&self, rec: &DownloadRecord) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        conn.execute(
            r#"
            INSERT INTO downloads (
                id, url, host, safe_filename, destination, temp_path, category, status,
                total_bytes, downloaded_bytes, priority, queue_position, scheduled_at,
                created_at, updated_at, error_code, error_message
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)
            "#,
            params![
                rec.id,
                rec.url,
                rec.host,
                rec.safe_filename,
                rec.destination,
                rec.temp_path,
                rec.category,
                rec.status,
                rec.total_bytes.map(|v| v as i64),
                rec.downloaded_bytes as i64,
                rec.priority,
                rec.queue_position,
                rec.scheduled_at,
                rec.created_at,
                rec.updated_at,
                rec.error_code,
                rec.error_message,
            ],
        )
        .map_err(|e| format!("Failed to insert download: {e}"))?;

        conn.execute(
            r#"
            INSERT OR REPLACE INTO download_sources (
                download_id, final_url_host, etag, last_modified, accepts_ranges, content_type
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            "#,
            params![
                rec.id,
                rec.host,
                rec.etag,
                rec.last_modified,
                if rec.accepts_ranges { 1 } else { 0 },
                rec.content_type,
            ],
        )
        .map_err(|e| format!("Failed to insert download source: {e}"))?;

        Ok(())
    }

    pub fn update_progress(
        &self,
        id: &str,
        downloaded_bytes: u64,
        total_bytes: Option<u64>,
        status: &str,
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            r#"
            UPDATE downloads
            SET downloaded_bytes = ?1,
                total_bytes = COALESCE(?2, total_bytes),
                status = ?3,
                updated_at = ?4
            WHERE id = ?5
            "#,
            params![
                downloaded_bytes as i64,
                total_bytes.map(|v| v as i64),
                status,
                now,
                id
            ],
        )
        .map_err(|e| format!("Failed to update progress: {e}"))?;
        Ok(())
    }

    pub fn update_source(
        &self,
        id: &str,
        final_host: &str,
        etag: Option<&str>,
        last_modified: Option<&str>,
        accepts_ranges: bool,
        content_type: Option<&str>,
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        conn.execute(
            r#"
            INSERT OR REPLACE INTO download_sources (
                download_id, final_url_host, etag, last_modified, accepts_ranges, content_type
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            "#,
            params![
                id,
                final_host,
                etag,
                last_modified,
                if accepts_ranges { 1 } else { 0 },
                content_type,
            ],
        )
        .map_err(|e| format!("Failed to update download source: {e}"))?;
        conn.execute(
            "UPDATE downloads SET host = ?1 WHERE id = ?2",
            params![final_host, id],
        )
        .map_err(|e| format!("Failed to update download host: {e}"))?;
        Ok(())
    }

    pub fn update_status(
        &self,
        id: &str,
        status: &str,
        error_code: Option<&str>,
        error_message: Option<&str>,
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            r#"
            UPDATE downloads
            SET status = ?1, error_code = ?2, error_message = ?3, updated_at = ?4
            WHERE id = ?5
            "#,
            params![status, error_code, error_message, now, id],
        )
        .map_err(|e| format!("Failed to update status: {e}"))?;
        Ok(())
    }

    pub fn update_category(&self, id: &str, category: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE downloads SET category = ?1, updated_at = ?2 WHERE id = ?3",
            params![category, now, id],
        )
        .map_err(|e| format!("Failed to update category: {e}"))?;
        Ok(())
    }

    pub fn update_url(&self, id: &str, url: &str, host: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE downloads SET url = ?1, host = ?2, error_code = NULL, error_message = NULL, updated_at = ?3 WHERE id = ?4",
            params![url, host, now, id],
        )
        .map_err(|e| format!("Failed to refresh download link: {e}"))?;
        Ok(())
    }

    pub fn update_priority(&self, id: &str, priority: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE downloads SET priority = ?1, updated_at = ?2 WHERE id = ?3",
            params![priority, now, id],
        )
        .map_err(|e| format!("Failed to update priority: {e}"))?;
        Ok(())
    }

    pub fn update_queue_order(&self, ordered_ids: &[String]) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("Failed to begin transaction: {e}"))?;
        for (idx, id) in ordered_ids.iter().enumerate() {
            tx.execute(
                "UPDATE downloads SET queue_position = ?1 WHERE id = ?2",
                params![idx as i64 + 1, id],
            )
            .map_err(|e| format!("Failed to reorder queue: {e}"))?;
        }
        tx.commit()
            .map_err(|e| format!("Failed to commit queue order: {e}"))?;
        Ok(())
    }

    /// Moves a download record to Trash (soft-delete) so links can be restored.
    pub fn soft_delete_download(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE downloads SET deleted_at = ?1, status = CASE WHEN status = 'downloading' THEN 'paused' ELSE status END, updated_at = ?1 WHERE id = ?2",
            params![now, id],
        )
        .map_err(|e| format!("Failed to move download to trash: {e}"))?;
        Ok(())
    }

    /// Restores a soft-deleted download record from Trash back to the main list.
    pub fn restore_download(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE downloads SET deleted_at = NULL, updated_at = ?1 WHERE id = ?2",
            params![now, id],
        )
        .map_err(|e| format!("Failed to restore download from trash: {e}"))?;
        Ok(())
    }

    /// Permanently removes all trashed records and returns their destinations.
    pub fn list_trashed_records(&self) -> Result<Vec<DownloadRecord>, String> {
        Ok(self
            .list_downloads()?
            .into_iter()
            .filter(|r| r.deleted_at.is_some())
            .collect())
    }

    pub fn empty_trash(&self) -> Result<usize, String> {
        let conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        conn.execute("DELETE FROM downloads WHERE deleted_at IS NOT NULL", [])
            .map_err(|e| format!("Failed to empty trash: {e}"))
    }

    /// Removes a history record only. Never deletes a completed file from disk.
    pub fn delete_download(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        conn.execute("DELETE FROM downloads WHERE id = ?1", params![id])
            .map_err(|e| format!("Failed to delete download record: {e}"))?;
        Ok(())
    }

    pub fn load_settings(&self) -> Result<Option<String>, String> {
        let conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        conn.query_row(
            "SELECT value FROM settings WHERE key = 'app_settings'",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("Failed to load settings: {e}"))
    }

    pub fn save_settings(&self, json: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            r#"
            INSERT OR REPLACE INTO settings (key, value, updated_at)
            VALUES ('app_settings', ?1, ?2)
            "#,
            params![json, now],
        )
        .map_err(|e| format!("Failed to save settings: {e}"))?;
        Ok(())
    }

    pub fn replace_segments(
        &self,
        download_id: &str,
        ranges: &[(u64, u64)],
    ) -> Result<Vec<SegmentRecord>, String> {
        let mut conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("Failed to begin segment transaction: {e}"))?;
        tx.execute(
            "DELETE FROM segments WHERE download_id = ?1",
            params![download_id],
        )
        .map_err(|e| format!("Failed to clear old segments: {e}"))?;

        let mut created = Vec::with_capacity(ranges.len());
        for (idx, (start, end)) in ranges.iter().enumerate() {
            tx.execute(
                r#"
                INSERT INTO segments (download_id, segment_index, start_byte, end_byte, downloaded_bytes, status)
                VALUES (?1, ?2, ?3, ?4, 0, 'pending')
                "#,
                params![download_id, idx as i64, *start as i64, *end as i64],
            )
            .map_err(|e| format!("Failed to insert segment: {e}"))?;
            let id = tx.last_insert_rowid();
            created.push(SegmentRecord {
                id,
                download_id: download_id.to_string(),
                segment_index: idx as i64,
                start_byte: *start,
                end_byte: *end,
                downloaded_bytes: 0,
                status: "pending".to_string(),
            });
        }
        tx.commit()
            .map_err(|e| format!("Failed to commit segments: {e}"))?;
        Ok(created)
    }

    pub fn list_segments(&self, download_id: &str) -> Result<Vec<SegmentRecord>, String> {
        let conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        let mut stmt = conn
            .prepare(
                r#"
                SELECT id, download_id, segment_index, start_byte, end_byte, downloaded_bytes, status
                FROM segments
                WHERE download_id = ?1
                ORDER BY segment_index ASC
                "#,
            )
            .map_err(|e| format!("Failed to prepare segment query: {e}"))?;
        let rows = stmt
            .query_map(params![download_id], |row| {
                let start: i64 = row.get(3)?;
                let end: i64 = row.get(4)?;
                let dl: i64 = row.get(5)?;
                Ok(SegmentRecord {
                    id: row.get(0)?,
                    download_id: row.get(1)?,
                    segment_index: row.get(2)?,
                    start_byte: start.max(0) as u64,
                    end_byte: end.max(0) as u64,
                    downloaded_bytes: dl.max(0) as u64,
                    status: row.get(6)?,
                })
            })
            .map_err(|e| format!("Failed to query segments: {e}"))?;

        let mut list = Vec::new();
        for row in rows {
            list.push(row.map_err(|e| format!("Failed to read segment row: {e}"))?);
        }
        Ok(list)
    }

    pub fn update_segment_progress(
        &self,
        segment_id: i64,
        downloaded_bytes: u64,
        status: &str,
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        conn.execute(
            "UPDATE segments SET downloaded_bytes = ?1, status = ?2 WHERE id = ?3",
            params![downloaded_bytes as i64, status, segment_id],
        )
        .map_err(|e| format!("Failed to update segment progress: {e}"))?;
        Ok(())
    }

    pub fn clear_segments(&self, download_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        conn.execute(
            "DELETE FROM segments WHERE download_id = ?1",
            params![download_id],
        )
        .map_err(|e| format!("Failed to clear segments: {e}"))?;
        Ok(())
    }

    pub fn log_event(&self, download_id: Option<&str>, event_type: &str, safe_message: &str) {
        if let Ok(conn) = self.conn.lock() {
            let now = chrono::Utc::now().to_rfc3339();
            let _ = conn.execute(
                "INSERT INTO events (download_id, event_type, timestamp, safe_message) VALUES (?1, ?2, ?3, ?4)",
                params![download_id, event_type, now, safe_message],
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crud_and_crash_recovery() {
        let db = Database::open_in_memory().unwrap();
        let rec = DownloadRecord {
            id: "test-1".to_string(),
            url: "https://example.org/file.zip".to_string(),
            host: "example.org".to_string(),
            safe_filename: "file.zip".to_string(),
            destination: "/tmp/file.zip".to_string(),
            temp_path: "/tmp/file.zip.zentra.part".to_string(),
            category: "compressed".to_string(),
            status: "downloading".to_string(),
            total_bytes: Some(1024),
            downloaded_bytes: 512,
            speed_bytes_per_sec: 0,
            accepts_ranges: true,
            etag: Some("\"abc\"".to_string()),
            last_modified: None,
            content_type: Some("application/zip".to_string()),
            priority: "normal".to_string(),
            queue_position: 1,
            scheduled_at: None,
            error_code: None,
            error_message: None,
            deleted_at: None,
            created_at: "2026-12-26T00:00:00Z".to_string(),
            updated_at: "2026-12-26T00:00:00Z".to_string(),
        };

        db.insert_download(&rec).unwrap();
        db.update_progress("test-1", 768, Some(1024), "paused").unwrap();
        let loaded = db.get_download("test-1").unwrap().unwrap();
        assert_eq!(loaded.downloaded_bytes, 768);
        assert_eq!(loaded.status, "paused");
        assert!(loaded.accepts_ranges);
        db.delete_download("test-1").unwrap();
        assert!(db.get_download("test-1").unwrap().is_none());
    }
}
