import { createReadStream, createWriteStream, linkSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { pipeline } from 'node:stream/promises'

const command = process.argv[2]
if (command !== 'backup' && command !== 'restore') {
  throw new Error('Usage: node server/snapshot.ts backup > backup.sqlite | restore < backup.sqlite')
}
const directory = resolve(process.env.DATA_DIR ?? 'data')
const live = join(directory, 'chitra.sqlite')
if (command === 'restore') {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  if (readdirSync(directory).length !== 0) throw new Error('Restore into an empty DATA_DIR.')
} else if (process.stdout.isTTY) {
  throw new Error('Redirect the backup to a file.')
}

const temp = mkdtempSync(join(directory, '.snapshot-'))
const snapshot = join(temp, 'snapshot.sqlite')
try {
  if (command === 'backup') {
    const db = new DatabaseSync(live, { readOnly: true })
    try {
      await backup(db, snapshot)
    } finally {
      db.close()
    }
  } else {
    await pipeline(process.stdin, createWriteStream(snapshot, { mode: 0o600 }))
  }

  const check = new DatabaseSync(snapshot)
  try {
    if (check.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') {
      throw new Error('SQLite integrity check failed.')
    }
    if (!check.prepare('SELECT salt, digest FROM account WHERE id = 1').get()) {
      throw new Error('No account in snapshot.')
    }
    check.prepare('SELECT id, mime, data FROM assets LIMIT 0').all()
    check.prepare('SELECT id, document, revision FROM files LIMIT 0').all()
    check.exec('PRAGMA journal_mode = DELETE; DELETE FROM sessions;')
    for (const table of ['agents', 'oauth_grants', 'oauth_clients']) {
      if (check.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) check.exec(`DELETE FROM ${table}`)
    }
  } finally {
    check.close()
  }
  if (command === 'backup') {
    await pipeline(createReadStream(snapshot), process.stdout)
  } else {
    linkSync(snapshot, live)
  }
} finally {
  rmSync(temp, { recursive: true, force: true })
}
