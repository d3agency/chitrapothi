import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5'
import { findFont, fitWeight, fontInfo, type FontFamily } from '../src/fonts.ts'
import { decorationStyles, maxDepth, textTransforms, newFrame, newImage, newRect, newText, type Frame, type Layer } from '../src/model.ts'

type Element = DefaultTreeAdapterTypes.Element
type Node = DefaultTreeAdapterTypes.ChildNode
type Decoration = Pick<ReturnType<typeof newText>, 'decoration' | 'decorationStyle' | 'decorationColor' | 'decorationThickness' | 'underlineOffset'>
type Font = Decoration & Pick<ReturnType<typeof newText>, 'font' | 'fontSize' | 'weight' | 'color' | 'lineHeight' | 'align' | 'letterSpacing' | 'italic' | 'textTransform' | 'maxLines'>
type Warn = (message: string) => void

const containers = new Set('div section article header footer main nav aside figure ul ol li button form'.split(' '))
const inline = new Set('span strong b a small label u s del em i'.split(' '))
const paragraphs = new Set('h1 h2 h3 h4 h5 h6 p blockquote figcaption'.split(' '))
const forbidden = new Set('script iframe object embed link base audio video source'.split(' '))
const colors = new Map(Object.entries({
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff',
  gray: '#808080', grey: '#808080', yellow: '#ffff00', orange: '#ffa500', purple: '#800080',
  pink: '#ffc0cb', navy: '#000080', teal: '#008080', silver: '#c0c0c0', maroon: '#800000',
}))

const sans = 'Inter', serif = 'Source Serif 4', mono = 'JetBrains Mono'
const substitutes = new Map<string, FontFamily>([
  ...['sans-serif', 'system-ui', 'ui-sans-serif', '-apple-system', 'blinkmacsystemfont', 'segoe ui', 'roboto',
    'helvetica', 'helvetica neue', 'arial', 'sf pro text', 'sf pro display'].map(key => [key, sans] as const),
  ...['serif', 'ui-serif', 'georgia', 'times', 'times new roman'].map(key => [key, serif] as const),
  ...['monospace', 'ui-monospace', 'sfmono-regular', 'sf mono', 'menlo', 'monaco', 'consolas', 'courier',
    'courier new'].map(key => [key, mono] as const),
])

function fontFamily(value: string, warn: Warn) {
  const names = value.split(',').map(name => name.trim().replace(/^['"]|['"]$/g, ''))
  const bundled = names.map(findFont).find(Boolean)
  if (bundled) return bundled
  const name = names.find(name => substitutes.has(name))
  const substitute = name === undefined ? undefined : substitutes.get(name)
  if (substitute) warn(`Font ${name} is not bundled; using ${substitute}.`)
  return substitute
}

function decorationLine(tokens: string[]): Decoration['decoration'] {
  if (tokens.length === 1 && tokens[0] === 'none') return 'none'
  if (!tokens.length || tokens.some(token => token !== 'underline' && token !== 'line-through')) return
  const under = tokens.includes('underline'), through = tokens.includes('line-through')
  return under && through ? 'underline line-through' : under ? 'underline' : 'line-through'
}

function addLine(current: Decoration['decoration'], line: 'underline' | 'line-through') {
  return decorationLine([line, ...current && current !== 'none' ? current.split(' ') : []])
}

function decorationStyle(value: string) {
  return decorationStyles.find(style => style === value)
}

function decorationColor(value: string) {
  return value === 'currentcolor' ? { color: undefined } : opaque(value) && { color: opaque(value) }
}

function decorationThickness(value: string) {
  return value === 'auto' || value === 'from-font' ? { px: undefined } : pixels(value, .5, 100) && { px: pixels(value, .5, 100) }
}

function underlineOffset(value: string) {
  const px = pixels(value, -100, 100)
  return value === 'auto' ? { px: undefined } : px === undefined ? undefined : { px }
}

function decorationShorthand(value: string): Decoration | undefined {
  const lines: string[] = []
  const result: Decoration = {}
  for (const token of value.split(/\s+(?![^()]*\))/)) {
    const style = decorationStyle(token)
    const thickness = decorationThickness(token)
    const color = decorationColor(token)
    if (token === 'none' || token === 'underline' || token === 'line-through') lines.push(token)
    else if (style && !result.decorationStyle) result.decorationStyle = style
    else if (thickness && !('decorationThickness' in result)) result.decorationThickness = thickness.px
    else if (color && !('decorationColor' in result)) result.decorationColor = color.color
    else return
  }
  const decoration = lines.length ? decorationLine(lines) : 'none'
  if (decoration) return { ...result, decoration }
}

function numeric(value: string, min: number, max: number) {
  if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(value)) return
  const n = Number(value)
  if (n >= min && n <= max) return n
}

function pixels(value: string, min = 0, max = 2000) {
  return numeric(value.replace(/px$/, ''), min, max)
}

function paint(value: string) {
  const name = colors.get(value)
  if (name) return { color: name, opacity: 1 }
  if (/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/.test(value)) {
    const full = value.length <= 5 ? value.replace(/[\da-f]/g, '$&$&') : value
    return { color: full.slice(0, 7), opacity: parseInt(full.slice(7) || 'ff', 16) / 255 }
  }
  const rgb = /^rgba?\(([^()]*)\)$/.exec(value)?.[1]
  if (!rgb) return
  const parts = rgb.split(',').map(v => v.trim())
  const opacity = numeric(parts[3] ?? '1', 0, 1)
  const channels = parts.slice(0, 3).map(Number)
  if (parts.length < 3 || parts.length > 4 || parts.includes('') || opacity === undefined ||
    channels.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return
  return { color: '#' + channels.map(n => n.toString(16).padStart(2, '0')).join(''), opacity }
}

function opaque(value: string) {
  const result = paint(value)
  if (result?.opacity === 1) return result.color
}

function gradient(value: string) {
  const stops = /^linear-gradient\((.*)\)$/.exec(value)?.[1]?.split(/,(?![^()]*\))/).map(s => s.trim())
  if (!stops) return
  const direction = stops.length === 3 ? stops.shift() : '180deg'
  if (!direction || stops.length !== 2) return
  const sides = new Map([['to top', 0], ['to right', 90], ['to bottom', 180], ['to left', 270]])
  const angle = sides.get(direction) ?? numeric(direction.replace(/deg$/, ''), 0, 360)
  const from = opaque(stops[0]?.replace(/\s+0%$/, '') ?? '')
  const to = opaque(stops[1]?.replace(/\s+100%$/, '') ?? '')
  if (angle !== undefined && from && to) return { angle, from, to }
}

function shadow(value: string) {
  const tokens = value.match(/rgba?\([^()]*\)|\S+/g) ?? []
  if (tokens.length < 3 || tokens.length > 5) return
  const first = paint(tokens[0] ?? '')
  if (first) tokens.shift()
  const ink = first ?? paint(tokens.pop() ?? '')
  if (!ink) return
  const x = pixels(tokens[0] ?? '', -2000)
  const y = pixels(tokens[1] ?? '', -2000)
  const blur = pixels(tokens[2] ?? '0')
  const spread = pixels(tokens[3] ?? '0', -2000)
  if (x !== undefined && y !== undefined && blur !== undefined && spread !== undefined) {
    return { x, y, blur, spread, ...ink }
  }
}

function fragment(html: string) {
  if (html.length > 100000 || (html.match(/</g)?.length ?? 0) > 2000) throw new Error('HTML fragment is too large.')
  const root = parseFragment(html)
  let count = 0
  function check(nodes: Node[], depth: number) {
    for (const node of nodes) {
      if (!('tagName' in node)) continue
      if (++count > 1000) throw new Error('HTML cannot contain more than 1000 elements.')
      if (depth >= maxDepth) throw new Error('Too many nested HTML elements.')
      if (forbidden.has(node.tagName)) throw new Error(`Unsupported HTML resource: <${node.tagName}>.`)
      for (const { name, value } of node.attrs) {
        if (name.startsWith('on') || name === 'srcset' || (name === 'src' && node.tagName !== 'img')) {
          throw new Error('Event handlers and external resources are not allowed.')
        }
        if (name === 'style' && /url\s*\(|@import/i.test(value)) throw new Error('CSS resources are not allowed.')
      }
      check('content' in node ? node.content.childNodes : node.childNodes, depth + 1)
    }
  }
  check(root.childNodes, 0)
  return root.childNodes
}

function declarations(element: Element, warn: Warn) {
  const style = new Map<string, string>()
  const attrs = new Map(element.attrs.map(({ name, value }) => [name, value]))
  for (const key of attrs.keys()) {
    if (key === 'width' || key === 'height') style.set(key, attrs.get(key) ?? '')
    else if (!['style', 'id', 'layer-name', 'data-name', 'data-layer-name', 'aria-label', 'alt', 'src', 'hidden'].includes(key)) {
      warn(`Ignored attribute: ${key.slice(0, 40)}`)
    }
  }
  const css = attrs.get('style') ?? ''
  if (css.length > 4096) throw new Error('Inline style exceeds 4096 characters.')
  for (const entry of css.split(';')) {
    if (!entry.trim()) continue
    const colon = entry.indexOf(':')
    if (colon <= 0) {
      warn('Ignored malformed inline style.')
      continue
    }
    const key = entry.slice(0, colon).trim().toLowerCase()
    style.set(key, entry.slice(colon + 1).trim().toLowerCase())
  }
  function read<T>(key: string, parse: (value: string) => T | undefined) {
    const value = style.get(key)
    if (value === undefined) return
    style.delete(key)
    const result = parse(value)
    if (result === undefined) warn(`Unsupported ${key} value.`)
    return result
  }
  return { attrs, style, read }
}

type Context = { frame: Frame, font: Font, stretch: boolean }
type ReadStyle = ReturnType<typeof declarations>['read']

function typography(tag: string, parent: Context | undefined, read: ReadStyle, warn: Warn) {
  const font: Font = parent ? { ...parent.font } : {
    font: 'Inter', fontSize: 16, color: '#202025', weight: 400, lineHeight: 1.3, align: 'left',
  }
  const heading = tag.startsWith('h') ? [32, 24, 20, 18, 16, 14][Number(tag.slice(1)) - 1] : undefined
  if (heading) font.fontSize = heading
  if (heading || tag === 'strong' || tag === 'b') font.weight = 700
  if (tag === 'small') font.fontSize = Math.max(1, font.fontSize * .8)
  if (tag === 'u') font.decoration = addLine(font.decoration, 'underline')
  if (tag === 's' || tag === 'del') font.decoration = addLine(font.decoration, 'line-through')
  delete font.maxLines
  if (tag === 'em' || tag === 'i') font.italic = true

  font.fontSize = read('font-size', v => pixels(v, 1, 1000)) ?? font.fontSize
  font.weight = read('font-weight', v => v === 'bold' ? 700 : v === 'normal' ? 400 : numeric(v, 1, 1000)) ?? font.weight
  font.font = read('font-family', v => fontFamily(v, warn)) ?? font.font
  font.lineHeight = read('line-height', v => {
    if (v === 'normal') return 1.3
    const divisor = v.endsWith('px') ? font.fontSize : v.endsWith('%') ? 100 : 1
    const n = numeric(v.replace(/(?:px|%)$/, ''), divisor * .5, divisor * 5)
    if (n !== undefined) return n / divisor
  }) ?? font.lineHeight
  font.color = read('color', opaque) ?? font.color
  font.align = read('text-align', v => v === 'center' || v === 'left' || v === 'right' ? v : undefined) ?? font.align
  const tracking = read('letter-spacing', v => v === 'normal' ? 0 : pixels(v, -100, 100))
  if (tracking !== undefined) font.letterSpacing = tracking
  const shorthand = read('text-decoration', decorationShorthand)
  if (shorthand) {
    for (const key of ['decorationStyle', 'decorationColor', 'decorationThickness'] as const) delete font[key]
    Object.assign(font, shorthand)
  }
  font.decoration = read('text-decoration-line', v => decorationLine(v.split(/\s+/))) ?? font.decoration
  font.decorationStyle = read('text-decoration-style', decorationStyle) ?? font.decorationStyle
  const color = read('text-decoration-color', decorationColor)
  if (color) font.decorationColor = color.color
  const thickness = read('text-decoration-thickness', decorationThickness)
  if (thickness) font.decorationThickness = thickness.px
  const offset = read('text-underline-offset', underlineOffset)
  if (offset) font.underlineOffset = offset.px
  const slant = read('font-style', v => v === 'italic' || v.startsWith('oblique') ? 'italic' : v === 'normal' ? 'normal' : undefined)
  if (slant) font.italic = slant === 'italic'
  if (font.italic && !fontInfo(font.font).italic) warn(`${font.font} has no italic; the text stays upright.`)
  font.textTransform = read('text-transform', v => textTransforms.find(value => value === v)) ?? font.textTransform
  read('-webkit-box-orient', v => v === 'vertical' ? v : undefined)
  const clamp = (v: string) => v === 'none' ? 0 : numeric(v, 1, 100)
  const lines = read('-webkit-line-clamp', clamp) ?? read('line-clamp', clamp)
  const ellipsis = read('text-overflow', v => v === 'ellipsis' || v === 'clip' ? v : undefined)
  if (ellipsis === 'ellipsis') read('white-space', v => v === 'nowrap' ? v : undefined)
  font.maxLines = lines === undefined ? ellipsis === 'ellipsis' ? 1 : font.maxLines : lines || undefined
  for (const key of ['decorationStyle', 'decorationColor', 'decorationThickness', 'underlineOffset', 'italic', 'textTransform', 'maxLines'] as const) {
    if (font[key] === undefined) delete font[key]
  }
  return font
}

function styles(element: Element, parent: Context | undefined, inlineRow: boolean, warn: Warn) {
  const tag = element.tagName
  const { attrs, style, read } = declarations(element, warn)
  const name = ['layer-name', 'data-layer-name', 'data-name', 'aria-label', 'id', 'alt']
    .map(key => attrs.get(key)?.trim()).find(Boolean)?.slice(0, 150)
  const frame = newFrame(name || tag)
  const font = typography(tag, parent, read, warn)
  const display = read('display', v => ['flex', 'inline-flex', 'block', 'inline', 'inline-block', 'none', '-webkit-box'].includes(v) ? v : undefined)
  const flex = display === 'flex' || display === 'inline-flex'
  frame.layout = read('flex-direction', v => v === 'column' || v === 'row' ? v : undefined) ??
    (flex || inlineRow ? 'row' : 'column')
  frame.hidden = attrs.has('hidden') || display === 'none'
  frame.opacity = read('opacity', v => numeric(v, 0, 1)) ?? 1
  const effect = read('box-shadow', shadow)
  if (effect) frame.shadow = effect
  frame.gap = read('gap', pixels) ?? 0
  const padding = read('padding', v => {
    const parts = v.split(/\s+/).map(part => pixels(part))
    const [y, x = y, bottom = y, left = x] = parts
    if (parts.length > 4 || parts.includes(undefined)) return
    if (x !== undefined && y !== undefined && bottom === y && left === x) return { x, y }
  })
  frame.padX = read('padding-inline', pixels) ?? padding?.x ?? 0
  frame.padY = read('padding-block', pixels) ?? padding?.y ?? 0
  function alignment(value: string) {
    const key = value.replace(/^flex-/, '')
    if (key === 'start' || key === 'center' || key === 'end') return key
  }
  const align = read('align-items', v => v === 'stretch' ? v : alignment(v))
  const stretch = align === 'stretch' || (!align && (flex || !inlineRow) && tag !== 'button')
  frame.align = align === 'stretch' ? 'start' : align ?? (tag === 'button' ? 'center' : 'start')
  frame.justify = read('justify-content', v => v === 'space-between' ? v : alignment(v)) ?? (tag === 'button' ? 'center' : 'start')

  frame.width = parent?.stretch && parent.frame.layout === 'column' && parent.frame.width !== 'fit' ? 'fill' : 'fit'
  frame.height = parent?.stretch && parent.frame.layout === 'row' && parent.frame.height !== 'fit' ? 'fill' : 'fit'
  let image
  if (tag === 'img') {
    const src = attrs.get('src')
    if (src !== 'sunset' && (!src || !/^[0-9a-f]{64}$/.test(src))) {
      throw new Error('Image src must be "sunset" or an uploaded asset digest.')
    }
    image = newImage(src)
    image.fit = read('object-fit', v => v === 'cover' || v === 'contain' ? v : undefined) ?? image.fit
    frame.w = image.w
    frame.h = image.h
    frame.width = frame.height = 'fixed'
  }
  for (const key of ['width', 'height']) {
    read(key, v => {
      const n = pixels(v, 1, 16000)
      const sizing = n !== undefined ? 'fixed' : v === '100%' ? 'fill' :
        ['auto', 'fit-content', 'max-content'].includes(v) ? 'fit' : undefined
      if (!sizing) return
      if (key === 'width') {
        frame.width = sizing
        frame.w = n ?? frame.w
      } else {
        frame.height = sizing
        frame.h = n ?? frame.h
      }
      return sizing
    })
  }
  const grow = read('flex', v => /^1(?: 1 0(?:px|%)?)?$/.test(v) ? 1 : undefined) ?? read('flex-grow', v => numeric(v, 0, 1))
  if (grow && parent) frame[parent.frame.layout === 'row' ? 'width' : 'height'] = 'fill'

  frame.transparent = true
  for (const key of ['background-color', 'background', 'background-image']) {
    read(key, v => {
      const ink = paint(v)
      const blend = gradient(v)
      if (blend) frame.gradient = blend
      else if (ink?.opacity === 1) frame.fill = ink.color
      else if (ink?.opacity === 0 || v === 'transparent' || v === 'none') return true
      else return
      frame.transparent = false
      return true
    })
  }
  const border = read('border', v => {
    if (v === 'none' || v === '0') return { stroke: 0, color: font.color }
    const parts = /^(\S+)\s+solid(?:\s+(.+))?$/.exec(v)
    const stroke = pixels(parts?.[1] ?? '')
    const color = parts?.[2] ? opaque(parts[2]) : font.color
    if (stroke !== undefined && color) return { stroke, color }
  })
  frame.stroke = read('border-width', pixels) ?? border?.stroke ?? 0
  frame.border = read('border-color', opaque) ?? border?.color ?? frame.border
  read('border-style', v => v === 'solid' ? v : undefined)
  frame.radius = read('border-radius', v => {
    if (v === '50%') return Math.min(frame.w / 2, frame.h / 2, 2000)
    const n = pixels(v, 0, 16000)
    if (n !== undefined) return Math.min(n, 2000)
  }) ?? 0
  read('box-sizing', v => v === 'border-box' ? v : undefined)
  read('overflow', v => v === 'hidden' ? v : undefined)
  read('margin', v => pixels(v) === 0 ? 0 : undefined)
  for (const key of style.keys()) warn(`Ignored CSS property: ${key.slice(0, 40)}`)
  return { frame, font, stretch, name, image, flex }
}

function content(nodes: Node[]) {
  const items: (Element | string)[] = []
  let text = ''
  for (const node of nodes) {
    if ('value' in node) text += node.value.replace(/[ \t\r\n\f]+/g, ' ')
    if (!('tagName' in node)) continue
    if (node.tagName === 'br' && !node.attrs.length) {
      text += '\n'
      continue
    }
    if (text) items.push(text)
    items.push(node)
    text = ''
  }
  if (text) items.push(text)
  return items
}

function textLayer(value: string, parent: Context | undefined, warn: Warn) {
  if (value.length > 50000) throw new Error('A text layer cannot exceed 50000 characters.')
  const layer = { ...newText(value, 16), ...parent?.font }
  layer.weight = fitWeight(layer.font, layer.weight, warn)
  layer.name = value.trim().slice(0, 60) || 'Text'
  if (parent?.stretch && parent.frame.layout === 'column' && parent.frame.width !== 'fit') layer.width = 'fill'
  return layer
}

export function importHtml(html: string): { layers: Layer[], warnings: string[] } {
  const warnings = new Set<string>()
  const warn = (message: string) => {
    if (warnings.size < 32) warnings.add(message)
  }
  function convert(items: (Element | string)[], parent?: Context, inlineFlow = false): Layer[] {
    const layers: Layer[] = []
    for (const [i, item] of items.entries()) {
      if (typeof item === 'string') {
        let value = item
        if (!inlineFlow || i === 0) value = value.replace(/^ +/, '')
        if (!inlineFlow || i === items.length - 1) value = value.replace(/ +$/, '')
        if (!value) continue
        const layer = textLayer(value, parent, warn)
        if (items.length > 1 && layer.maxLines) {
          delete layer.maxLines
          warn('Line clamp applies only to an element with plain text; ignored on mixed inline content.')
        }
        layers.push(layer)
        continue
      }
      const tag = item.tagName
      const textTag = paragraphs.has(tag) || inline.has(tag)
      if (!textTag && !containers.has(tag) && tag !== 'img' && tag !== 'hr') {
        warn(`Skipped unsupported element: <${tag.slice(0, 40)}>`)
        continue
      }
      const children = content(item.childNodes)
      const inlineRow = children.length > 1 && children.every(child => typeof child === 'string' || inline.has(child.tagName))
      const context = styles(item, parent, inlineRow, warn)
      const { frame, image, name, flex } = context
      const boxed = !frame.transparent || frame.radius || frame.stroke || frame.padX || frame.padY
      const [first] = children
      let layer: Layer
      if (tag === 'hr') {
        layer = newRect()
        if (layer.kind === 'rect') {
          layer.name = 'Divider'
          layer.fill = frame.transparent ? '#dfdfe6' : frame.fill
          layer.radius = frame.radius
          if (frame.height === 'fit') {
            frame.height = 'fixed'
            frame.h = 1
          }
        }
      } else if (image && !boxed) {
        layer = image
      } else if (textTag && !boxed && !flex && children.length === 1 && typeof first === 'string') {
        layer = textLayer(first.replace(/^ +| +$/g, ''), context, warn)
      } else {
        if (image) {
          image.width = image.height = 'fill'
          frame.children = [image]
        } else {
          frame.children = convert(children, context, inlineRow && !flex)
        }
        layers.push(frame)
        continue
      }
      layer.name = name || layer.name
      layer.width = frame.width
      layer.height = frame.height
      if (frame.width === 'fixed') layer.w = frame.w
      if (frame.height === 'fixed') layer.h = frame.h
      layer.hidden = frame.hidden
      layer.opacity = frame.opacity
      if (frame.shadow) layer.shadow = frame.shadow
      layers.push(layer)
    }
    return layers
  }
  const layers = convert(content(fragment(html)))
  if (!layers.length) throw new Error('HTML contains no supported content.')
  return { layers, warnings: [...warnings] }
}
