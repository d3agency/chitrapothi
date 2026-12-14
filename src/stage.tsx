import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { bounds, free, limit, origin, planeBox, resize, size, type Box, type Camera, type Point } from './geometry'
import type { SetCamera, ZoomAt } from './camera'
import { flushSync } from 'react-dom'
import { newFrame, newIcon, newRect, newText } from './model'
import { Session } from './session'
import { LayerView, type Content } from './layers'
import { moveSelection, noHint, type Hint, type Pointer } from './move'
import type { Anchor } from './threads'

export type Tool = 'select' | 'frame' | 'rect' | 'text' | 'icon' | 'pan' | 'comment'
type Props = {
  session: Session
  plane: React.RefObject<HTMLDivElement | null>
  camera: Camera
  setCamera: SetCamera
  tool: Tool
  setTool: (tool: Tool) => void
  space: boolean
  zoomAt: ZoomAt
  upload: (file: File, location?: Point) => void
  menu: (id: string, at: Point) => void
  onComment?: (anchor: Anchor) => void
  children?: ReactNode
}

type Drag = {
  move: (pointer: Pointer) => void
  end: (cancel: boolean) => void
  paint?: () => void
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const pointer = (e: Pointer): Pointer => ({ clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey, altKey: e.altKey })

export function Stage({ session, plane, camera, setCamera, tool, setTool, space, zoomAt, upload, menu, onComment, children }: Props) {
  const { zoom } = camera
  const scale = useRef(zoom)
  scale.current = zoom
  const [editing, setEditing] = useState<string>()
  const [hint, setHint] = useState<Hint>(noHint)
  const [draft, setDraft] = useState<Box>()
  const [box, setBox] = useState<Box>()
  const drag = useRef<Drag | null>(null)
  const latest = useRef<Pointer | null>(null)
  const queued = useRef<Pointer | null>(null)
  const frame = useRef(0)
  const area = useRef<HTMLDivElement>(null)
  const ghosts = useRef<HTMLDivElement>(null)
  const { document: design, selection } = session.current
  const show = (next: Hint) => setHint(prev => same(prev, next) ? prev : next)

  useLayoutEffect(() => { drag.current?.paint?.() })

  useLayoutEffect(() => {
    if (editing && session.entries.get(editing)?.layer.kind !== 'text') setEditing(undefined)
  }, [session, editing, design])

  useLayoutEffect(() => {
    const root = plane.current
    if (!root) return
    const measure = () => {
      const boxes = selection.flatMap(id => planeBox(id, root, scale.current) ?? [])
      const next = boxes.length ? bounds(boxes) : undefined
      setBox(prev => same(prev, next) ? prev : next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    for (const el of root.children) observer.observe(el)
    for (const id of selection) {
      const node: Element | null = root.querySelector(`[data-id="${id}"]`)
      if (node && node.parentElement !== root) observer.observe(node)
    }
    return () => observer.disconnect()
  }, [plane, selection, design, editing])

  useEffect(() => {
    const el = area.current
    if (!el) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? el.clientHeight : 1
      const dx = event.deltaX * unit, dy = event.deltaY * unit
      const rect = el.getBoundingClientRect()
      flushSync(() => {
        if (event.ctrlKey || event.metaKey) zoomAt(current => current * Math.exp(-dy / 180), { x: event.clientX - rect.x, y: event.clientY - rect.y })
        else setCamera(current => ({ ...current, x: current.x - dx, y: current.y - dy }))
      })
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [setCamera, zoomAt])

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!drag.current) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        stop(true)
      } else if (event.key === 'Shift' || event.key === 'Alt') {
        const last = latest.current
        if (last) queue({ ...last, shiftKey: event.shiftKey, altKey: event.altKey })
      }
    }
    window.addEventListener('keydown', key, true)
    window.addEventListener('keyup', key, true)
    return () => {
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('keyup', key, true)
    }
  }, [])

  function queue(next: Pointer) {
    latest.current = queued.current = next
    if (!frame.current) frame.current = requestAnimationFrame(flush)
  }

  function flush() {
    cancelAnimationFrame(frame.current)
    frame.current = 0
    const next = queued.current
    queued.current = null
    if (next) flushSync(() => drag.current?.move(next))
  }

  const point = (event: { clientX: number; clientY: number }) => {
    const rect = plane.current?.getBoundingClientRect()
    return { x: Math.round((event.clientX - (rect?.left ?? 0)) / zoom), y: Math.round((event.clientY - (rect?.top ?? 0)) / zoom) }
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    const root = plane.current
    const target = event.target
    if (!root || drag.current || !(target instanceof HTMLElement) || target.isContentEditable || event.button === 2) return
    event.preventDefault()
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    const start = point(event)
    const capture = (action: Drag) => {
      event.currentTarget.setPointerCapture(event.pointerId)
      latest.current = pointer(event)
      drag.current = action
    }
    if (space || tool === 'pan' || event.button === 1) {
      capture({
        move: e => setCamera({ ...camera, x: camera.x + e.clientX - event.clientX, y: camera.y + e.clientY - event.clientY }),
        end: cancel => { if (cancel) setCamera(camera) },
      })
      return
    }
    if (tool === 'comment') {
      const rect = root.getBoundingClientRect()
      const at = { x: (event.clientX - rect.left) / zoom, y: (event.clientY - rect.top) / zoom }
      const layer = target.closest<HTMLElement>('.plane [data-id]')?.dataset.id
      const box = layer && session.entries.has(layer) ? planeBox(layer, root, zoom) : undefined
      const fraction = (value: number) => Math.min(1, Math.max(0, Math.round(value * 10000) / 10000))
      let moved = false
      capture({
        move(e) {
          const dx = e.clientX - event.clientX
          const dy = e.clientY - event.clientY
          moved ||= Math.hypot(dx, dy) >= 4
          if (moved) setCamera({ ...camera, x: camera.x + dx, y: camera.y + dy })
        },
        end(cancel) {
          if (cancel && moved) setCamera(camera)
          if (cancel || moved) return
          onComment?.({
            layer: box && layer ? layer : null,
            fx: box?.w ? fraction((at.x - box.x) / box.w) : 0, fy: box?.h ? fraction((at.y - box.y) / box.h) : 0,
            x: Math.round(at.x * 100) / 100, y: Math.round(at.y * 100) / 100,
          })
        },
      })
      return
    }
    const id = target.closest<HTMLElement>('[data-id]')?.dataset.id ?? target.dataset.frame
    const hit = id ? session.entries.get(id) : undefined
    const handle = target.dataset.handle
    if (tool !== 'select' && !session.readOnly) {
      const parent = hit?.layer.kind === 'frame' ? hit.layer : hit?.parent
      if (parent && session.entries.get(parent.id)?.locked) return
      const local = origin(parent, root, zoom)
      const layer = tool === 'frame' ? newFrame() : tool === 'rect' ? newRect() : tool === 'icon' ? newIcon() : newText()
      let rect = { ...start, w: 0, h: 0 }
      capture({
        move(e) {
          const pos = point(e)
          rect = { x: Math.min(start.x, pos.x), y: Math.min(start.y, pos.y),
            w: Math.abs(pos.x - start.x), h: Math.abs(pos.y - start.y) }
          setDraft(rect)
        },
        end(cancel) {
          setDraft(undefined)
          if (cancel) return
          layer.x = Math.round(rect.x - local.x)
          layer.y = Math.round(rect.y - local.y)
          if (rect.w > 3) {
            layer.w = size(rect.w)
            layer.width = 'fixed'
          }
          if (rect.h > 3 && layer.kind !== 'text') layer.h = size(rect.h)
          session.add(layer, parent?.id)
          setTool('select')
          if (layer.kind === 'text') setEditing(layer.id)
        },
      })
      return
    }
    if (!handle) {
      if (event.shiftKey || !id || !selection.includes(id)) session.select(id, event.shiftKey)
      if (event.shiftKey || !hit) return
    }
    if (!session.editable) return
    const primary = session.selected[0]
    const ghostLayer = ghosts.current
    if (!primary || !ghostLayer) return
    if (!handle) {
      const action = moveSelection({ session, root, ghosts: ghostLayer, zoom, start: pointer(event), show })
      if (action) capture(action)
      return
    }
    const before = session.current
    const items = session.selected.flatMap(entry => {
      const rect = planeBox(entry.layer.id, root, zoom)
      return rect ? [{ id: entry.layer.id, rect }] : []
    })
    const from = bounds(items.map(i => i.rect))
    const ratio = from.h ? from.w / from.h : 1
    const movable = free(primary)
    let moved = false
    capture({
      move(e) {
        const pos = point(e)
        const dx = pos.x - start.x
        const dy = pos.y - start.y
        if (!moved && Math.hypot(dx, dy) * zoom < 3) return
        moved = true
        let w = handle.includes('e') ? from.w + dx : handle.includes('w') ? from.w - dx : from.w
        let h = handle.includes('s') ? from.h + dy : handle.includes('n') ? from.h - dy : from.h
        if (e.shiftKey) {
          const wide = handle.length === 2 ? Math.abs(w / from.w) > Math.abs(h / from.h) : /[ew]/.test(handle)
          if (wide) h = w / ratio
          else w = h * ratio
        }
        const only = items.length === 1 ? primary.layer : undefined
        const to = { x: 0, y: 0, w: size(only ? limit(only, 'w', w) : w), h: size(only ? limit(only, 'h', h) : h) }
        to.x = from.x + (handle.includes('w') ? from.w - to.w : 0)
        to.y = from.y + (handle.includes('n') ? from.h - to.h : 0)
        session.change(entries => {
          for (const item of items) {
            const layer = entries.get(item.id)?.layer
            if (layer) resize(layer, item.rect, from, to, movable)
          }
        }, before)
      },
      end(cancel) {
        if (cancel) session.preview(before)
        else if (moved) session.commit(before)
      },
    })
  }

  function stop(cancel: boolean) {
    if (cancel) {
      cancelAnimationFrame(frame.current)
      frame.current = 0
      queued.current = null
    } else flush()
    const action = drag.current
    drag.current = null
    latest.current = null
    action?.end(cancel)
  }

  const finishing = useRef(finish)
  finishing.current = finish
  const onFinish = useCallback((value: Content) => finishing.current(value), [])

  function finish({ text, runs }: Content) {
    const active = editing ? session.entries.get(editing)?.layer : undefined
    if (editing && active?.kind === 'text' && (text !== active.text || JSON.stringify(runs) !== JSON.stringify(active.runs))) session.change(entries => {
      const layer = entries.get(editing)?.layer
      if (layer?.kind !== 'text') return
      layer.text = text
      if (runs) layer.runs = runs
      else delete layer.runs
    })
    setEditing(undefined)
  }

  const shown = hint.box ?? box
  const marker = (rect: Box) => ({
    left: camera.x + rect.x * zoom, top: camera.y + rect.y * zoom,
    width: rect.w * zoom, height: rect.h * zoom,
  })
  const shift = { transform: `translate(${camera.x}px,${camera.y}px)` }
  const editPath = useMemo(() => {
    const path: string[] = []
    for (let entry = editing ? session.entries.get(editing) : undefined; entry; entry = entry.parent && session.entries.get(entry.parent.id)) path.unshift(entry.layer.id)
    return path.length ? path : undefined
  }, [session, editing, design])
  return <div ref={area} className="stage" data-tool={space ? 'pan' : tool} aria-label="Canvas"
    style={{ backgroundPosition: `${camera.x}px ${camera.y}px` }}
    onPointerDown={start} onPointerMove={e => { if (drag.current) queue(pointer(e)) }}
    onPointerUp={() => stop(false)} onPointerCancel={() => stop(true)} onLostPointerCapture={() => stop(true)}
    onContextMenu={event => {
      const target = event.target
      if (!(target instanceof HTMLElement) || target.isContentEditable || drag.current) return
      const id = target.dataset.handle ? selection[0] : target.closest<HTMLElement>('[data-id]')?.dataset.id ?? target.dataset.frame
      if (!id || !session.entries.has(id)) return
      event.preventDefault()
      menu(id, { x: event.clientX, y: event.clientY })
    }}
    onDragOver={e => e.preventDefault()} onDrop={event => {
      event.preventDefault()
      const file = event.dataTransfer.files[0]
      if (file) upload(file, point(event))
    }}
    onDoubleClick={e => {
      const target = document.elementFromPoint(e.clientX, e.clientY)
      if (!(target instanceof HTMLElement) || !session.editable || tool !== 'select') return
      const id = target.closest<HTMLElement>('[data-id]')?.dataset.id
      const layer = id && session.entries.get(id)?.layer
      if (layer && layer.kind === 'text') setEditing(layer.id)
      if (layer && layer.kind === 'frame') session.select(layer.children.find(child => !child.hidden)?.id ?? layer.id)
    }}>
    <div className="plane" ref={plane} style={{ transform: `translate(${camera.x}px,${camera.y}px) scale(${zoom})` }}>
      {design.layers.map(layer => <LayerView key={layer.id} layer={layer} editing={editPath?.[0] === layer.id ? editPath : undefined} finish={onFinish}/>)}
    </div>
    <div className="ghosts" ref={ghosts} style={{ transform: `translate(${camera.x}px,${camera.y}px) scale(${zoom})` }}/>
    {!design.layers.length && <div className="empty">Draw a frame with <kbd>F</kbd> to get started</div>}
    <div className="overlay" style={shift}>
      {design.layers.map(layer => layer.kind === 'frame' && !layer.hidden &&
        <span className="frame-label" key={layer.id} data-frame={layer.id}
          style={{ translate: `${layer.x * zoom}px ${layer.y * zoom - 23}px` }}>{layer.name}</span>)}
    </div>
    {hint.target && <div className="drop-target" style={marker(hint.target)}/>}
    {hint.slots.map((slot, i) => <div key={i} className="slot" style={marker(slot)}/>)}
    {hint.guides.map(g => <div key={g.axis} className={`guide ${g.axis}`}
      style={g.axis === 'x' ? { left: camera.x + g.at * zoom } : { top: camera.y + g.at * zoom }}/>)}
    {draft && <div className="selection draft" style={marker(draft)}/>}
    {shown && !editing && <div className="overlay" style={shift}>
      <div className="selection" style={{ left: shown.x * zoom, top: shown.y * zoom, width: shown.w * zoom, height: shown.h * zoom }}>
        {session.editable && tool === 'select' && ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map(dir =>
          <span key={dir} data-handle={dir} className={`handle ${dir}`} style={{ cursor: `${dir}-resize` }}/>)}
        <span className="dimensions">{Math.round(shown.w)} × {Math.round(shown.h)}</span>
      </div>
    </div>}
    {children}
  </div>
}
