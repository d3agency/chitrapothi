import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { bounds, free, origin, planeBox, resize, size, snap, type Box, type Camera, type Guide, type Point } from './geometry'
import { newFrame, newRect, newText } from './model'
import { Session } from './session'
import { LayerView } from './layers'

export type Tool = 'select' | 'frame' | 'rect' | 'text' | 'pan'
type Props = {
  session: Session
  plane: React.RefObject<HTMLDivElement | null>
  camera: Camera
  setCamera: (camera: Camera) => void
  tool: Tool
  setTool: (tool: Tool) => void
  space: boolean
  zoomAt: (zoom: number, point: Point) => void
  upload: (file: File, location?: Point) => void
}

type Drag = {
  move: (event: PointerEvent) => void
  end: (cancel: boolean) => void
}

export function Stage({ session, plane, camera, setCamera, tool, setTool, space, zoomAt, upload }: Props) {
  const { zoom } = camera
  const [editing, setEditing] = useState<string>()
  const [guides, setGuides] = useState<Guide[]>([])
  const [draft, setDraft] = useState<Box>()
  const [box, setBox] = useState<Box>()
  const drag = useRef<Drag | null>(null)
  const area = useRef<HTMLDivElement>(null)
  const { document: design, selection } = session.current

  useLayoutEffect(() => {
    const root = plane.current
    if (!root) return
    const measure = () => {
      const boxes = selection.flatMap(id => planeBox(id, root, zoom) ?? [])
      setBox(boxes.length ? bounds(boxes) : undefined)
    }
    measure()
    const observer = new ResizeObserver(measure)
    root.querySelectorAll('[data-id]').forEach(el => {
      if (selection.includes(el.getAttribute('data-id') ?? '') || el.parentElement === root) observer.observe(el)
    })
    return () => observer.disconnect()
  }, [plane, selection, design, zoom, editing])

  useEffect(() => {
    const el = area.current
    if (!el) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      if (event.ctrlKey || event.metaKey) {
        const rect = el.getBoundingClientRect()
        zoomAt(zoom * Math.exp(-event.deltaY / 180), { x: event.clientX - rect.x, y: event.clientY - rect.y })
      } else {
        setCamera({ ...camera, x: camera.x - event.deltaX, y: camera.y - event.deltaY })
      }
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [camera, zoom, setCamera, zoomAt])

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
      drag.current = action
    }
    if (space || tool === 'pan' || event.button === 1) {
      capture({
        move: e => setCamera({ ...camera, x: camera.x + e.clientX - event.clientX, y: camera.y + e.clientY - event.clientY }),
        end: cancel => { if (cancel) setCamera(camera) },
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
      const layer = tool === 'frame' ? newFrame() : tool === 'rect' ? newRect() : newText()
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
    const before = session.current
    const primary = session.selected[0]
    if (!primary) return
    const items = session.selected.flatMap(entry => {
      const rect = planeBox(entry.layer.id, root, zoom)
      return rect ? [{ id: entry.layer.id, rect }] : []
    })
    const from = bounds(items.map(i => i.rect))
    const siblings = primary.siblings.flatMap(layer => {
      const rect = planeBox(layer.id, root, zoom)
      return rect && !before.selection.includes(layer.id) ? [{ layer, rect }] : []
    })
    const movable = free(primary)
    let moved = false
    capture({
      move(e) {
        const pos = point(e)
        const dx = pos.x - start.x
        const dy = pos.y - start.y
        if (!moved && Math.hypot(dx, dy) * zoom < 3) return
        moved = true
        if (!handle && !movable && primary.parent) {
          const axis = primary.parent.layout === 'row' ? 'x' : 'y'
          const side = axis === 'x' ? 'w' : 'h'
          const next = siblings.find(item => pos[axis] < item.rect[axis] + item.rect[side] / 2)
          session.change(entries => {
            const group = entries.get(primary.layer.id)?.siblings
            if (!group) return
            const chosen = group.filter(layer => before.selection.includes(layer.id))
            const other = group.filter(layer => !before.selection.includes(layer.id))
            const index = next ? other.findIndex(layer => layer.id === next.layer.id) : other.length
            other.splice(index, 0, ...chosen)
            group.splice(0, group.length, ...other)
          }, before)
          return
        }
        const to = { ...from, x: from.x + dx, y: from.y + dy }
        if (handle) {
          to.w = handle.includes('e') ? size(from.w + dx) : handle.includes('w') ? size(from.w - dx) : from.w
          to.h = handle.includes('s') ? size(from.h + dy) : handle.includes('n') ? size(from.h - dy) : from.h
          to.x = from.x + (handle.includes('w') ? from.w - to.w : 0)
          to.y = from.y + (handle.includes('n') ? from.h - to.h : 0)
        } else if (!e.altKey) {
          const match = snap(to, siblings.map(s => s.rect), zoom)
          setGuides(match.guides)
          to.x += match.offset.x
          to.y += match.offset.y
        }
        session.change(entries => {
          for (const item of items) {
            const layer = entries.get(item.id)?.layer
            if (layer) resize(layer, item.rect, from, to, movable)
          }
        }, before)
      },
      end(cancel) {
        setGuides([])
        if (cancel) session.preview(before)
        else if (moved) session.commit(before)
      },
    })
  }

  function stop(cancel: boolean) {
    drag.current?.end(cancel)
    drag.current = null
  }

  function finish(text: string) {
    const active = editing ? session.entries.get(editing)?.layer : undefined
    if (editing && active?.kind === 'text' && text !== active.text) session.change(entries => {
      const layer = entries.get(editing)?.layer
      if (layer?.kind === 'text') layer.text = text
    })
    setEditing(undefined)
  }

  const marker = (rect: Box) => ({
    left: camera.x + rect.x * zoom, top: camera.y + rect.y * zoom,
    width: rect.w * zoom, height: rect.h * zoom,
  })
  return <div ref={area} className="stage" data-tool={space ? 'pan' : tool} aria-label="Canvas"
    style={{ backgroundPosition: `${camera.x}px ${camera.y}px` }}
    onPointerDown={start} onPointerMove={e => drag.current?.move(e)}
    onPointerUp={() => stop(false)} onPointerCancel={() => stop(true)} onLostPointerCapture={() => stop(true)}
    onDragOver={e => e.preventDefault()} onDrop={event => {
      event.preventDefault()
      const file = event.dataTransfer.files[0]
      if (file) upload(file, point(event))
    }}
    onDoubleClick={e => {
      const target = document.elementFromPoint(e.clientX, e.clientY)
      if (!(target instanceof HTMLElement) || !session.editable || tool !== 'select') return
      const id = target.dataset.id
      const layer = id && session.entries.get(id)?.layer
      if (layer && layer.kind === 'text') setEditing(layer.id)
      if (layer && layer.kind === 'frame') session.select(layer.children.find(child => !child.hidden)?.id ?? layer.id)
    }}>
    <div className="plane" ref={plane} style={{ transform: `translate(${camera.x}px,${camera.y}px) scale(${zoom})` }}>
      {design.layers.map(layer => <LayerView key={layer.id} layer={layer} editing={editing} finish={finish}/>)}
    </div>
    {!design.layers.length && <div className="empty">Draw a frame with <kbd>F</kbd> to get started</div>}
    {design.layers.map(layer => layer.kind === 'frame' && !layer.hidden &&
      <span className="frame-label" key={layer.id} data-frame={layer.id}
        style={{ left: camera.x + layer.x * zoom, top: camera.y + layer.y * zoom - 23 }}>{layer.name}</span>)}
    {guides.map(g => <div key={g.axis} className={`guide ${g.axis}`}
      style={g.axis === 'x' ? { left: camera.x + g.at * zoom } : { top: camera.y + g.at * zoom }}/>)}
    {draft && <div className="selection draft" style={marker(draft)}/>}
    {box && !editing && <div className="selection" style={marker(box)}>
      {session.editable && tool === 'select' && ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map(dir =>
        <span key={dir} data-handle={dir} className={`handle ${dir}`} style={{ cursor: `${dir}-resize` }}/>)}
      <span className="dimensions">{Math.round(box.w)} × {Math.round(box.h)}</span>
    </div>}
  </div>
}
