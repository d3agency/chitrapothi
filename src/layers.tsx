import { useLayoutEffect, useRef, type CSSProperties } from 'react'
import { fontInfo, fontStack } from './fonts'
import { iconComponent } from './icons'
import { inFlow, withAlpha, type Corners, type Frame, type Layer, type Sides } from './model'
import cover from './cover.svg?raw'

const artwork = `data:image/svg+xml,${encodeURIComponent(cover)}`

const px = (value: number | undefined) => value === undefined ? undefined : `${value}px`
const edges = (value: number | Sides) => typeof value === 'number' ? `${value}px` : `${value.top}px ${value.right}px ${value.bottom}px ${value.left}px`
const rounding = (value: number | Corners) => typeof value === 'number' ? value : `${value.tl}px ${value.tr}px ${value.br}px ${value.bl}px`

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
    width, height, opacity: layer.opacity, flex: grow ? '1 1 0px' : '0 0 auto', minWidth: 0, minHeight: 0,
    boxShadow: shadow ? `${shadow.x}px ${shadow.y}px ${shadow.blur}px ${shadow.spread}px ${withAlpha(shadow.color, shadow.opacity)}` : undefined,
  }
  if (layer.kind === 'image') return { ...base, display: 'block', objectFit: layer.fit }
  if (layer.kind === 'icon') return { ...base, display: 'block', color: layer.color }
  if (layer.kind === 'text') return {
    ...base, color: layer.color, fontFamily: fontStack(layer.font), fontSize: layer.fontSize,
    lineHeight: layer.lineHeight, fontWeight: layer.weight, textAlign: layer.align,
    letterSpacing: layer.letterSpacing, textDecorationLine: layer.decoration, textDecorationStyle: layer.decorationStyle,
    textDecorationColor: layer.decorationColor, textUnderlineOffset: px(layer.underlineOffset),
    textDecorationThickness: px(layer.decorationThickness),
    fontStyle: layer.italic && fontInfo(layer.font).italic ? 'italic' : undefined, textTransform: layer.textTransform,
    ...layer.maxLines && { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: layer.maxLines, overflow: 'hidden' },
    whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', minHeight: '1lh',
    maxWidth: flexParent && layer.width === 'fit' ? '100%' : undefined,
  }
  const surface: CSSProperties = {
    ...base, backgroundColor: layer.transparent || layer.gradient ? 'transparent' : layer.fill, borderRadius: rounding(layer.radius), overflow: layer.kind === 'frame' && layer.clip === false ? 'visible' : 'hidden',
    backgroundImage: layer.gradient ? `linear-gradient(${layer.gradient.angle}deg, ${layer.gradient.from}, ${layer.gradient.to})` : undefined,
    ...typeof layer.stroke === 'number' ? { border: `${layer.stroke}px ${layer.borderStyle ?? 'solid'} ${layer.border}` }
      : { borderWidth: edges(layer.stroke), borderStyle: layer.borderStyle ?? 'solid', borderColor: layer.border },
  }
  if (layer.kind === 'rect' || layer.layout === 'free') return surface
  return {
    ...surface, display: 'flex', flexDirection: layer.layout, gap: layer.gap,
    alignItems: layer.align, justifyContent: layer.justify, padding: edges(layer.padding),
  }
}

type Props = {
  layer: Layer
  parent?: Frame
  root?: boolean
  editing?: string
  finish?: (value: string) => void
}

export function LayerView({ layer, parent, root = false, editing, finish }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const edit = editing === layer.id
  useLayoutEffect(() => {
    if (edit && el.current) {
      el.current.focus()
      window.getSelection()?.selectAllChildren(el.current)
    }
  }, [edit])
  if (layer.hidden) return null
  const css = style(layer, parent, root)
  if (layer.kind === 'image') {
    const src = layer.asset === 'sunset' ? artwork : `/api/assets/${layer.asset}`
    return <img data-id={layer.id} style={css} draggable={false} src={src} alt=""/>
  }
  if (layer.kind === 'icon') {
    const Icon = iconComponent(layer.icon)
    return <div data-id={layer.id} data-icon={layer.icon} style={css}>
      {Icon && <Icon style={{ display: 'block', width: '100%', height: '100%' }} color={layer.color} strokeWidth={layer.strokeWidth} aria-hidden/>}
    </div>
  }
  if (layer.kind === 'text') {
    return <div ref={el} style={css} data-id={layer.id} key={String(edit)}
      contentEditable={edit ? 'plaintext-only' : undefined} suppressContentEditableWarning
      onKeyDown={event => {
        if (event.key === 'Escape' || (event.key === 'Enter' && (event.metaKey || event.ctrlKey))) {
          event.preventDefault()
          event.currentTarget.blur()
        }
      }}
      onBlur={event => { if (edit) finish?.(event.currentTarget.innerText.slice(0, 50000)) }}
    >{layer.text}</div>
  }
  return <div style={css} data-id={layer.id}>
    {layer.kind === 'frame' && layer.children.map(child =>
      <LayerView key={child.id} layer={child} parent={layer} editing={editing} finish={finish}/>
    )}
  </div>
}
