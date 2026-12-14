import { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical, ArrowDown, ArrowUp, ChevronDown, ChevronRight, Copy, Eye, EyeOff, Frame as FrameIcon, Image, Italic, Layers, Link, Lock, Shapes, Square, Strikethrough, Trash2, Type, Underline, Unlink, Unlock } from 'lucide-react'
import { fitWeight, fontInfo, fontLibrary, fontStack, weightPresets, type FontFamily } from './fonts'
import { findIcons, iconComponent } from './icons'
import { shortcutHint } from './text-shortcuts'
import { retext } from './rich-text'
import { bounds, free, origin, planeBox, size, type Axis, type Point } from './geometry'
import { borderStyles, colorAlpha, colorPattern, cornerKeys, decorationLines, decorationStyles, layerName, objectPositions, shift, sidesOf, textTransforms, sideKeys, withAlpha, type Layer, type ObjectPosition } from './model'
import type { Session, Snapshot } from './session'

type InspectorProps = {
  session: Session
  current: Snapshot
  plane: React.RefObject<HTMLDivElement | null>
  zoom: () => number
  replaceImage: () => void
}
const icons = { text: Type, rect: Square, frame: FrameIcon, image: Image, icon: Shapes }

type TreeProps = {
  session: Session
  current: Snapshot
  plane: React.RefObject<HTMLDivElement | null>
  zoom: () => number
  menu: (id: string, at: Point) => void
}

type TreeActions = {
  session: Session
  folds: ReturnType<typeof foldStore>
  menu: (id: string, at: Point) => void
  drop: (e: React.DragEvent, target?: string) => void
  rename: (id: string) => void
}

const none: string[] = []

function foldStore(initial: Iterable<string>) {
  const folded = new Set(initial)
  const listeners = new Set<() => void>()
  const emit = () => listeners.forEach(listener => listener())
  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    has: (id: string) => folded.has(id),
    set(id: string, closed: boolean) {
      if (closed === folded.has(id)) return
      if (closed) folded.add(id)
      else folded.delete(id)
      emit()
    },
    clear() {
      if (!folded.size) return
      folded.clear()
      emit()
    },
  }
}

function holds(session: Session, selection: string[], id: string) {
  return selection.some(item => {
    for (let entry = session.entries.get(item); entry; entry = entry.parent && session.entries.get(entry.parent.id)) {
      if (entry.layer.id === id) return true
    }
    return false
  })
}

export const Tree = memo(function Tree({ session, current, plane, zoom, menu }: TreeProps) {
  const [folds] = useState(() => foldStore([...session.entries.values()]
    .filter(e => e.depth >= 3 && e.layer.kind === 'frame').map(e => e.layer.id)))
  const [renaming, setRenaming] = useState('')
  const selectedId = current.selection[0]
  useLayoutEffect(() => {
    let parent = selectedId && session.entries.get(selectedId)?.parent
    while (parent) {
      folds.set(parent.id, false)
      parent = session.entries.get(parent.id)?.parent
    }
  }, [selectedId])
  const tree = useMemo<TreeActions>(() => ({
    session, folds, menu, rename: setRenaming,
    drop(e, target) {
      e.stopPropagation()
      e.preventDefault()
      if (!plane.current) return
      const id = e.dataTransfer.getData('application/x-layer')
      const scale = zoom()
      const rect = planeBox(id, plane.current, scale)
      const parent = target && session.entries.get(target)?.layer
      const local = origin(parent && parent.kind === 'frame' ? parent : undefined, plane.current, scale)
      if (rect) session.moveInto(id, target, Math.round(rect.x - local.x), Math.round(rect.y - local.y))
      folds.clear()
    },
  }), [session, folds, plane, zoom, menu])
  return <aside className="tree">
    <div className="panel-heading">Layers <Layers/></div>
    <div className="tree-content" onDrop={e => tree.drop(e)} onDragOver={e => e.preventDefault()}>
      {current.document.layers.map(layer => <LayerRow key={layer.id} layer={layer} depth={0} hidden={false} locked={false}
        selection={holds(session, current.selection, layer.id) ? current.selection : none} renaming={renaming} tree={tree}/>)}
    </div>
    <div className="tip">Drag a layer onto a frame to nest it. Drop below the list to move it out.</div>
  </aside>
})

type RowProps = {
  layer: Layer
  depth: number
  hidden: boolean
  locked: boolean
  selection: string[]
  renaming: string
  tree: TreeActions
}

const LayerRow = memo(Row)

function Row({ layer, depth, hidden: hiddenAbove, locked: parentLocked, selection, renaming, tree }: RowProps) {
  const { session, folds, menu, drop } = tree
  const id = layer.id
  const closed = useSyncExternalStore(folds.subscribe, () => folds.has(id))
  const selected = selection.includes(id)
  const Icon = icons[layer.kind]
  const hidden = hiddenAbove || layer.hidden
  const locked = parentLocked || layer.locked
  const rename = (name: string) => {
    tree.rename('')
    if (!name.trim() || name.trim() === layer.name) return
    session.change(entries => {
      const item = entries.get(id)
      if (item) item.layer.name = name.trim()
    })
  }
  const toggle = (key: 'hidden' | 'locked') => session.change(entries => {
    const item = entries.get(id)
    if (item) item.layer[key] = !item.layer[key]
  })
  return <div>
    <div className={`layer-row ${selected ? 'chosen' : ''} ${hidden ? 'dim' : ''}`}
      style={{ paddingLeft: 4 + depth * 13 }}
      draggable={!session.readOnly && !locked && renaming !== id}
      onDragStart={e => e.dataTransfer.setData('application/x-layer', id)}
      onDragOver={e => {
        if (layer.kind === 'frame') {
          e.preventDefault()
          e.currentTarget.classList.add('over')
        }
      }}
      onDragLeave={e => e.currentTarget.classList.remove('over')}
      onContextMenu={e => {
        if (renaming === id) return
        e.preventDefault()
        menu(id, { x: e.clientX, y: e.clientY })
      }}
      onDrop={e => {
        e.currentTarget.classList.remove('over')
        if (layer.kind === 'frame') drop(e, id)
        else e.stopPropagation()
      }}>
      {layer.kind === 'frame' && layer.children.length ? <button title="Toggle children" onClick={() => folds.set(id, !closed)}>
        {closed ? <ChevronRight/> : <ChevronDown/>}</button> : <span className="indent"/>}
      {renaming === id ? <input autoFocus defaultValue={layer.name} maxLength={150} onFocus={e => e.target.select()}
        onBlur={e => rename(e.target.value)} onKeyDown={e => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') tree.rename('')
        }}/> :
        <button className="layer-name" aria-pressed={selected} onClick={e => session.select(id, e.shiftKey)}
          onDoubleClick={() => { if (!locked && !session.readOnly) tree.rename(id) }}>
          <Icon/><span>{layerName(layer)}</span></button>}
      {!session.readOnly && !parentLocked && <>
        <button className={layer.locked ? '' : 'quiet'} title={layer.locked ? 'Unlock' : 'Lock'} onClick={() => toggle('locked')}>{layer.locked ? <Lock/> : <Unlock/>}</button>
        <button className={layer.hidden ? '' : 'quiet'} title={layer.hidden ? 'Show' : 'Hide'} onClick={() => toggle('hidden')}>{layer.hidden ? <EyeOff/> : <Eye/>}</button>
      </>}
    </div>
    {layer.kind === 'frame' && !closed && layer.children.map(child => <LayerRow key={child.id} layer={child} depth={depth + 1}
      hidden={hidden} locked={locked} selection={selection !== none && holds(session, selection, child.id) ? selection : none}
      renaming={renaming} tree={tree}/>)}
  </div>
}

const Live = createContext({ begin() {}, end() {}, cancel() {} })

function Value({ label, name, value: current, onChange, min = 0, max = 16000, step = 1, auto, title }: {
  label: string; name?: string; value: number | undefined; onChange: (value: number) => void; min?: number; max?: number; step?: number; title?: string
  auto?: { from: number; clear: () => void; label?: string }
}) {
  const live = useContext(Live)
  const [draft, setDraft] = useState<string>()
  const scrubbed = useRef(false)
  const value = current ?? auto?.from ?? 0
  const apply = (next: number) => {
    const clamped = Math.max(min, Math.min(Math.round(next * 100) / 100, max))
    if (clamped === current) return
    live.begin()
    onChange(clamped)
  }
  function scrub(event: React.PointerEvent<HTMLSpanElement>) {
    if (event.button !== 0 || event.currentTarget.closest('fieldset')?.disabled) return
    event.preventDefault()
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    const target = event.currentTarget
    const startX = event.clientX
    const startValue = value
    scrubbed.current = false
    target.setPointerCapture(event.pointerId)
    setDraft(undefined)
    const move = (e: globalThis.PointerEvent) => {
      const dx = e.clientX - startX
      if (!scrubbed.current && Math.abs(dx) < 2) return
      scrubbed.current = true
      apply(startValue + Math.round(dx / 2) * step * (e.shiftKey ? 10 : 1))
    }
    const up = () => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
      live.end()
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }
  return <label className="value" title={title} onClick={e => {
    if (scrubbed.current) e.preventDefault()
    scrubbed.current = false
  }}><span className="scrub" onPointerDown={scrub}>{label}</span>
    <input type="number" aria-label={name} step={step} min={min} max={max} placeholder={auto && (auto.label ?? 'Auto')}
      value={draft ?? (current === undefined ? '' : String(Number(current.toFixed(2))))}
      onChange={e => {
        setDraft(e.target.value)
        if (Number.isFinite(e.target.valueAsNumber)) apply(e.target.valueAsNumber)
        else if (auto && e.target.value === '' && current !== undefined) {
          live.begin()
          auto.clear()
        }
      }}
      onKeyDown={e => {
        if (e.key === 'Enter') e.currentTarget.blur()
        else if (e.key === 'Escape') {
          live.cancel()
          setDraft(undefined)
          e.currentTarget.blur()
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault()
          setDraft(undefined)
          apply(value + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1))
        }
      }}
      onBlur={() => {
        setDraft(undefined)
        live.end()
      }}/>
  </label>
}

function Choice<T extends string>({ label, value, options, onChange, title }: {
  label: string; value: T; options: T[]; onChange: (value: T) => void; title?: string
}) {
  return <label className="choice" title={title}>{label}
    <select aria-label={label} value={value} onChange={e => {
      const value = options.find(option => option === e.target.value)
      if (value) onChange(value)
    }}>{options.map(o => <option key={o}>{o}</option>)}</select>
  </label>
}

function Color({ label, color, change }: { label: string; color: string; change: (color: string) => void }) {
  const live = useContext(Live)
  const [draft, setDraft] = useState<string>()
  const [alphaDraft, setAlphaDraft] = useState<string>()
  const picker = useRef<HTMLInputElement>(null)
  const alpha = Math.round(colorAlpha(color) * 100)
  const apply = (value: string) => {
    if (!colorPattern.test(value) || value.toLowerCase() === color.toLowerCase()) return
    live.begin()
    change(value.toLowerCase())
  }
  const applyAlpha = (percent: number) => {
    if (!Number.isFinite(percent)) return
    const clamped = Math.min(100, Math.max(0, percent))
    apply(clamped === 100 ? color.slice(0, 7) : withAlpha(color.slice(0, 7), clamped / 100))
  }
  const keys = (cancel: () => void) => (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur()
    if (e.key === 'Escape') {
      live.cancel()
      cancel()
      e.currentTarget.blur()
    }
  }
  useEffect(() => {
    const input = picker.current
    const done = () => live.end()
    input?.addEventListener('change', done)
    return () => input?.removeEventListener('change', done)
  }, [live])
  return <label className="color">{label}
    <span className="swatch" style={{ '--swatch': color } as React.CSSProperties}>
      <input type="color" ref={picker} value={color.slice(0, 7)} onChange={e => apply(e.target.value + color.slice(7))} onBlur={() => live.end()}/>
    </span>
    <input className="hex" value={draft ?? color} maxLength={9} onChange={e => {
      setDraft(e.target.value)
      apply(e.target.value)
    }} onBlur={() => {
      setDraft(undefined)
      live.end()
    }} onKeyDown={keys(() => setDraft(undefined))}/>
    <input className="alpha" type="number" min={0} max={100} aria-label={`${label} alpha`} title="Alpha %"
      value={alphaDraft ?? String(alpha)} onChange={e => {
        setAlphaDraft(e.target.value)
        applyAlpha(e.target.valueAsNumber)
      }} onBlur={() => {
        setAlphaDraft(undefined)
        live.end()
      }} onKeyDown={keys(() => setAlphaDraft(undefined))}/>%
  </label>
}

function Edges({ layer, patch }: { layer: Extract<Layer, { kind: 'frame' | 'rect' | 'image' }>; patch: (changes: Partial<Layer>) => void }) {
  return <>
    <Split key={`${layer.id} radius`} title="Radius" noun="corner" keys={cornerKeys} labels={['TL', 'TR', 'BR', 'BL']} names={['Radius top left', 'Radius top right', 'Radius bottom right', 'Radius bottom left']}
      linked={[{ label: 'Radius', keys: cornerKeys }]} value={layer.radius ?? 0} onChange={radius => patch({ radius })}/>
    <Split key={`${layer.id} stroke`} title="Stroke" noun="side" keys={sideKeys} labels={['Top', 'Right', 'Bottom', 'Left']} names={['Stroke top', 'Stroke right', 'Stroke bottom', 'Stroke left']}
      linked={[{ label: 'Stroke', keys: sideKeys }]} value={layer.stroke ?? 0} onChange={stroke => patch({ stroke })}/>
    <Choice label="Border style" value={layer.borderStyle ?? 'solid'} options={[...borderStyles]}
      onChange={style => patch({ borderStyle: style === 'solid' ? undefined : style })}/>
    <Color label="Border" color={layer.border ?? '#c9cad3'} change={border => patch({ border })}/>
  </>
}

function Focus({ value, onChange }: { value: ObjectPosition; onChange: (value: ObjectPosition) => void }) {
  return <div className="focus" role="group" aria-label="Image position">
    <span>Focus</span>
    <div className="focus-grid">{objectPositions.map(spot =>
      <button key={spot} title={spot.replace('-', ' ')} aria-label={`Image position ${spot.replace('-', ' ')}`} aria-pressed={spot === value}
        onClick={() => onChange(spot)}/>)}</div>
  </div>
}

function Split<K extends string>({ title, noun, keys, labels, names, linked, value, onChange }: {
  title: string; noun: string; keys: readonly K[]; labels: readonly string[]; names: readonly string[]
  linked: { label: string; keys: readonly K[] }[]
  value: number | Record<K, number>; onChange: (value: number | Record<K, number>) => void
}) {
  const all = (typeof value === 'number' ? Object.fromEntries(keys.map(key => [key, value])) : value) as Record<K, number>
  const fits = linked.every(group => group.keys.every(key => all[key] === all[group.keys[0]!]))
  const [split, setSplit] = useState(!fits)
  useEffect(() => { if (!fits) setSplit(true) }, [fits])
  const set = (next: Record<K, number>) => {
    const values = keys.map(key => next[key])
    onChange(values.every(v => v === values[0]) ? values[0]! : next)
  }
  const fields = split ? keys.map((key, i) => ({ label: labels[i]!, name: names[i], keys: [key] })) : linked.map(group => ({ ...group, name: undefined }))
  return <div className="split">
    <div className={fields.length > 1 ? 'pair' : 'single'}>
      {fields.map(field => <Value key={field.label} label={field.label} name={field.name} value={all[field.keys[0]!]} max={2000}
        onChange={n => set({ ...all, ...Object.fromEntries(field.keys.map(key => [key, n])) })}/>)}
    </div>
    <button className="link" aria-label={`${title} per ${noun}`} aria-pressed={split}
      title={split ? `Use one ${title.toLowerCase()} value` : `Set each ${noun}`} onClick={() => {
        if (split && !fits) set(Object.fromEntries(linked.flatMap(group => group.keys.map(key => [key, all[group.keys[0]!]]))) as Record<K, number>)
        setSplit(!split)
      }}>{split ? <Unlink size={14}/> : <Link size={14}/>}</button>
  </div>
}

function IconPicker({ icon, choose }: { icon: string; choose: (icon: string) => void }) {
  const [query, setQuery] = useState('')
  const Current = iconComponent(icon)
  const results = query.trim() ? findIcons(query.trim(), 48) : []
  return <div className="icon-picker">
    <div className="icon-current">{Current && <Current size={18} aria-hidden/>}<span>{icon}</span></div>
    <input aria-label="Search icons" placeholder="Search icons" value={query} onChange={e => setQuery(e.target.value)}
      onKeyDown={e => { if (e.key === 'Escape') { setQuery(''); e.currentTarget.blur() } }}/>
    {query.trim() && <div className="icon-results" role="listbox" aria-label="Icons">
      {results.map(name => {
        const Icon = iconComponent(name)
        return <button key={name} role="option" aria-label={name} title={name} aria-selected={name === icon}
          onClick={() => { choose(name); setQuery('') }}>{Icon && <Icon size={18} aria-hidden/>}</button>
      })}
      {!results.length && <span className="icon-empty">No icons match.</span>}
    </div>}
  </div>
}

type TextLayer = Extract<Layer, { kind: 'text' }>
const categories = [['sans', 'Sans serif'], ['serif', 'Serif'], ['display', 'Display'], ['mono', 'Monospace']] as const

function FontPicker({ font, choose, cancel }: { font: FontFamily; choose: (font: FontFamily, preview: boolean) => void; cancel: () => void }) {
  const [open, setOpen] = useState<FontFamily>()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState<FontFamily>()
  const root = useRef<HTMLDivElement>(null)
  const search = query.trim().toLowerCase()
  const groups = categories.map(([category, title]) => ({
    title, fonts: fontLibrary.filter(item => item.category === category &&
      (!search || item.family.toLowerCase().includes(search) || title.toLowerCase().includes(search))).map(item => item.family),
  })).filter(group => group.fonts.length)
  const shown = groups.flatMap(group => group.fonts)
  const close = (revert: boolean) => {
    if (revert) cancel()
    setOpen(undefined)
    setQuery('')
    setActive(undefined)
  }
  const preview = (family: FontFamily) => {
    setActive(family)
    choose(family, true)
  }
  useEffect(() => {
    root.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active])
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) close(true)
    }
    window.addEventListener('pointerdown', outside, true)
    return () => window.removeEventListener('pointerdown', outside, true)
  })
  return <div className="font-picker" ref={root}>
    <div className="choice">Font
      <button aria-label="Font" aria-haspopup="listbox" aria-expanded={!!open} style={{ fontFamily: fontStack(font) }}
        onClick={() => open ? close(true) : setOpen(font)}>{font}<ChevronDown/></button>
    </div>
    {open && <div className="font-menu">
      <input type="search" aria-label="Search fonts" placeholder="Search fonts" autoFocus value={query}
        onChange={e => setQuery(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            const at = active ? shown.indexOf(active) : -1
            const next = shown[(at + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length] ?? shown[0]
            if (next) preview(next)
          } else if (e.key === 'Enter') {
            e.preventDefault()
            const pick = active ?? shown[0]
            if (pick) choose(pick, false)
            close(false)
          } else if (e.key === 'Escape') {
            e.preventDefault()
            close(true)
          }
        }}/>
      <div role="listbox" aria-label="Fonts" onPointerLeave={() => { if (active) { cancel(); setActive(undefined) } }}>
        {groups.map(group => <div role="group" aria-label={group.title} key={group.title}>
          <div className="font-group">{group.title}</div>
          {group.fonts.map(family => <div role="option" key={family} aria-selected={family === active} data-current={family === open || undefined}
            style={{ fontFamily: fontStack(family) }}
            onPointerEnter={() => preview(family)}
            onPointerDown={e => e.preventDefault()}
            onClick={() => { choose(family, false); close(false) }}>{family}</div>)}
        </div>)}
        {!shown.length && <div className="font-empty">No fonts match</div>}
      </div>
    </div>}
  </div>
}

function WeightName({ font, weight, onChange }: { font: FontFamily; weight: number; onChange: (weight: number) => void }) {
  const presets = weightPresets(font)
  const named = presets.some(([value]) => value === weight)
  return <label className="choice" title={`Bold ${shortcutHint('Bold')}`}>Weight name
    <select aria-label="Weight name" value={named ? String(weight) : 'custom'} onChange={e => onChange(Number(e.target.value))}>
      {!named && <option value="custom" disabled>Custom {weight}</option>}
      {presets.map(([value, name]) => <option key={value} value={value}>{name} {value}</option>)}
    </select>
  </label>
}
const lines = [['underline', 'Underline', Underline], ['line-through', 'Strikethrough', Strikethrough]] as const

function TextStyle({ layer, patch }: { layer: TextLayer; patch: (changes: Partial<TextLayer>) => void }) {
  const on = new Set(layer.decoration?.split(' ').filter(line => line !== 'none'))
  const toggle = (line: string) => {
    const next = lines.map(([name]) => name).filter(name => name === line ? !on.has(name) : on.has(name))
    patch({ decoration: decorationLines.find(value => value === next.join(' ')) ?? 'none' })
  }
  const slants = fontInfo(layer.font).italic
  return <>
    <div className="tools decoration">
      <button title={slants ? `Italic (${shortcutHint('Italic')})` : `${layer.font} has no italic`} aria-pressed={!!layer.italic}
        disabled={!slants && !layer.italic} onClick={() => patch({ italic: !layer.italic })}><Italic/></button>
      {lines.map(([line, title, Icon]) =>
        <button key={line} title={`${title} (${shortcutHint(title)})`} aria-pressed={on.has(line)} onClick={() => toggle(line)}><Icon/></button>)}
    </div>
    <div className="pair">
      <Choice label="Case" value={layer.textTransform ?? 'none'} options={[...textTransforms]}
        onChange={textTransform => patch({ textTransform })}/>
      <Value label="Max lines" value={layer.maxLines} min={1} max={100}
        auto={{ from: 1, label: 'All', clear: () => patch({ maxLines: undefined }) }} onChange={maxLines => patch({ maxLines: Math.round(maxLines) })}/>
    </div>
    {on.size > 0 && <details className="decoration-options">
      <summary>Line style</summary>
      <Choice label="Style" value={layer.decorationStyle ?? 'solid'} options={[...decorationStyles]}
        onChange={decorationStyle => patch({ decorationStyle })}/>
      <Color label="Line color" color={layer.decorationColor ?? layer.color} change={decorationColor => patch({ decorationColor })}/>
      {layer.decorationColor && <button className="replace" onClick={() => patch({ decorationColor: undefined })}>Use text color</button>}
      <div className="pair">
        <Value label="Thickness" value={layer.decorationThickness} min={.5} max={100} step={.5}
          auto={{ from: 1, clear: () => patch({ decorationThickness: undefined }) }} onChange={decorationThickness => patch({ decorationThickness })}/>
        <Value label="Offset" value={layer.underlineOffset} min={-100} max={100}
          auto={{ from: 0, clear: () => patch({ underlineOffset: undefined }) }} onChange={underlineOffset => patch({ underlineOffset })}/>
      </div>
    </details>}
  </>
}

export const Inspector = memo(function Inspector({ session, current, plane, zoom, replaceImage }: InspectorProps) {
  const [entry, ...rest] = session.selected
  const [measured, setMeasured] = useState<{ w: number; h: number }>()
  const pending = useRef<Snapshot | undefined>(undefined)
  const live = useMemo(() => ({
    begin() { pending.current ??= session.current },
    end() {
      const base = pending.current
      pending.current = undefined
      if (base) session.commit(base)
    },
    cancel() {
      const base = pending.current
      pending.current = undefined
      if (base) session.preview(base)
    },
  }), [session])
  useEffect(() => () => live.end(), [live, entry?.layer.id])
  useLayoutEffect(() => {
    const node = entry && plane.current?.querySelector(`[data-id="${entry.layer.id}"]`)
    if (!(node instanceof HTMLElement)) {
      setMeasured(undefined)
      return
    }
    const measure = () => setMeasured({ w: node.offsetWidth, h: node.offsetHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [entry?.layer.id, entry?.hidden, plane, current.document])
  if (!entry) return <aside><div className="panel-heading">Properties</div>
    <div className="tip">Select a layer to edit its properties.</div></aside>
  const { layer } = entry
  const patch = (changes: Partial<Layer>) => session.modify(item => {
    if (item.kind === layer.kind || !rest.length) Object.assign(item, changes)
  }, pending.current)
  function position(mode: 'flow' | 'absolute') {
    const root = plane.current
    const scale = zoom()
    const own = root && planeBox(layer.id, root, scale)
    const at = root && origin(entry?.parent, root, scale)
    session.modify(item => {
      delete item.right
      delete item.bottom
      if (mode === 'flow') return void delete item.position
      item.position = 'absolute'
      if (!own || !at) return
      item.x = Math.round(own.x - at.x)
      item.y = Math.round(own.y - at.y)
      if (item.width === 'fill') { item.width = 'fixed'; item.w = size(own.w) }
      if (item.height === 'fill') { item.height = 'fixed'; item.h = size(own.h) }
    })
  }
  function pin(axis: Axis, end: boolean) {
    const root = plane.current
    const parent = entry?.parent
    const scale = zoom()
    const own = root && planeBox(layer.id, root, scale)
    const box = root && parent && planeBox(parent.id, root, scale)
    if (!own || !box || !parent) return
    const stroke = sidesOf(parent.stroke)
    session.modify(item => {
      if (axis === 'x') {
        item.x = Math.round(own.x - box.x - stroke.left)
        if (end) item.right = Math.round(box.x + box.w - stroke.right - own.x - own.w)
        else delete item.right
      } else {
        item.y = Math.round(own.y - box.y - stroke.top)
        if (end) item.bottom = Math.round(box.y + box.h - stroke.bottom - own.y - own.h)
        else delete item.bottom
      }
    })
  }
  function align(axis: Axis, fraction: number) {
    const root = plane.current
    if (!root) return
    const scale = zoom()
    const rects = session.selected.flatMap(item => planeBox(item.layer.id, root, scale) ?? [])
    const all = bounds(rects)
    const dim = axis === 'x' ? 'w' : 'h'
    session.modify(item => {
      const rect = planeBox(item.id, root, scale)
      const by = rect ? Math.round(all[axis] - rect[axis] + (all[dim] - rect[dim]) * fraction) : 0
      shift(item, axis === 'x' ? by : 0, axis === 'y' ? by : 0)
    })
  }
  const canFit = layer.kind === 'text' || layer.kind === 'frame' && layer.layout !== 'free'
  const modes: Array<Layer['width']> = ['fixed']
  if (canFit) modes.push('fit')
  if (!free(entry)) modes.push('fill')
  return <aside className="inspector" key={layer.id}>
    <div className="panel-heading">{rest.length ? `${rest.length + 1} selected` : layer.name}
      {!session.editable && <Lock/>}</div>
    <Live.Provider value={live}><fieldset disabled={!session.editable}>
      <section className="tools">
        {!rest.length && <>
          <button title="Move up" onClick={() => session.reorder(layer.id, -1)}><ArrowUp/></button>
          <button title="Move down" onClick={() => session.reorder(layer.id, 1)}><ArrowDown/></button>
        </>}
        <button title="Duplicate" onClick={() => session.copy()}><Copy/></button>
        <button title="Delete" onClick={() => session.remove()}><Trash2/></button>
      </section>
      {rest.length ? free(entry) && <section>
        <h3>Align selection</h3>
        <div className="tools">
          <button title="Align left" onClick={() => align('x', 0)}><AlignStartVertical/></button>
          <button title="Center horizontally" onClick={() => align('x', .5)}><AlignCenterVertical/></button>
          <button title="Align right" onClick={() => align('x', 1)}><AlignEndVertical/></button>
          <button title="Align top" onClick={() => align('y', 0)}><AlignStartHorizontal/></button>
          <button title="Center vertically" onClick={() => align('y', .5)}><AlignCenterHorizontal/></button>
          <button title="Align bottom" onClick={() => align('y', 1)}><AlignEndHorizontal/></button>
        </div></section> :
        <>
          <section>
            <h3>Geometry</h3>
            {entry.parent && entry.parent.layout !== 'free' &&
              <Choice label="Position" value={layer.position ?? 'flow'} options={['flow', 'absolute']} onChange={position}/>}
            {free(entry) && <div className="pair">
              {layer.right === undefined
                ? <Value label="X" min={-1000000} max={1000000} value={layer.x} onChange={x => patch({ x })}/>
                : <Value label="Right" min={-1000000} max={1000000} value={layer.right} onChange={right => patch({ right })}/>}
              {layer.bottom === undefined
                ? <Value label="Y" min={-1000000} max={1000000} value={layer.y} onChange={y => patch({ y })}/>
                : <Value label="Bottom" min={-1000000} max={1000000} value={layer.bottom} onChange={bottom => patch({ bottom })}/>}
            </div>}
            {free(entry) && entry.parent && <div className="pair">
              <Choice label="Pin X" value={layer.right === undefined ? 'left' : 'right'} options={['left', 'right']} onChange={edge => pin('x', edge === 'right')}/>
              <Choice label="Pin Y" value={layer.bottom === undefined ? 'top' : 'bottom'} options={['top', 'bottom']} onChange={edge => pin('y', edge === 'bottom')}/>
            </div>}
            <div className="pair">
              <Value label="W" min={1} value={layer.width === 'fixed' ? layer.w : measured?.w ?? layer.w} onChange={w => patch({ w, width: 'fixed' })}/>
              <Value label="H" min={1} value={layer.height === 'fixed' ? layer.h : measured?.h ?? layer.h} onChange={h => patch({ h, height: 'fixed' })}/>
            </div>
            {modes.length > 1 && <div className="pair">
              <Choice label="Width" value={layer.width} options={modes} onChange={width => patch({ width, w: measured?.w || layer.w })}/>
              <Choice label="Height" value={layer.height} options={modes} onChange={height => patch({ height, h: measured?.h || layer.h })}/>
            </div>}
            <div className="pair">
              <Value label="Min W" min={1} value={layer.minW} auto={{ from: 1, label: 'None', clear: () => patch({ minW: undefined }) }} onChange={minW => patch({ minW })}/>
              <Value label="Max W" min={1} value={layer.maxW} auto={{ from: Math.round(measured?.w ?? layer.w), label: 'None', clear: () => patch({ maxW: undefined }) }} onChange={maxW => patch({ maxW })}/>
            </div>
            <div className="pair">
              <Value label="Min H" min={1} value={layer.minH} auto={{ from: 1, label: 'None', clear: () => patch({ minH: undefined }) }} onChange={minH => patch({ minH })}/>
              <Value label="Max H" min={1} value={layer.maxH} auto={{ from: Math.round(measured?.h ?? layer.h), label: 'None', clear: () => patch({ maxH: undefined }) }} onChange={maxH => patch({ maxH })}/>
            </div>
          </section>
          {layer.kind === 'frame' && <section>
            <h3>Auto layout</h3>
            <Choice label="Layout" value={layer.layout} options={['free', 'row', 'column']}
              onChange={layout => {
                if (layout !== 'free' || !plane.current) return patch({ layout })
                const root = plane.current
                const scale = zoom()
                const local = origin(layer, root, scale)
                const rect = planeBox(layer.id, root, scale)
                session.modify(node => {
                  if (node.kind !== 'frame' || !rect) return
                  node.layout = 'free'
                  node.w = Math.round(rect.w)
                  node.h = Math.round(rect.h)
                  node.width = node.height = 'fixed'
                  for (const child of node.children) {
                    const childBox = planeBox(child.id, root, scale)
                    if (!childBox) continue
                    child.x = Math.round(childBox.x - local.x)
                    child.y = Math.round(childBox.y - local.y)
                    if (child.width === 'fill') { child.width = 'fixed'; child.w = Math.max(1, Math.round(childBox.w)) }
                    if (child.height === 'fill') { child.height = 'fixed'; child.h = Math.max(1, Math.round(childBox.h)) }
                  }
                })
              }}/>
            {layer.layout !== 'free' && <>
              <div className="pair">
                <Value label="Gap" value={layer.gap} max={2000} onChange={gap => patch({ gap })}/>
                <Choice label="Align" value={layer.align} options={['start', 'center', 'end', 'baseline']} onChange={align => patch({ align })}/>
              </div>
              <Split key={layer.id} title="Padding" noun="side" keys={sideKeys} labels={['Top', 'Right', 'Bottom', 'Left']} names={['Pad top', 'Pad right', 'Pad bottom', 'Pad left']}
                linked={[{ label: 'Pad X', keys: ['left', 'right'] }, { label: 'Pad Y', keys: ['top', 'bottom'] }]}
                value={layer.padding} onChange={padding => patch({ padding })}/>
              <Choice label="Justify" value={layer.justify} options={['start', 'center', 'end', 'space-between']} onChange={justify => patch({ justify })}/>
              {layer.layout === 'row' && <div className="pair">
                <Choice label="Wrap" value={layer.wrap ? 'wrap' : 'none'} options={['none', 'wrap']} onChange={wrap => patch({ wrap: wrap === 'wrap' || undefined })}/>
                {layer.wrap && <Value label="Row gap" max={2000} value={layer.rowGap} auto={{ from: layer.gap, label: 'Gap', clear: () => patch({ rowGap: undefined }) }} onChange={rowGap => patch({ rowGap })}/>}
              </div>}
            </>}
          </section>}
          {layer.kind === 'text' && <section>
            <h3>Typography</h3>
            <textarea aria-label="Content" rows={3} maxLength={50000} value={layer.text}
              onChange={e => {
                live.begin()
                const text = e.target.value
                session.modify(item => { if (item.kind === 'text') retext(item, text) }, pending.current)
              }}
              onBlur={() => live.end()}
              onKeyDown={e => {
                if (e.key === 'Escape') { live.cancel(); e.currentTarget.blur() }
              }}/>
            <FontPicker font={layer.font} cancel={() => live.cancel()} choose={(font, keep) => {
              live.begin()
              session.modify(item => {
                if (item.kind !== 'text') return
                item.font = font
                item.weight = fitWeight(font, item.weight)
              }, pending.current)
              if (!keep) live.end()
            }}/>
            <div className="pair">
              <Value label="Size" value={layer.fontSize} min={1} max={1000} onChange={fontSize => patch({ fontSize })}
                title={shortcutHint('Larger', 'Smaller')}/>
              <Value label="Weight" value={layer.weight} min={fontInfo(layer.font).weights[0]} max={fontInfo(layer.font).weights[1]}
                step={50} onChange={weight => patch({ weight })}/>
            </div>
            <WeightName font={layer.font} weight={layer.weight} onChange={weight => patch({ weight })}/>
            <Value label="Line height" value={layer.lineHeight} min={.5} max={5} step={.05} onChange={lineHeight => patch({ lineHeight })}/>
            <Value label="Tracking" value={layer.letterSpacing ?? 0} min={-100} max={100} step={.1} onChange={letterSpacing => patch({ letterSpacing })}/>
            <Choice label="Align" value={layer.align} options={['left', 'center', 'right']} onChange={align => patch({ align })}
              title={shortcutHint('Align left', 'Align center', 'Align right')}/>
            <Color label="Color" color={layer.color} change={color => patch({ color })}/>
            <TextStyle layer={layer} patch={patch}/>
          </section>}
          {layer.kind === 'icon' && <section>
            <h3>Icon</h3>
            <IconPicker icon={layer.icon} choose={icon => { live.begin(); patch({ icon }); live.end() }}/>
            <Color label="Color" color={layer.color} change={color => patch({ color })}/>
            <Value label="Stroke width" value={layer.strokeWidth} min={.25} max={6} step={.25} onChange={strokeWidth => patch({ strokeWidth })}/>
          </section>}
          {layer.kind === 'image' && <section>
            <h3>Image</h3>
            <Choice label="Fit" value={layer.fit} options={['contain', 'cover']} onChange={fit => patch({ fit })}/>
            <Focus value={layer.objectPosition ?? 'center'} onChange={objectPosition => patch({ objectPosition: objectPosition === 'center' ? undefined : objectPosition })}/>
            <Edges layer={layer} patch={patch}/>
            <button className="replace" onClick={replaceImage}>Replace image</button>
          </section>}
          <section>
            <h3>Appearance</h3>
            <Value label="Opacity %" value={layer.opacity * 100} max={100} onChange={n => patch({ opacity: n / 100 })}/>
            {layer.kind === 'frame' && <Choice label="Overflow" value={layer.clip === false ? 'visible' : 'clip'} options={['clip', 'visible']}
              onChange={overflow => patch({ clip: overflow === 'visible' ? false : undefined })}/>}
            {(layer.kind === 'frame' || layer.kind === 'rect') && <>
              <Choice label="Background" value={layer.gradient ? 'gradient' : layer.transparent ? 'none' : 'solid'}
                options={['solid', 'gradient', 'none']} onChange={mode => patch({
                  transparent: mode === 'none',
                  gradient: mode === 'gradient' ? { from: layer.fill, to: '#9faffe', angle: 135 } : undefined,
                })}/>
              {layer.gradient ? <>
                <Color label="From" color={layer.gradient.from} change={from => layer.gradient && patch({ gradient: { ...layer.gradient, from } })}/>
                <Color label="To" color={layer.gradient.to} change={to => layer.gradient && patch({ gradient: { ...layer.gradient, to } })}/>
                <Value label="Angle" min={-360} max={360} value={layer.gradient.angle} onChange={angle => layer.gradient && patch({ gradient: { ...layer.gradient, angle } })}/>
              </> : !layer.transparent && <Color label="Fill" color={layer.fill} change={fill => patch({ fill })}/>}
              <Edges layer={layer} patch={patch}/>
            </>}
            <button className="replace" onClick={() => patch({ shadow: layer.shadow ? undefined :
              { x: 0, y: 4, blur: 12, spread: 0, color: '#151528', opacity: .15 } })}>{layer.shadow ? 'Remove shadow' : 'Add shadow'}</button>
            {layer.shadow && <>
              <div className="pair">
                <Value label="Offset X" min={-2000} max={2000} value={layer.shadow.x} onChange={x => layer.shadow && patch({ shadow: { ...layer.shadow, x } })}/>
                <Value label="Offset Y" min={-2000} max={2000} value={layer.shadow.y} onChange={y => layer.shadow && patch({ shadow: { ...layer.shadow, y } })}/>
              </div>
              <div className="pair">
                <Value label="Blur" max={2000} value={layer.shadow.blur} onChange={blur => layer.shadow && patch({ shadow: { ...layer.shadow, blur } })}/>
                <Value label="Spread" min={-2000} max={2000} value={layer.shadow.spread} onChange={spread => layer.shadow && patch({ shadow: { ...layer.shadow, spread } })}/>
              </div>
              <Color label="Shadow" color={layer.shadow.color} change={color => layer.shadow && patch({ shadow: { ...layer.shadow, color } })}/>
              <Value label="Shadow %" value={layer.shadow.opacity * 100} max={100} onChange={n => layer.shadow && patch({ shadow: { ...layer.shadow, opacity: n / 100 } })}/>
            </>}
          </section>
        </>}
    </fieldset></Live.Provider>
  </aside>
})
