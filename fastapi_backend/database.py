import os
import sqlite3
import uuid
from datetime import datetime, timezone

DB_PATH = os.getenv("SQLITE_DB_PATH", "").strip() or os.path.join("data", "anthony.db")
DEFAULT_GREETING = "Good day. Anthony systems are online. How may I assist you?"

DEFAULT_SETTINGS = {
    "assistant_name": "Anthony",
    "personality_preset": "jarvis",
    "custom_instructions": "",
    "language_mode": "auto",
    "verbosity": "balanced",
    "auto_speak": "false",
    "tts_engine": "gemini",
    "tts_voice": "Charon",
    "web_search_default": "false",
    "timezone": "Asia/Manila",
}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_connection() -> sqlite3.Connection:
    parent_dir = os.path.dirname(DB_PATH)
    if parent_dir:
        os.makedirs(parent_dir, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db() -> None:
    conn = get_connection()
    try:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS conversations (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                language TEXT NOT NULL DEFAULT 'auto',
                last_interaction_id TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS messages (
                id TEXT PRIMARY KEY,
                conversation_id TEXT NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                sources_json TEXT,
                attachments_json TEXT,
                tool_events_json TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS notes (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                content TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'General',
                pinned INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS memories (
                id TEXT PRIMARY KEY,
                key TEXT NOT NULL,
                value TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'Preference',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS tasks (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                priority TEXT NOT NULL DEFAULT 'medium',
                status TEXT NOT NULL DEFAULT 'pending',
                due_at TEXT,
                reminder_at TEXT,
                reminder_notified INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS documents (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                mime_type TEXT NOT NULL,
                size INTEGER NOT NULL,
                text_content TEXT,
                base64_data TEXT,
                analysis_summary TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS calc_history (
                id TEXT PRIMARY KEY,
                expression TEXT NOT NULL,
                result TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS social_drafts (
                id TEXT PRIMARY KEY,
                platform TEXT NOT NULL,
                action_type TEXT NOT NULL,
                title TEXT NOT NULL DEFAULT '',
                body TEXT NOT NULL,
                tags TEXT NOT NULL DEFAULT '',
                scheduled_for TEXT,
                status TEXT NOT NULL DEFAULT 'draft',
                external_note TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS integration_configs (
                platform TEXT PRIMARY KEY,
                account_label TEXT NOT NULL DEFAULT '',
                channel_or_page_id TEXT NOT NULL DEFAULT '',
                auto_confirm_required INTEGER NOT NULL DEFAULT 1,
                updated_at TEXT NOT NULL
            );
            """
        )

        for k, v in DEFAULT_SETTINGS.items():
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (k, v)
            )

        ts = now_iso()
        conn.execute(
            "INSERT OR IGNORE INTO integration_configs (platform, account_label, channel_or_page_id, auto_confirm_required, updated_at) VALUES (?, ?, ?, 1, ?)",
            ("youtube", "YouTube Studio Channel", "", ts),
        )
        conn.execute(
            "INSERT OR IGNORE INTO integration_configs (platform, account_label, channel_or_page_id, auto_confirm_required, updated_at) VALUES (?, ?, ?, 1, ?)",
            ("facebook", "Facebook Creator Page", "", ts),
        )

        count = conn.execute("SELECT COUNT(*) FROM conversations").fetchone()[0]
        if count == 0:
            cid = str(uuid.uuid4())
            conn.execute(
                "INSERT INTO conversations (id, title, language, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
                (cid, "Initial Briefing", "auto", ts, ts),
            )
            conn.execute(
                "INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)",
                (str(uuid.uuid4()), cid, "assistant", DEFAULT_GREETING, ts),
            )
        conn.commit()
    finally:
        conn.close()
