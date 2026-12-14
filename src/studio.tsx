import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { ArrowLeft, ChevronDown, Download, Frame, Hand, ImagePlus, Link2, Maximize, MessageCircle, Minus, MousePointer2, Play, Plug, Plus, Redo2, Shapes, Square, Type, Undo2, X } from 'lucide-react'
import { Stage, type Tool } from './stage'
import { Tree, Inspector } from './panels'
import { LayerView } from './layers'
import { Session } from './session'
import { textShortcut } from './text-shortcuts'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { free, measured, origin, pixels, type Point } from './geometry'
import { useCamera } from './camera'
import { shareDialog } from './share'
import { CommentOverlay, CommentsPanel, useComments } from './comments'
import { ownerChannel } from './threads'
import { copyMarkup } from './markup'
import { layerName, newImage, shift, type Layer } from './model'
import { request, type EditorOptions } from './workspace'
import './studio.css'

const tools: { id: Tool; key: string; name: string; icon: typeof Frame }[] = [
  { id: 'select', key: 'V', name: 'Select', icon: MousePointer2 },
  { id: 'pan', key: 'H', name: 'Pan', icon: Hand },
  { id: 'frame', key: 'F', name: 'Frame', icon: Frame },
  { id: 'rect', key: 'R', name: 'Rectangle', icon: Square },
  { id: 'text', key: 'T', name: 'Text', icon: Type },
  { id: 'icon', key: 'I', name: 'Icon', icon: Shapes },
  { id: 'comment', key: 'C', name: 'Comment', icon: MessageCircle },
]

function Status({ node }: { node: HTMLElement }) {
  const host = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { host.current?.replaceChildren(node) }, [node])
  return <div ref={host}/>
}

export function Studio(options: EditorOptions) {
  const [session] = useState(() => new Session(options))
  const [name, setName] = useState(options.name)
  const [, redraw] = useReducer(n => n + 1, 0)
  session.update = redraw
  const plane = useRef<HTMLDivElement>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  const replacing = useRef<string | undefined>(undefined)
  const [tool, setTool] = useState<Tool>('select')
  const channel = useMemo(() => ownerChannel(options.fileId), [options.fileId])
  const comments = useComments(channel)
  const commenting = tool === 'comment'
  const [space, setSpace] = useState(false)
  const { camera, setCamera, zoomAt, fit: fitTo } = useCamera(plane)
  const [preview, setPreview] = useState<Layer>()
  const [menu, setMenu] = useState<false | 'header' | Point>(false)
  const [transparent, setTransparent] = useState(false)
  const [everything, setEverything] = useState(false)
  const [embedImages, setEmbedImages] = useState(false)
  const [cssClasses, setCssClasses] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const { readOnly } = session
  const { zoom } = camera
  const selected = session.selected[0]
  const active = selected?.layer.kind === 'frame' ? selected.layer : selected?.parent
  const frame = selected?.hidden ? undefined : active
  const chosen = session.selected.filter(entry => !entry.hidden).map(entry => entry.layer)
  const artboards = session.current.document.layers.filter(layer => !layer.hidden)
  const targets = everything || !chosen.length ? artboards : chosen
  const label = chosen.length > 1 ? `${chosen.length} layers` : chosen[0] && layerName(chosen[0])
  const exportRoot = useRef<HTMLDivElement>(null)

  function fit(onlySelection = false) {
    const ids = onlySelection ? session.current.selection : session.current.document.layers.map(item => item.id)
    fitTo(ids, onlySelection ? 2 : 1)
  }

  useLayoutEffect(() => { fit() }, [])
  const fitView = useRef(fit)
  fitView.current = fit
  useEffect(() => {
    options.attach({
      selection: () => session.current.selection,
      receive(steps, selection, name) {
        const empty = !session.current.document.layers.length
        session.receive(steps, selection)
        if (name) setName(name)
        if (steps.length) setMessage('Design updated')
        if (empty || selection?.length) requestAnimationFrame(() => fitView.current(!!selection?.length))
      },
    })
  }, [session, options.attach])
  useEffect(() => {
    if (commenting) session.select()
    else comments.close()
  }, [commenting])
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 4500)
    return () => clearTimeout(timer)
  }, [message])

  useEffect(() => {
    function keys(event: KeyboardEvent) {
      const target = event.target
      const field = target instanceof HTMLElement && target.matches('input,textarea,select')
      const shortcut = textShortcut(event)
      if (shortcut && !field && !document.querySelector('dialog[open]')) {
        const texts = session.selected.flatMap(entry => entry.layer.kind === 'text' ? [entry.layer] : [])
        if (!texts.length || !session.editable) return
        event.preventDefault()
        const apply = shortcut.apply(texts)
        session.modify(layer => { if (layer.kind === 'text') apply(layer) })
        return
      }
      if (document.querySelector('dialog[open]') || field || target instanceof HTMLElement && target.isContentEditable) return
      const key = event.key.toLowerCase()
      const cmd = event.metaKey || event.ctrlKey
      if (preview || menu) {
        if (key === 'escape') { setMenu(false); setPreview(undefined) }
        return
      }
      if (key === 'escape' && commenting && (comments.open || comments.draft)) comments.close()
      else if (key === 'escape') {
        setTool('select')
        session.select(session.selected[0]?.parent?.id)
      } else if (cmd && event.altKey && event.code === 'KeyC') copyHtml(chosen)
      else if (cmd && key === 'z') session.undo(event.shiftKey)
      else if (cmd && key === 'd') session.copy()
      else if (key === 'delete' || key === 'backspace') session.remove()
      else if (key === ' ') setSpace(true)
      else if (event.shiftKey && (key === '1' || key === '!' || key === '2' || key === '@')) fit(event.code === 'Digit2')
      else if (key === '=' || key === '+') zoomAt(zoom * 1.25)
      else if (key === '-') zoomAt(zoom / 1.25)
      else if (key.startsWith('arrow') && selected && session.editable) {
        const step = event.shiftKey ? 10 : 1
        const delta = (key === 'arrowup' || key === 'arrowleft') ? -1 : 1
        if (free(selected)) session.modify(layer => {
          if (key === 'arrowup' || key === 'arrowdown') shift(layer, 0, delta * step)
          else shift(layer, delta * step, 0)
        })
        else session.reorder(selected.layer.id, delta)
      } else {
        const match = tools.find(t => t.key.toLowerCase() === key)
        if (!match || cmd || (readOnly && match.id !== 'comment')) return
        setTool(match.id)
      }
      event.preventDefault()
    }
    const release = () => setSpace(false)
    const keyup = (event: KeyboardEvent) => { if (event.key === ' ') release() }
    window.addEventListener('keydown', keys)
    window.addEventListener('keyup', keyup)
    window.addEventListener('blur', release)
    return () => {
      window.removeEventListener('keydown', keys)
      window.removeEventListener('keyup', keyup)
      window.removeEventListener('blur', release)
    }
  })

  async function upload(file: File, location?: Point) {
    const el = plane.current
    if (!el?.parentElement || readOnly || busy) return
    const replace = location ? undefined : replacing.current
    replacing.current = undefined
    const parent = selected?.locked ? undefined : frame
    const local = origin(parent, el, zoom)
    const point = location ?? (parent ? local : {
      x: (el.parentElement.clientWidth / 2 - camera.x) / zoom - 140,
      y: (el.parentElement.clientHeight / 2 - camera.y) / zoom - 90,
    })
    setBusy(true)
    try {
      const asset = await options.upload(file)
      if (!el.isConnected) return
      if (replace) session.change(entries => {
        const item = entries.get(replace)
        if (item && !item.locked && item.layer.kind === 'image') item.layer.asset = asset
      })
      else {
        const image = newImage(asset)
        image.x = Math.round(point.x - local.x)
        image.y = Math.round(point.y - local.y)
        image.name = file.name.slice(0, 150) || 'Image'
        session.add(image, parent?.id)
      }
      setTool('select')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Image upload failed.')
    } finally { setBusy(false) }
  }

  function output(layer: Layer | undefined): Layer | undefined {
    const node = layer && plane.current?.querySelector(`[data-id="${layer.id}"]`)
    if (!layer || !(node instanceof HTMLElement)) return
    return measured(layer, node, zoom)
  }

  function copyHtml(layers: Layer[]) {
    const sized = layers.flatMap(layer => output(layer) ?? [])
    const [first] = sized
    if (!first) return
    const host = document.createElement('div')
    const root = createRoot(host)
    flushSync(() => root.render(sized.map(layer => <LayerView key={layer.id} layer={layer} root/>)))
    const nodes = Array.from(host.children).filter(node => node instanceof HTMLElement)
    const text = copyMarkup(nodes, {
      embedImages, name: cssClasses ? id => { const entry = session.entries.get(id); return entry ? layerName(entry.layer) : 'layer' } : undefined,
    }).finally(() => root.unmount())
    const what = sized.length > 1 ? `${sized.length} layers` : layerName(first)
    navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(html => new Blob([html], { type: 'text/plain' })) })])
      .then(() => setMessage(`Copied HTML for ${what}`), (error: unknown) => setMessage(error instanceof Error ? error.message : 'Copy failed.'))
    setMenu(false)
  }

  function openMenu(id: string, at: Point) {
    if (preview || busy) return
    if (!session.current.selection.includes(id)) session.select(id)
    if (session.entries.get(id)?.hidden) return
    setEverything(false)
    setMenu(at)
  }

  async function download(format: 'zip' | 'png' | 'png2x') {
    const nodes = Array.from(exportRoot.current?.children ?? [])
    const items = exported.flatMap((layer, i) => {
      const node = nodes[i]
      return node instanceof HTMLElement
        ? [{ node, name: layerName(layer), transparent: transparent && layer.kind === 'frame' }]
        : []
    })
    const [first] = items
    if (!first || items.length !== exported.length) return
    setBusy(true)
    try {
      const response = await fetch('/api/session', { cache: 'no-store' })
      const user: unknown = await response.json()
      if (!response.ok || !user || typeof user !== 'object' || !('authenticated' in user) || user.authenticated !== true) {
        throw new Error('Sign in again to export this file.')
      }
      const { exportFrame, exportLayers } = await import('./export')
      if (items.length === 1) await exportFrame(first.node, first.name, format, first)
      else await exportLayers(items, `${name} ${items.length} layers ${format === 'zip' ? 'HTML' : format === 'png2x' ? 'PNG 2x' : 'PNG'}`, format)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Export failed.')
    } finally {
      setMenu(false)
      setBusy(false)
    }
  }

  const latest = useRef({ zoom, openMenu, upload })
  latest.current = { zoom, openMenu, upload }
  const [treeView] = useState(() => ({
    zoom: () => latest.current.zoom,
    menu: (id: string, at: Point) => latest.current.openMenu(id, at),
  }))
  const [replaceImage] = useState(() => () => {
    replacing.current = session.selected[0]?.layer.id
    imageInput.current?.click()
  })
  const [imagePicker] = useState(() => <input type="file" hidden ref={imageInput} accept="image/png,image/jpeg,image/webp" onChange={e => {
    const file = e.target.files?.[0]
    if (file) void latest.current.upload(file)
    e.target.value = ''
  }}/>)
  const exported = menu ? targets.flatMap(layer => output(layer) ?? []) : []
  const [single] = exported.length === 1 ? exported : []
  const batch = `ZIP of ${exported.length}`
  return <div className="studio">
    <header>
      <div className="studio-file">
        <button title="All files" onClick={options.back}><ArrowLeft/></button>
        <strong>{name}</strong>
        <Status node={options.status}/>
      </div>
      <div className="toolbar">
        {tools.map(({ id, key, name, icon: Icon }) =>
          <button key={id} title={`${name} (${key})`} aria-label={name} aria-pressed={tool === id}
            disabled={readOnly && !['select', 'pan', 'comment'].includes(id)}
            onClick={() => setTool(id)}><Icon/>
            {id === 'comment' && comments.openCount > 0 && <span className="tool-count" aria-label={`${comments.openCount} open`}>{comments.openCount}</span>}
          </button>)}
        <button title="Image" aria-label="Image" disabled={readOnly || busy}
          onClick={() => { replacing.current = undefined; imageInput.current?.click() }}><ImagePlus/></button>
        {imagePicker}
      </div>
      <div className="end">
        <button title="MCP connections" onClick={options.agents}><Plug/>MCP</button>
        <button title="Share with a client" onClick={() => shareDialog(request, options.fileId, name)}><Link2/>Share</button>
        <button title="Undo" disabled={!session.past.length} onClick={() => session.undo()}><Undo2/></button>
        <button title="Redo" disabled={!session.future.length} onClick={() => session.undo(true)}><Redo2/></button>
        <button title="Preview" disabled={!frame} onClick={() => setPreview(output(frame))}><Play/></button>
        <button className="primary" disabled={!targets.length || busy} onClick={() => {
          setEverything(false)
          setMenu(menu ? false : 'header')
        }}>
          <Download/><span>{busy ? 'Working…' : label ? `Export ${label}` : 'Export'}</span><ChevronDown/></button>
      </div>
    </header>
    <main>
      <Tree session={session} current={session.current} plane={plane} {...treeView}/>
      <div className="viewport">
        <Stage session={session} plane={plane} camera={camera} setCamera={setCamera} tool={tool} setTool={setTool}
          space={space} zoomAt={zoomAt} upload={upload} menu={openMenu} onComment={comments.start}>
          {commenting && <CommentOverlay comments={comments} plane={plane} camera={camera} setCamera={setCamera}
            design={session.current.document}/>}
        </Stage>
        <div className="zoom-bar">
          <button title="Zoom out" onClick={() => zoomAt(zoom / 1.25)}><Minus/></button>
          <button title="Actual size" onClick={() => zoomAt(1)}>{Math.round(zoom * 100)}%</button>
          <button title="Zoom in" onClick={() => zoomAt(zoom * 1.25)}><Plus/></button>
          <button title="Fit all (Shift+1)" onClick={() => fit()}><Maximize/></button>
          <button title="Fit selection (Shift+2)" disabled={!selected} onClick={() => fit(true)}>Selection</button>
        </div>
      </div>
      {commenting ? <CommentsPanel comments={comments}/>
        : <Inspector session={session} current={session.current} plane={plane} zoom={treeView.zoom} replaceImage={replaceImage}/>}
    </main>
    {exported.length > 0 && <>
      <div className="dismiss" onClick={() => setMenu(false)} onContextMenu={e => { e.preventDefault(); setMenu(false) }}/>
      <div ref={exportRoot} className="export-source">
        {exported.map(layer => <LayerView key={layer.id} layer={layer} root/>)}
      </div>
      <div className="download-menu" style={typeof menu === 'object' ? {
        position: 'fixed', right: 'auto', left: Math.min(menu.x, innerWidth - 240), top: Math.max(8, Math.min(menu.y, innerHeight - 380)),
      } : undefined}>
        <strong>{single ? layerName(single) : targets === artboards ? `All artboards (${exported.length})` : `${exported.length} layers`}</strong>
        <button disabled={busy} onClick={() => download('zip')}>HTML + CSS <span>{single ? 'ZIP' : batch}</span></button>
        <button disabled={busy} onClick={() => download('png')}>PNG 1× <span>{single ? `${pixels(single.w)} × ${pixels(single.h)}` : batch}</span></button>
        <button disabled={busy} onClick={() => download('png2x')}>PNG 2× <span>{single ? `${pixels(single.w) * 2} × ${pixels(single.h) * 2}` : batch}</span></button>
        {exported.some(layer => layer.kind === 'frame' && !layer.transparent) && <label className="menu-check">
          <input type="checkbox" checked={transparent} onChange={e => setTransparent(e.target.checked)}/>
          Transparent PNG background
        </label>}
        <button disabled={busy} onClick={() => copyHtml(targets)}>Copy as HTML <span>⌥⌘C</span></button>
        <label className="menu-check">
          <input type="checkbox" checked={cssClasses} onChange={e => setCssClasses(e.target.checked)}/>
          Copy with CSS classes
        </label>
        <label className="menu-check">
          <input type="checkbox" checked={embedImages} onChange={e => setEmbedImages(e.target.checked)}/>
          Copy images as data URLs
        </label>
        {chosen.length > 0 && artboards.length > 1 && <label className="menu-check">
          <input type="checkbox" checked={everything} onChange={e => setEverything(e.target.checked)}/>
          All artboards in this file
        </label>}
      </div>
    </>}
    {preview && <div className="preview-overlay" role="dialog" aria-label="Preview">
      <button title="Close preview" onClick={() => setPreview(undefined)}><X/></button>
      <div><LayerView layer={preview} root/></div>
    </div>}
    {message && <div className="toast" role="alert">{message}</div>}
  </div>
}
