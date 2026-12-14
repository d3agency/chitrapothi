import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatVersion, indexDesign, maxDepth, newFrame, newRect, newText, parseDesign, type Design, type Layer } from '../src/model.ts'
import { Session, type Snapshot } from '../src/session.ts'

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) freeze(child)
  }
  return value
}

function layers(design: Design) {
  return [...indexDesign(design).values()].map(entry => entry.layer)
}

function sample(rand: () => number, depth = 0): Layer {
  const roll = rand()
  if (depth < 3 && roll < .45) {
    const frame = { ...newFrame(), layout: (['free', 'row', 'column'] as const)[Math.floor(rand() * 3)]!, x: Math.floor(rand() * 400), y: Math.floor(rand() * 400) }
    frame.children = Array.from({ length: Math.floor(rand() * 4) }, () => sample(rand, depth + 1))
    return frame
  }
  return { ...(roll < .75 ? newText(`Text ${Math.floor(rand() * 100)}`) : newRect()), x: Math.floor(rand() * 300), y: Math.floor(rand() * 300) }
}

function check(session: Session, previous: Snapshot, step: string) {
  const { document, selection } = session.current
  const where = `after ${step}`
  parseDesign(structuredClone(document))
  const index = indexDesign(document)
  assert.deepEqual([...session.entries.keys()].sort(), [...index.keys()].sort(), `entries match the document ${where}`)
  for (const [id, entry] of index) {
    const held = session.entries.get(id)
    assert.ok(held && held.layer === entry.layer && held.parent === entry.parent && held.siblings === entry.siblings
      && held.depth === entry.depth && held.locked === entry.locked && held.hidden === entry.hidden, `entry ${id} is current ${where}`)
    assert.ok(entry.depth < maxDepth, `depth stays under ${maxDepth} ${where}`)
  }
  assert.equal(new Set(selection).size, selection.length, `selection has no duplicates ${where}`)
  const first = selection[0] === undefined ? undefined : session.entries.get(selection[0])
  for (const id of selection) {
    const entry = session.entries.get(id)
    assert.ok(entry, `selection refers to existing layers ${where}`)
    assert.equal(entry.siblings, first?.siblings, `selected layers are siblings ${where}`)
  }
  const before = new Map(layers(previous.document).map(layer => [layer.id, layer]))
  for (const layer of layers(document)) {
    const old = before.get(layer.id)
    if (old && old !== layer) assert.notEqual(JSON.stringify(old), JSON.stringify(layer), `unchanged layer ${layer.id} keeps its object ${where}`)
  }
  assert.ok(session.past.length <= 80, `history stays bounded ${where}`)
}

function run(seed: number, steps: number) {
  const rand = random(seed)
  const pick = <T,>(items: readonly T[]) => items[Math.floor(rand() * items.length)]
  const design: Design = { version: formatVersion, layers: Array.from({ length: 2 + Math.floor(rand() * 3) }, () => {
    const board = { ...newFrame('Board'), layout: 'free' as const, w: 800, h: 600 }
    board.children = Array.from({ length: 1 + Math.floor(rand() * 4) }, () => sample(rand, 1))
    return board
  }) }
  const saved: Design[] = []
  const session = new Session({ document: freeze(parseDesign(design)), readOnly: false, save: document => saved.push(document) })
  const ids = () => [...session.entries.keys()]
  const frames = () => [...session.entries.values()].filter(entry => entry.layer.kind === 'frame').map(entry => entry.layer.id)
  const ops: Record<string, () => void> = {
    select: () => session.select(pick(ids()), rand() < .4),
    nudge: () => session.modify(layer => { layer.x += 1 }),
    rename: () => session.modify(layer => { layer.name = `Renamed ${Math.floor(rand() * 9)}` }),
    restyle: () => session.modify(layer => { if (layer.kind === 'frame') layer.padding = { top: 1, right: 2, bottom: 3, left: 4 } }),
    toggle: () => {
      const id = pick(ids())
      const key = rand() < .5 ? 'hidden' : 'locked'
      session.change(entries => { const item = id && entries.get(id); if (item) item.layer[key] = !item.layer[key] })
    },
    add: () => session.add(rand() < .3 ? newFrame() : newText(), rand() < .7 ? pick(frames()) : undefined),
    remove: () => session.remove(),
    copy: () => session.copy(),
    reorder: () => { const id = pick(ids()); if (id) session.reorder(id, rand() < .5 ? -1 : 1) },
    moveInto: () => { const id = pick(ids()); if (id) session.moveInto(id, rand() < .8 ? pick(frames()) : undefined, 10, 20) },
    undo: () => session.undo(),
    redo: () => session.undo(true),
    roundTrip: () => {
      const start = session.current
      if (!session.past.length) return
      session.undo()
      session.undo(true)
      assert.equal(session.current.document, start.document, 'undo then redo returns the same document')
    },
    drag: () => {
      const before = session.current
      const moves = 1 + Math.floor(rand() * 4)
      for (let i = 1; i <= moves; i++) session.change(entries => {
        for (const id of before.selection) { const item = entries.get(id); if (item) { item.layer.x += i; item.layer.y -= i } }
      }, before)
      if (rand() < .3) session.preview(before)
      else session.commit(before)
    },
    agent: () => {
      const next = structuredClone(session.current.document)
      const target = pick(layers(next))
      if (target) target.name = 'Agent'
      const bogus = [pick(ids()) ?? '', pick(ids()) ?? '', crypto.randomUUID()]
      session.receive([parseDesign(next)], rand() < .5 ? [...bogus, bogus[0]!] : undefined)
    },
  }
  const names = Object.keys(ops)
  for (let i = 0; i < steps; i++) {
    const name = pick(names)!
    const previous = session.current
    const editable = session.editable
    ops[name]!()
    freeze(session.current)
    check(session, previous, `step ${i} (${name}) of seed ${seed}`)
    if (name !== 'agent' && session.current.document !== previous.document) assert.equal(saved.at(-1), session.current.document, `a local edit saves the document it shows after step ${i} (${name}) of seed ${seed}`)
    if (!editable && ['nudge', 'rename', 'restyle', 'remove', 'copy'].includes(name)) assert.equal(session.current.document, previous.document, `a locked, hidden or empty selection is not edited after step ${i} (${name}) of seed ${seed}`)
  }
}

test('random edit sequences keep the document, index, selection, history and shared layers consistent', () => {
  for (let seed = 1; seed <= 60; seed++) run(seed, 300)
})

test('an edit copies only the path to the layers it touches and leaves the rest shared', () => {
  const boards = Array.from({ length: 3 }, () => {
    const board = { ...newFrame('Board'), layout: 'free' as const }
    const card = { ...newFrame('Card'), layout: 'column' as const }
    card.children = [newText('One'), newText('Two')]
    board.children = [card, newRect()]
    return board
  })
  const document = freeze(parseDesign({ version: formatVersion, layers: boards }))
  const session = new Session({ document, readOnly: false, save() {} })
  const [first, second] = session.current.document.layers
  assert(first?.kind === 'frame' && second?.kind === 'frame')
  const card = first.children[0]
  assert(card?.kind === 'frame')
  session.select(card.children[1]?.id)
  session.modify(layer => { layer.name = 'Changed' })
  const [nextFirst, nextSecond] = session.current.document.layers
  assert(nextFirst?.kind === 'frame' && nextFirst !== first)
  assert.equal(nextSecond, second)
  const nextCard = nextFirst.children[0]
  assert(nextCard?.kind === 'frame' && nextCard !== card)
  assert.equal(nextCard.children[0], card.children[0])
  assert.equal(nextCard.children[1]?.name, 'Changed')
  assert.equal(nextFirst.children[1], first.children[1])
  assert.equal(card.children[1]?.name, 'Text')
})

test('a selection pushed by an agent is narrowed to existing, unique siblings', () => {
  const board = newFrame('Board')
  const [a, b] = [newRect(), newRect()]
  const nested = newFrame('Nested')
  const deep = newRect()
  nested.children = [deep]
  board.children = [a, b, nested]
  const session = new Session({ document: parseDesign({ version: formatVersion, layers: [board] }), readOnly: false, save() {} })
  session.receive([], [a.id, a.id, crypto.randomUUID(), b.id, deep.id])
  assert.deepEqual(session.current.selection, [a.id, b.id])
})
