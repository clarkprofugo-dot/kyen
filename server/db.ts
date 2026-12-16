import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const configuredDbPath = process.env.SQLITE_DB_PATH?.trim();
const dbPath = path.resolve(process.cwd(), configuredDbPath || path.join('data', 'anthony.db'));
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
export const db = new DatabaseSync(dbPath);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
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
`);

export const DEFAULT_GREETING = 'Good day. Anthony systems are online. How may I assist you?';

const DEFAULT_SETTINGS: Record<string, string> = {
  assistant_name: 'Anthony',
  personality_preset: 'jarvis',
  custom_instructions: '',
  language_mode: 'auto',
  verbosity: 'balanced',
  auto_speak: 'false',
  tts_engine: 'gemini',
  tts_voice: 'Charon',
  web_search_default: 'false',
  timezone: 'Asia/Manila',
};

const insertSettingStmt = db.prepare(
  'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
);
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
  insertSettingStmt.run(k, v);
}

const insertIntegrationStmt = db.prepare(
  'INSERT OR IGNORE INTO integration_configs (platform, account_label, channel_or_page_id, auto_confirm_required, updated_at) VALUES (?, ?, ?, 1, ?)'
);
const nowIso = new Date().toISOString();
insertIntegrationStmt.run('youtube', 'YouTube Studio Channel', '', nowIso);
insertIntegrationStmt.run('facebook', 'Facebook Creator Page', '', nowIso);

// Seed an initial welcome conversation if database is brand new
const convCountRow = db.prepare('SELECT COUNT(*) as count FROM conversations').get() as { count: number };
if (convCountRow.count === 0) {
  const initialConvId = crypto.randomUUID();
  db.prepare(
    'INSERT INTO conversations (id, title, language, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
  ).run(initialConvId, 'Initial Briefing', 'auto', nowIso, nowIso);

  db.prepare(
    'INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(crypto.randomUUID(), initialConvId, 'assistant', DEFAULT_GREETING, nowIso);
}

export function getSettingsMap(): Record<string, string> {
  const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>;
  const map: Record<string, string> = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    map[row.key] = row.value;
  }
  return map;
}

export function newId(): string {
  return crypto.randomUUID();
}
