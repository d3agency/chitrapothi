import { draft, duplicate, indexDesign, maxDepth, reuse, type Design, type Draft, type Entry, type Layer } from './model.ts'

export type Snapshot = { document: Design; selection: string[] }
type Change = (entries: Draft['entries'], design: Design) => string[] | void

export class Session {
  current: Snapshot
  entries: Map<string, Entry>
  past: Snapshot[] = []
  future: Snapshot[] = []
  readonly readOnly: boolean
  readonly save: (design: Design) => void
  update = () => {}

  constructor(options: { document: Design; readOnly: boolean; save: (design: Design) => void }) {
    const first = options.document.layers[0]
    this.current = { document: options.document, selection: first ? [first.id] : [] }
    this.entries = indexDesign(options.document)
    this.readOnly = options.readOnly
    this.save = options.save
  }

  get selected() {
    return this.current.selection.flatMap(id => this.entries.get(id) ?? [])
  }

  get editable() {
    return !this.readOnly && this.selected.length > 0 && this.selected.every(entry => !entry.locked && !entry.hidden)
  }

  select(id?: string, extend = false) {
    const entry = id ? this.entries.get(id) : undefined
    const previous = this.current.selection
    let selection: string[] = []
    if (entry && id) {
      selection = extend && this.selected[0]?.siblings === entry.siblings
        ? previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id]
        : [id]
    }
    this.current = { ...this.current, selection }
    this.update()
  }

  preview(snapshot: Snapshot) {
    this.current = snapshot
    this.entries = indexDesign(snapshot.document)
    this.update()
  }

  receive(steps: Design[], selection?: string[]) {
    for (const step of steps) {
      const document = reuse(step, this.current.document, this.entries)
      if (!this.readOnly) {
        this.past.push(this.current)
        if (this.past.length > 80) this.past.shift()
        this.future.length = 0
      }
      this.entries = indexDesign(document)
      this.current = { document, selection: this.siblings(this.current.selection) }
    }
    if (selection) this.current = { ...this.current, selection: this.siblings(selection) }
    this.update()
  }

  private siblings(ids: string[]) {
    const first = ids.map(id => this.entries.get(id)).find(entry => entry)
    return [...new Set(ids)].filter(id => this.entries.get(id)?.siblings === first?.siblings && first)
  }

  commit(before: Snapshot) {
    if (this.readOnly || before.document === this.current.document) return
    this.past.push(before)
    if (this.past.length > 80) this.past.shift()
    this.future.length = 0
    this.save(this.current.document)
    this.update()
  }

  undo(redo = false) {
    const snapshot = (redo ? this.future : this.past).pop()
    if (!snapshot) return
    ;(redo ? this.past : this.future).push(this.current)
    this.preview(snapshot)
    this.save(snapshot.document)
  }

  change(action: Change, start?: Snapshot) {
    if (this.readOnly) return
    const before = start ?? this.current
    const index = this.index(before.document)
    const { design, entries } = draft(before.document, index)
    const selection = action(entries, design) ?? before.selection
    this.preview({ document: reuse(design, before.document, index), selection })
    if (!start) this.commit(before)
  }

  private held?: { document: Design; entries: Map<string, Entry> }
  private index(document: Design) {
    if (document === this.current.document) return this.entries
    if (this.held?.document !== document) this.held = { document, entries: indexDesign(document) }
    return this.held.entries
  }

  modify(action: (layer: Layer) => void, start?: Snapshot) {
    if (!this.editable) return
    this.change(entries => {
      for (const id of this.current.selection) {
        const entry = entries.get(id)
        if (entry) action(entry.layer)
      }
    }, start)
  }

  add(layer: Layer, parent?: string) {
    const owner = parent ? this.entries.get(parent) : undefined
    if (owner && (owner.locked || owner.hidden || owner.depth >= maxDepth - 1)) return
    this.change((entries, design) => {
      const container = parent ? entries.get(parent)?.layer : undefined
      if (container?.kind === 'frame') container.children.push(layer)
      else design.layers.push(layer)
      return [layer.id]
    })
  }

  remove() {
    if (!this.editable) return
    this.change(entries => {
      for (const id of this.current.selection) {
        const entry = entries.get(id)
        if (entry) entry.siblings.splice(entry.siblings.indexOf(entry.layer), 1)
      }
      return []
    })
  }

  copy() {
    if (!this.editable) return
    this.change(entries => {
      const ids = []
      for (const id of this.current.selection) {
        const entry = entries.get(id)
        if (!entry) continue
        const clone = duplicate(entry.layer)
        if (!entry.parent && clone.kind === 'frame') {
          clone.x = entry.layer.x + clone.w + 64
          clone.y = entry.layer.y
        }
        entry.siblings.splice(entry.siblings.indexOf(entry.layer) + 1, 0, clone)
        ids.push(clone.id)
      }
      return ids
    })
  }

  reorder(id: string, offset: number) {
    const entry = this.entries.get(id)
    if (!entry || entry.locked) return
    const index = entry.siblings.indexOf(entry.layer)
    if (!entry.siblings[index + offset]) return
    this.change(entries => {
      const next = entries.get(id)
      if (!next) return
      next.siblings.splice(index, 1)
      next.siblings.splice(index + offset, 0, next.layer)
    })
  }

  moveInto(id: string, target: string | undefined, x: number, y: number) {
    const source = this.entries.get(id)
    const dest = target ? this.entries.get(target) : undefined
    if (!source || source.locked || source.parent?.id === target || dest?.locked || dest?.hidden) return
    if (dest && dest.layer.kind !== 'frame') return
    const subtree = indexDesign({ layers: [source.layer] })
    if (target && subtree.has(target)) return
    const depth = dest ? dest.depth + 1 : 0
    if ([...subtree.values()].some(e => e.depth + depth >= maxDepth)) return
    this.change((entries, design) => {
      const from = entries.get(id)
      const to = target ? entries.get(target)?.layer : undefined
      if (!from) return
      from.siblings.splice(from.siblings.indexOf(from.layer), 1)
      from.layer.x = x
      from.layer.y = y
      if (to?.kind === 'frame') to.children.push(from.layer)
      else design.layers.push(from.layer)
      return [id]
    })
  }
}
