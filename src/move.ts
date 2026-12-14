import { bounds, origin, planeBox, size, snap, type Box, type Guide } from './geometry'
import { indexDesign, maxDepth, shift, type Design, type Draft, type Entry } from './model'
import type { Session } from './session'

export type Pointer = { clientX: number; clientY: number; shiftKey: boolean; altKey: boolean }
export type Hint = { guides: Guide[]; slots: Box[]; target?: Box; box?: Box }
export const noHint: Hint = { guides: [], slots: [] }

type Plan = { parent?: string; flex: boolean; index: number; positions: number[][] }
type Frame = { flex: boolean; dx: number; dy: number; guides: Guide[]; target?: string }

export function moveSelection({ session, root, ghosts, zoom, start, show }: {
  session: Session
  root: HTMLElement
  ghosts: HTMLElement
  zoom: number
  start: Pointer
  show: (hint: Hint) => void
}) {
  const before = session.current
  const known = session.entries
  const primary = session.selected[0]
  if (!primary) return
  const ids = primary.siblings.filter(layer => before.selection.includes(layer.id)).map(layer => layer.id)
  const node = (id: string) => root.querySelector<HTMLElement>(`[data-id="${id}"]`)
  const rects = ids.flatMap(id => planeBox(id, root, zoom) ?? [])
  if (rects.length !== ids.length) return
  const from = bounds(rects)
  const home = primary.parent?.id
  const floating = ids.every(id => known.get(id)?.layer.position === 'absolute')
  const pinned = ids.some(id => known.get(id)?.layer.kind === 'frame' && !known.get(id)?.parent)
  const reach = Math.max(...ids.flatMap(id => {
    const layer = known.get(id)?.layer
    return layer ? [...indexDesign({ layers: [layer] }).values()].map(entry => entry.depth) : []
  }))
  const clones = ids.flatMap(id => {
    const copy = node(id)?.cloneNode(true)
    if (!(copy instanceof HTMLElement)) return []
    for (const el of [copy, ...copy.querySelectorAll('[data-id]')]) el.removeAttribute('data-id')
    copy.removeAttribute('contenteditable')
    copy.className = 'ghost'
    return [copy]
  })
  clones.forEach((clone, i) => {
    const rect = rects[i]
    if (!rect) return
    Object.assign(clone.style, { position: 'absolute', margin: '0', flex: 'none', maxWidth: 'none', transform: 'none',
      width: `${rect.w}px`, height: `${rect.h}px`, display: 'none' })
  })
  ghosts.append(...clones)
  const toPlane = (p: Pointer) => {
    const rect = root.getBoundingClientRect()
    return { x: (p.clientX - rect.left) / zoom, y: (p.clientY - rect.top) / zoom }
  }
  const grab = toPlane(start)
  let moved = false
  let last = ''
  let frame: Frame | undefined
  let fixed: Box[] | undefined

  function container(p: Pointer): Entry | undefined {
    if (pinned) return
    const dragged = ids.flatMap(id => node(id) ?? [])
    for (const el of document.elementsFromPoint(p.clientX, p.clientY)) {
      if (!(el instanceof HTMLElement) || !root.contains(el) || dragged.some(item => item.contains(el))) continue
      const entry = el.dataset.id ? known.get(el.dataset.id) : undefined
      if (entry?.layer.kind === 'frame' && !entry.locked && !entry.hidden && entry.depth + 1 + reach < maxDepth) return entry
    }
  }

  function place(entries: Draft['entries'], design: Design, plan: Plan) {
    const moving = ids.flatMap(id => entries.get(id) ?? [])
    const dest = plan.parent ? entries.get(plan.parent)?.layer : undefined
    const list = dest?.kind === 'frame' ? dest.children : design.layers
    const stay = !plan.flex && plan.parent === home
    if (!stay) {
      for (const entry of moving) {
        entry.siblings.splice(entry.siblings.indexOf(entry.layer), 1)
        delete entry.layer.position
        delete entry.layer.right
        delete entry.layer.bottom
      }
      list.splice(plan.flex ? plan.index : list.length, 0, ...moving.map(entry => entry.layer))
    }
    if (plan.flex) return
    moving.forEach(({ layer }, i) => {
      const [x = 0, y = 0] = plan.positions[i] ?? []
      if (stay) return shift(layer, x, y)
      layer.x = x
      layer.y = y
      const rect = rects[i]
      if (!rect) return
      if (layer.width === 'fill') { layer.width = 'fixed'; layer.w = size(rect.w) }
      if (layer.height === 'fill') { layer.height = 'fixed'; layer.h = size(rect.h) }
    })
  }

  function paint() {
    if (!frame) return
    const { flex, dx, dy, guides, target } = frame
    clones.forEach((clone, i) => {
      const rect = rects[i]
      if (!rect) return
      clone.style.display = flex ? '' : 'none'
      clone.style.left = `${rect.x + dx}px`
      clone.style.top = `${rect.y + dy}px`
    })
    for (const id of ids) {
      const el = node(id)
      if (el) el.style.visibility = flex ? 'hidden' : ''
    }
    show({
      guides,
      target: target ? planeBox(target, root, zoom) : undefined,
      slots: flex ? ids.flatMap(id => planeBox(id, root, zoom) ?? []) : [],
      box: flex ? { ...from, x: from.x + dx, y: from.y + dy } : undefined,
    })
  }

  function move(p: Pointer) {
    const pos = toPlane(p)
    let dx = pos.x - grab.x
    let dy = pos.y - grab.y
    if (!moved && Math.hypot(dx, dy) * zoom < 3) return
    moved = true
    const lock = p.shiftKey ? Math.abs(dx) > Math.abs(dy) ? 'y' : 'x' : undefined
    if (lock === 'y') dy = 0
    if (lock === 'x') dx = 0
    const target = container(p)
    const parent = target?.layer.kind === 'frame' ? target.layer : undefined
    const flex = !!parent && parent.layout !== 'free' && !(floating && parent.id === home)
    const peers = (parent ? parent.children : before.document.layers).filter(layer => !ids.includes(layer.id))
    let guides: Guide[] = []
    let index = peers.length
    if (parent && flex) {
      const axis = parent.layout === 'row' ? 'x' : 'y'
      const side = axis === 'x' ? 'w' : 'h'
      const next = peers.findIndex(layer => {
        const rect = planeBox(layer.id, root, zoom)
        return rect && pos[axis] < rect[axis] + rect[side] / 2
      })
      if (next >= 0) index = next
    } else if (!p.altKey) {
      const still = parent?.id === home
      let others = still ? fixed : undefined
      if (!others) {
        others = peers.flatMap(layer => planeBox(layer.id, root, zoom) ?? [])
        const own = parent && planeBox(parent.id, root, zoom)
        if (own) others.push(own)
        if (still) fixed = others
      }
      const match = snap({ ...from, x: from.x + dx, y: from.y + dy }, others, zoom)
      guides = match.guides.filter(guide => guide.axis !== lock)
      if (lock !== 'x') dx += match.offset.x
      if (lock !== 'y') dy += match.offset.y
    }
    const stay = !flex && parent?.id === home
    const base = stay ? { x: 0, y: 0 } : origin(parent, root, zoom)
    const positions = flex ? [] : ids.map((id, i) => {
      const layer = known.get(id)?.layer
      const rect = rects[i]
      if (stay && layer) return [Math.round(dx), Math.round(dy)]
      return rect ? [Math.round(rect.x + dx - base.x), Math.round(rect.y + dy - base.y)] : []
    })
    const plan: Plan = { parent: parent?.id, flex, index: flex ? index : 0, positions }
    const key = JSON.stringify(plan)
    frame = { flex, dx, dy, guides, target: parent && (flex || parent.id !== home) ? parent.id : undefined }
    if (key !== last) {
      last = key
      session.change((entries, design) => place(entries, design, plan), before)
    }
    paint()
  }

  function end(cancel: boolean) {
    for (const clone of clones) clone.remove()
    for (const id of ids) {
      const el = node(id)
      if (el) el.style.visibility = ''
    }
    frame = undefined
    show(noHint)
    if (!moved) return
    if (cancel) session.preview(before)
    else session.commit(before)
  }

  return { move, end, paint }
}
