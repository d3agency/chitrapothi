import type { SQLTagStore } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from './http.ts'

const state = z.strictObject({
  writer: z.uuidv4(), revision: z.int().positive(), busy: z.boolean(),
  selection: z.array(z.uuid()).max(1000), focus: z.boolean(),
})

type Presence = {
  writer: string
  revision: number
  selection: string[]
  pending?: string[]
  busy: boolean
  seen: number
  focused: number
}

export function liveEditors(sql: SQLTagStore, now: () => number) {
  const tabs = new Map<string, Presence>()
  function current(id: string) {
    const tab = tabs.get(id)
    if (!tab) return
    if (now() - tab.seen < 35000 &&
        sql.get`SELECT 1 FROM files WHERE id = ${id} AND session IS NOT NULL AND writer = ${tab.writer} AND deadline > ${now()} AND trashed = 0`) {
      return tab
    }
    tabs.delete(id)
  }

  function active() {
    const list = [...tabs.keys()].flatMap(id => {
      const tab = current(id)
      return tab ? [{ id, ...tab }] : []
    })
    return list.sort((a, b) => b.focused - a.focused)[0]
  }

  function sync(id: string, session: string, input: unknown) {
    const { writer, selection, revision, busy, focus } = state.parse(input)
    const row = sql.get`SELECT name, revision, writer, session, deadline FROM files WHERE id = ${id} AND trashed = 0`
    if (!row || typeof row.revision !== 'number' || typeof row.name !== 'string') throw new HttpError(409, 'File unavailable.')
    const owned = session === row.session && writer === row.writer && Number(row.deadline) > now()
    const tab = tabs.get(id)
    const prior = tab?.writer === writer ? tab : undefined
    const desired = prior?.pending
    if (owned) {
      tabs.set(id, {
        writer, revision, busy, selection, seen: now(),
        focused: focus ? now() : prior?.focused ?? 0,
        pending: desired && desired.length === selection.length && desired.every((id, i) => selection[i] === id)
          ? undefined : desired,
      })
    }
    const result = { name: row.name, revision: row.revision, selection: owned && !busy ? desired : undefined }
    if (busy || revision === row.revision) return result
    const latest = sql.get`SELECT document FROM files WHERE id = ${id}`
    if (typeof latest?.document !== 'string') throw new HttpError(404, 'File missing.')
    const steps: unknown[] = []
    if (row.revision - revision > 1 && row.revision - revision <= 20) {
      const history = sql.all`SELECT document FROM file_history WHERE file_id = ${id} AND revision > ${revision} ORDER BY revision`
      let bytes = 0
      for (const item of history) {
        if (typeof item.document !== 'string' || (bytes += item.document.length) > 8_000_000) break
        steps.push(JSON.parse(item.document))
      }
    }
    return { ...result, steps, document: JSON.parse(latest.document) }
  }
  return { sync, current, active }
}
