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
    CREATE TRIGGER IF NOT EXISTS version_design AFTER UPDATE OF document ON files
    WHEN NEW.revision > OLD.revision
    BEGIN
      INSERT INTO file_history VALUES (OLD.id, OLD.revision, OLD.document);
      DELETE FROM file_history WHERE file_id = NEW.id AND revision < NEW.revision - 20;
    END;
  `)
  return db
}
