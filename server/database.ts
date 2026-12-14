import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export function openDatabase(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(directory, 'chitra.sqlite'))
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS account (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      salt BLOB NOT NULL,
      digest BLOB NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      expires INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      updated INTEGER NOT NULL,
      trashed INTEGER NOT NULL DEFAULT 0,
      revision INTEGER NOT NULL DEFAULT 1,
      document TEXT NOT NULL,
      session TEXT REFERENCES sessions(id) ON DELETE SET NULL,
      writer TEXT,
      deadline INTEGER
    ) STRICT;
    CREATE TABLE IF NOT EXISTS assets (
      id TEXT PRIMARY KEY,
      mime TEXT NOT NULL,
      data BLOB NOT NULL
    ) STRICT;
    DROP TABLE IF EXISTS agents;
    CREATE TABLE IF NOT EXISTS oauth_clients (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      redirect_uris TEXT NOT NULL,
      method TEXT NOT NULL,
      secret TEXT,
      created INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS oauth_grants (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
      access TEXT NOT NULL CHECK (access IN ('read', 'edit')),
      resource TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      challenge TEXT NOT NULL,
      code TEXT UNIQUE,
      access_token TEXT UNIQUE,
      access_expires INTEGER,
      refresh_token TEXT UNIQUE,
      expires INTEGER NOT NULL,
      created INTEGER NOT NULL,
      last_used INTEGER
    ) STRICT;
    CREATE TABLE IF NOT EXISTS file_history (
      file_id TEXT REFERENCES files(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL,
      document TEXT NOT NULL,
      PRIMARY KEY (file_id, revision)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS shares (
      id TEXT PRIMARY KEY,
      file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      digest TEXT NOT NULL UNIQUE,
      label TEXT NOT NULL DEFAULT '',
      commenting INTEGER NOT NULL DEFAULT 1,
      created INTEGER NOT NULL,
      opened INTEGER
    ) STRICT;
    CREATE INDEX IF NOT EXISTS shares_file ON shares(file_id);
    CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      thread TEXT REFERENCES comments(id) ON DELETE CASCADE,
      share_id TEXT REFERENCES shares(id) ON DELETE SET NULL,
      role TEXT NOT NULL CHECK (role IN ('owner', 'guest')),
      author TEXT,
      name TEXT NOT NULL,
      email TEXT,
      body TEXT NOT NULL,
      layer TEXT,
      fx REAL,
      fy REAL,
      x REAL,
      y REAL,
      resolved INTEGER,
      created INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS comments_file ON comments(file_id, created);
    CREATE TRIGGER IF NOT EXISTS version_design AFTER UPDATE OF document ON files
    WHEN NEW.revision > OLD.revision
    BEGIN
      INSERT INTO file_history VALUES (OLD.id, OLD.revision, OLD.document);
      DELETE FROM file_history WHERE file_id = NEW.id AND revision < NEW.revision - 20;
    END;
  `)
  return db
}
