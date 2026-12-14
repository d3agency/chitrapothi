import { createContext, memo, useContext, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { fontInfo, fontStack } from './fonts'
import { iconComponent } from './icons'
import { inFlow, withAlpha, type Corners, type Frame, type Layer, type Sides } from './model'
import { look, replace, runsOf, setRuns, type Run, type RunStyle, type Text } from './rich-text'
import { getRange, paintRuns, readRuns, setRange } from './text-editor'
import { markRange, textShortcut } from './text-shortcuts'
import cover from './cover.svg?raw'

const artwork = `data:image/svg+xml,${encodeURIComponent(cover)}`
export const AssetBase = createContext('/api/assets/')

const imageBorder = '#c9cad3'
const px = (value: number | undefined) => value === undefined ? undefined : `${value}px`
const edges = (value: number | Sides) => typeof value === 'number' ? `${value}px` : `${value.top}px ${value.right}px ${value.bottom}px ${value.left}px`
const rounding = (value: number | Corners) => typeof value === 'number' ? value : `${value.tl}px ${value.tr}px ${value.br}px ${value.bl}px`

function decoration(layer: Text, line: Text['decoration']): CSSProperties {
  return {
    textDecorationLine: line, textDecorationStyle: layer.decorationStyle, textDecorationColor: layer.decorationColor,
    textUnderlineOffset: px(layer.underlineOffset), textDecorationThickness: px(layer.decorationThickness),
  }
}

export function runStyle(layer: Text, run: RunStyle): CSSProperties {
  const current = look(layer, run)
  return {
    color: run.color ?? (run.href ? layer.color : undefined), fontFamily: run.font && fontStack(run.font), fontWeight: run.weight,
    fontStyle: run.italic === undefined && !run.font ? undefined : current.italic && fontInfo(current.font).italic ? 'italic' : 'normal',
    ...decoration(layer, current.decoration ?? 'none'),
  }
}

function style(layer: Layer, parent: Frame | undefined, root: boolean): CSSProperties {
  const flexParent = !root && parent !== undefined && inFlow(layer, parent)
  const relative = root || flexParent
  const autoWidth = layer.kind === 'text' || (layer.kind === 'frame' && layer.layout !== 'free')
  const width = layer.width === 'fit' && autoWidth ? 'max-content' :
    layer.width === 'fill' && flexParent ? (parent.layout === 'row' ? 0 : '100%') : layer.w
  const height = layer.height === 'fit' && autoWidth ? 'auto' :
    layer.height === 'fill' && flexParent ? (parent.layout === 'column' ? 0 : '100%') : layer.h
  const grow = flexParent && (parent.layout === 'row' ? layer.width : layer.height) === 'fill'
  const shadow = layer.shadow
  const base: CSSProperties = {
    boxSizing: 'border-box', position: relative ? 'relative' : 'absolute',
    left: relative || layer.right !== undefined ? undefined : layer.x, right: relative ? undefined : layer.right,
    top: relative || layer.bottom !== undefined ? undefined : layer.y, bottom: relative ? undefined : layer.bottom,
    width, height, opacity: layer.opacity, flex: grow ? '1 1 0px' : '0 0 auto',
    minWidth: layer.minW ?? 0, minHeight: layer.minH ?? 0, maxWidth: layer.maxW, maxHeight: layer.maxH,
    boxShadow: shadow ? `${shadow.x}px ${shadow.y}px ${shadow.blur}px ${shadow.spread}px ${withAlpha(shadow.color, shadow.opacity)}` : undefined,
  }
  if (layer.kind === 'image') return {
    ...base, display: 'block', objectFit: layer.fit, objectPosition: layer.objectPosition?.replace('-', ' '),
    borderRadius: layer.radius && rounding(layer.radius),
    ...layer.stroke && (typeof layer.stroke === 'number' ? { border: `${layer.stroke}px ${layer.borderStyle ?? 'solid'} ${layer.border ?? imageBorder}` }
      : { borderWidth: edges(layer.stroke), borderStyle: layer.borderStyle ?? 'solid', borderColor: layer.border ?? imageBorder }),
  }
  if (layer.kind === 'icon') return { ...base, display: 'block', color: layer.color }
  if (layer.kind === 'text') return {
    ...base, color: layer.color, fontFamily: fontStack(layer.font), fontSize: layer.fontSize,
    lineHeight: layer.lineHeight, fontWeight: layer.weight, textAlign: layer.align,
    letterSpacing: layer.letterSpacing, ...!layer.runs && decoration(layer, layer.decoration),
    fontStyle: layer.italic && fontInfo(layer.font).italic ? 'italic' : undefined, textTransform: layer.textTransform,
    ...layer.maxLines && { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: layer.maxLines, overflow: 'hidden' },
    whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', minHeight: layer.minH ? `max(1lh, ${layer.minH}px)` : '1lh',
    maxWidth: flexParent && layer.width === 'fit' ? layer.maxW ? `min(${layer.maxW}px, 100%)` : '100%' : layer.maxW,
  }
  const surface: CSSProperties = {
    ...base, backgroundColor: layer.transparent || layer.gradient ? 'transparent' : layer.fill, borderRadius: rounding(layer.radius), overflow: layer.kind === 'frame' && layer.clip === false ? 'visible' : 'hidden',
    backgroundImage: layer.gradient ? `linear-gradient(${layer.gradient.angle}deg, ${layer.gradient.from}, ${layer.gradient.to})` : undefined,
    ...typeof layer.stroke === 'number' ? { border: `${layer.stroke}px ${layer.borderStyle ?? 'solid'} ${layer.border}` }
      : { borderWidth: edges(layer.stroke), borderStyle: layer.borderStyle ?? 'solid', borderColor: layer.border },
  }
  if (layer.kind === 'rect' || layer.layout === 'free') return surface
  const wraps = layer.layout === 'row' && layer.wrap
  return {
    ...surface, display: 'flex', flexDirection: layer.layout, flexWrap: wraps ? 'wrap' : undefined,
    gap: wraps && layer.rowGap !== undefined ? `${layer.rowGap}px ${layer.gap}px` : layer.gap,
    alignItems: layer.align, justifyContent: layer.justify, padding: edges(layer.padding),
  }
}

export type Content = Pick<Text, 'text' | 'runs'>

type Props = {
  layer: Layer
  parent?: Frame
  root?: boolean
  editing?: string[]
  finish?: (value: Content) => void
}

type Step = { runs: Run[]; range: [number, number] }

function TextEditor({ layer, parent, root, finish }: { layer: Text; parent?: Frame; root: boolean; finish?: (value: Content) => void }) {
  const el = useRef<HTMLDivElement>(null)
  const painted = useRef(runsOf(layer))
  const history = useRef({ past: [] as Step[], future: [] as Step[], typing: false })
  const [rich, setRich] = useState(!!layer.runs)
  const mounted = useRef(false)
  const base = JSON.stringify({ ...layer, text: '', runs: undefined })

  function draft(runs: Run[]) {
    const next: Text = { ...layer, text: '' }
    delete next.runs
    setRuns(next, runs)
    return next
  }
  function current() {
    return el.current ? readRuns(el.current, painted.current) : painted.current
  }
  function paint(runs: Run[], range?: [number, number]) {
    const node = el.current
    if (!node) return
    const next = draft(runs)
    painted.current = runsOf(next)
    setRich(!!next.runs)
    paintRuns(node, painted.current, run => runStyle(layer, run))
    if (range) setRange(node, ...range)
  }
  function step(): Step {
    const node = el.current
    return { runs: current(), range: (node && getRange(node)) ?? [0, 0] }
  }
  function remember() {
    history.current.past.push(step())
    if (history.current.past.length > 100) history.current.past.shift()
    history.current.future.length = 0
    history.current.typing = false
  }
  function undo(redo: boolean) {
    const { past, future } = history.current
    const target = (redo ? future : past).pop()
    if (!target) return
    ;(redo ? past : future).push(step())
    history.current.typing = false
    paint(target.runs, target.range)
  }
  function insert(value: string) {
    const node = el.current
    const range = node && getRange(node)
    if (!range) return
    remember()
    const next = draft(current())
    replace(next, range[0], range[1], value)
    paint(runsOf(next), [range[0] + value.length, range[0] + value.length])
  }

  useLayoutEffect(() => {
    const node = el.current
    if (!node) return
    paint(painted.current)
    node.focus()
    getSelection()?.selectAllChildren(node)
    function input(event: InputEvent) {
      const type = event.inputType
      if (type === 'insertParagraph' || type === 'insertLineBreak') insert('\n')
      else if (type === 'historyUndo' || type === 'historyRedo') undo(type === 'historyRedo')
      else if (type.startsWith('format') || type === 'insertFromDrop' || type === 'insertFromPaste') {
        if (type === 'insertFromPaste') insert(event.dataTransfer?.getData('text/plain') ?? '')
      } else {
        if (!history.current.typing) {
          remember()
          history.current.typing = true
        }
        return
      }
      event.preventDefault()
    }
    node.addEventListener('beforeinput', input)
    return () => node.removeEventListener('beforeinput', input)
  }, [])
  useLayoutEffect(() => {
    const node = el.current
    if (!node) return
    if (!mounted.current) {
      mounted.current = true
      return
    }
    paint(current(), getRange(node))
  }, [base])

  function keys(event: KeyboardEvent<HTMLDivElement>) {
    const cmd = event.metaKey || event.ctrlKey
    if (event.key === 'Escape' || (event.key === 'Enter' && cmd)) {
      event.preventDefault()
      event.currentTarget.blur()
      return
    }
    if (cmd && (event.code === 'KeyZ' || (event.code === 'KeyY' && !event.shiftKey))) {
      event.preventDefault()
      undo(event.code === 'KeyY' || event.shiftKey)
      return
    }
    const mark = textShortcut(event.nativeEvent)?.mark
    const range = getRange(event.currentTarget)
    if (!mark || !range || range[0] === range[1]) return
    event.preventDefault()
    event.stopPropagation()
    remember()
    const next = draft(current())
    markRange(mark, next, range[0], range[1])
    paint(runsOf(next), range)
  }

  const css = style({ ...layer, runs: rich ? painted.current : undefined }, parent, root)
  return <div ref={el} style={css} data-id={layer.id} contentEditable suppressContentEditableWarning
    onKeyDown={keys} onDrop={event => event.preventDefault()}
    onBlur={() => {
      const next = draft(current())
      if (next.text.length > 50000) replace(next, 50000, next.text.length, '')
      finish?.({ text: next.text, runs: next.runs })
    }}/>
}

function RichText({ layer }: { layer: Text }) {
  if (!layer.runs) return layer.text
  return layer.runs.map((run, index) => run.href
    ? <a key={index} href={run.href} style={runStyle(layer, run)} onClick={event => event.preventDefault()}>{run.text}</a>
    : <span key={index} style={runStyle(layer, run)}>{run.text}</span>)
}

export const LayerView = memo(LayerNode)

function LayerNode({ layer, parent, root = false, editing, finish }: Props) {
  const assets = useContext(AssetBase)
  const edit = editing?.at(-1) === layer.id
  if (layer.hidden) return null
  const css = style(layer, parent, root)
  if (layer.kind === 'image') {
    const src = layer.asset === 'sunset' ? artwork : assets + layer.asset
    return <img data-id={layer.id} style={css} draggable={false} src={src} alt=""/>
  }
  if (layer.kind === 'icon') {
    const Icon = iconComponent(layer.icon)
    return <div data-id={layer.id} data-icon={layer.icon} style={css}>
      {Icon && <Icon style={{ display: 'block', width: '100%', height: '100%' }} color={layer.color} strokeWidth={layer.strokeWidth} aria-hidden/>}
    </div>
  }
  if (layer.kind === 'text') {
    if (edit) return <TextEditor key="edit" layer={layer} parent={parent} root={root} finish={finish}/>
    return <div key="view" style={css} data-id={layer.id}><RichText layer={layer}/></div>
  }
  return <div style={css} data-id={layer.id}>
    {layer.kind === 'frame' && layer.children.map(child =>
      <LayerView key={child.id} layer={child} parent={layer} editing={editing?.includes(child.id) ? editing : undefined} finish={finish}/>
    )}
  </div>
}
