import { randomUUID } from 'node:crypto'
import type { SQLOutputValue, SQLTagStore } from 'node:sqlite'
import { z } from 'zod'
import { parseDesign, type Design } from '../src/model.ts'
import { HttpError } from './http.ts'

const name = z.string().trim().min(1).max(255).refine(value => !value.includes('\0'))
const create = z.strictObject({ name, document: z.unknown() })
const copy = z.strictObject({ name })
const change = z.strictObject({ name: name.optional(), trashed: z.boolean().optional() })
const lease = z.strictObject({ writer: z.uuidv4() })
const save = lease.extend({ revision: z.int().nonnegative(), document: z.unknown() })
const leaseTime = 35_000

function info(row: Record<string, SQLOutputValue> | undefined) {
  if (!row) throw new HttpError(404, 'File not found.')
  const { id, name, updated, trashed, revision } = row
  return { id, name, updated, trashed: Boolean(trashed), revision }
}

export function encodeDesign(sql: SQLTagStore, input: unknown) {
  let design: Design
  try {
    design = parseDesign(input)
  } catch {
    throw new HttpError(400, 'Invalid design.')
  }
  const assets = new Set<string>()
  function visit(layers: Design['layers']) {
    for (const layer of layers) {
      if (layer.kind === 'frame') visit(layer.children)
      if (layer.kind === 'image' && layer.asset !== 'sunset') assets.add(layer.asset)
    }
  }
  visit(design.layers)
  for (const asset of assets) {
    if (!sql.get`SELECT 1 FROM assets WHERE id = ${asset}`) {
      throw new HttpError(400, 'Upload the missing image before saving.')
    }
  }
  const encoded = JSON.stringify(design)
  if (Buffer.byteLength(encoded) > 8 * 1024 * 1024) throw new HttpError(413, 'Design exceeds 8 MiB.')
  return encoded
}

export function fileApi(sql: SQLTagStore, now: () => number) {
  function list() {
    const rows = sql.all`SELECT id, name, updated, trashed, revision FROM files ORDER BY updated DESC, rowid DESC`
    return { files: rows.map(info) }
  }

  function write(method: string, path: string, session: string, input: unknown) {
    if (method === 'POST' && path === '/api/files') {
      const body = create.parse(input)
      const data = encodeDesign(sql, body.document)
      return info(sql.get`
        INSERT INTO files(id, name, updated, document)
        VALUES (${randomUUID()}, ${body.name}, ${now()}, ${data})
        RETURNING id, name, updated, trashed, revision
      `)
    }

    const match = /^\/api\/files\/([0-9a-f-]+)(?:\/(open|renew|close|copy))?$/.exec(path)
    const id = match?.[1]
    const action = match?.[2]
    const unknown = new HttpError(404, 'Unknown endpoint.')
    if (!id) throw unknown
    const conflict = new HttpError(409, 'This file changed or your edit lease expired. Reopen the file.')

    if (method === 'PATCH' && !action) {
      const body = change.parse(input)
      if (body.name === undefined && body.trashed === undefined) throw new HttpError(400, 'No changes.')
      const trashed = body.trashed === undefined ? null : Number(body.trashed)
      return info(sql.get`
        UPDATE files SET name = COALESCE(${body.name ?? null}, name),
          trashed = COALESCE(${trashed}, trashed), updated = ${now()},
          session = CASE WHEN ${trashed} = 1 THEN NULL ELSE session END
        WHERE id = ${id} RETURNING id, name, updated, trashed, revision
      `)
    }

    if (method === 'PUT' && !action) {
      const body = save.parse(input)
      const data = encodeDesign(sql, body.document)
      const time = now()
      const row = sql.get`
        UPDATE files SET document = ${data}, revision = revision + 1, updated = ${time}
        WHERE id = ${id} AND revision = ${body.revision} AND trashed = 0 AND json_extract(document, '$.version') = 1
          AND session = ${session} AND writer = ${body.writer} AND deadline > ${time}
        RETURNING id, name, updated, trashed, revision
      `
      if (!row) throw conflict
      return info(row)
    }

    if (method !== 'POST' || !action) throw unknown
    if (action === 'copy') {
      const { name } = copy.parse(input)
      return info(sql.get`
        INSERT INTO files(id, name, updated, document)
        SELECT ${randomUUID()}, ${name}, ${now()}, document FROM files WHERE id = ${id}
        RETURNING id, name, updated, trashed, revision
      `)
    }

    const { writer } = lease.parse(input)
    const time = now()
    if (action === 'open') {
      const owned = sql.get`
        UPDATE files SET session = ${session}, writer = ${writer}, deadline = ${time + leaseTime}
        WHERE id = ${id} AND trashed = 0 AND json_extract(document, '$.version') = 1 AND
          (session IS NULL OR deadline <= ${time} OR (session = ${session} AND writer = ${writer}))
        RETURNING id, name, updated, trashed, revision, document
      `
      const row = owned ?? sql.get`SELECT id, name, updated, trashed, revision, document FROM files WHERE id = ${id}`
      const file = info(row)
      if (file.trashed) throw conflict
      if (typeof row?.document !== 'string') throw new Error('Invalid stored design')
      if (!owned && JSON.parse(row.document).version !== 1) throw new HttpError(409, 'This file needs a different version of Chitrapothi.')
      return { file, document: JSON.parse(row.document), writable: Boolean(owned) }
    }
    if (action === 'renew') {
      const result = sql.run`
        UPDATE files SET deadline = ${time + leaseTime}
        WHERE id = ${id} AND session = ${session} AND writer = ${writer} AND deadline > ${time} AND trashed = 0
      `
      if (!result.changes) throw conflict
    } else {
      sql.run`UPDATE files SET session = NULL WHERE id = ${id} AND session = ${session} AND writer = ${writer}`
    }
    return {}
  }

  return { list, write }
}
