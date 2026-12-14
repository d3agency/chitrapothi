import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5'
import { findFont, fitWeight, fontInfo, fontLibrary, type FontFamily } from '../src/fonts.ts'
import { colorAlpha, decorationStyles, maxDepth, runKeys, textTransforms, newFrame, newImage, newRect, newText, type Frame, type Layer } from '../src/model.ts'
import { setRuns, type Run } from '../src/rich-text.ts'

type Element = DefaultTreeAdapterTypes.Element
type Node = DefaultTreeAdapterTypes.ChildNode
type Decoration = Pick<ReturnType<typeof newText>, 'decoration' | 'decorationStyle' | 'decorationColor' | 'decorationThickness' | 'underlineOffset'>
type Font = Decoration & Pick<ReturnType<typeof newText>, 'font' | 'fontSize' | 'weight' | 'color' | 'lineHeight' | 'align' | 'letterSpacing' | 'italic' | 'textTransform' | 'maxLines'>
export type ImportWarning = {
  severity: 'dropped' | 'ignored'
  element: string
  attribute?: string
  property?: string
  value?: string
  message: string
  suggestion: string
  layerId?: string
}
type Note = Omit<ImportWarning, 'element' | 'layerId'>
type Warn = (note: Note) => void
type Site = { path: string; parent?: Site; layer?: Layer }

export const containers = new Set('div section article header footer main nav aside figure ul ol li button form'.split(' '))
export const inline = new Set('span strong b a small label u s del em i code'.split(' '))
export const paragraphs = new Set('h1 h2 h3 h4 h5 h6 p blockquote figcaption'.split(' '))
const forbidden = new Set('script iframe object embed link base audio video source'.split(' '))
const colors = new Map(Object.entries({
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff',
  gray: '#808080', grey: '#808080', yellow: '#ffff00', orange: '#ffa500', purple: '#800080',
  pink: '#ffc0cb', navy: '#000080', teal: '#008080', silver: '#c0c0c0', maroon: '#800000',
}))

const families = fontLibrary.map(font => font.family).join(', ')
const italicFamilies = fontLibrary.filter(font => font.italic).map(font => font.family).join(', ')
const cssHelp = 'See get_design_guide for the supported CSS.'
const harmless = new Set(['cursor', 'transition', 'animation', 'outline', 'user-select', 'pointer-events', 'list-style',
  'list-style-type', 'text-rendering', '-webkit-font-smoothing', '-moz-osx-font-smoothing', 'will-change', 'content',
  'appearance', '-webkit-appearance', 'box-sizing', 'flex-shrink', 'flex-basis', 'vertical-align', 'resize'])
const propertyHints: [RegExp, string][] = [
  [/^(min|max)-(width|height)$/, 'Min and max sizes are not supported. Use width:100% (fill) inside a fixed-width parent, or a fixed px size.'],
  [/^margin/, 'Margins are not supported. Space siblings with the parent\'s gap and padding instead.'],
  [/^(top|left|right|bottom|inset)$/, 'Offsets are not supported in HTML import. Lay out with flex, or place the layer in a free-layout frame with batch_edit x and y.'],
  [/^position$/, 'Positioning is not supported in HTML import. Lay out with flex, or use a free-layout frame with batch_edit x and y.'],
  [/^z-index$/, 'Paint order follows layer order. Reorder with a batch_edit move.'],
  [/^flex-wrap$/, 'Wrapping rows are not supported. Split the items into several rows.'],
  [/^(row-gap|column-gap)$/, 'Use gap with one px value.'],
  [/^(grid|grid-.*|place-.*|align-self|align-content|justify-self|justify-items|order)$/, 'Use nested flex rows and columns with align-items and justify-content.'],
  [/^padding-(top|right|bottom|left)$/, 'Per-side padding is not supported. Use padding with one or two values, or padding-block and padding-inline.'],
  [/^border-(top|right|bottom|left)/, 'Per-side borders are not supported. Use a full border, or an <hr> or 1px-high div as a divider.'],
  [/^border-.*radius$/, 'Per-corner radius is not supported. Use border-radius with one value.'],
  [/^font-variant.*$/, 'Type the text in the case you want, or use text-transform.'],
  [/^(white-space|overflow-wrap|word-break|word-wrap|hyphens)$/, 'Text always wraps to its width. For one truncated line use white-space:nowrap with text-overflow:ellipsis; for more lines use -webkit-line-clamp.'],
  [/^overflow(-x|-y)?$/, 'Frames always clip their children. Remove the property.'],
  [/^(transform|rotate|scale|translate|transform-origin)$/, 'Transforms are not supported. Lay out with flex, or use x and y in a free-layout frame.'],
  [/^(filter|backdrop-filter|mix-blend-mode)$/, 'Filters and blend modes are not supported. Use a solid fill, gradient, shadow or opacity.'],
  [/^(aspect-ratio|object-position)$/, 'Set width and height in px and use object-fit cover or contain.'],
  [/^font$/, 'Use font-family, font-size, font-weight and line-height longhands.'],
  [/^(text-shadow|text-indent|word-spacing|text-align-last)$/, 'Not supported for text. Remove it.'],
]
const valueHints: Record<string, string> = {
  display: 'Use display:flex (with flex-direction) or block. Grid, table and inline-grid are not supported; nest flex rows and columns.',
  'flex-direction': 'Use row or column. Reverse directions are not supported; reorder the elements.',
  'align-items': 'Use start, center, end or stretch.',
  'justify-content': 'Use start, center, end or space-between.',
  flex: 'Use flex:1 to fill the remaining space, or omit it to fit the content.',
  'flex-grow': 'Use flex-grow 0 or 1.',
  width: 'Use px (1 to 16000), 100% to fill the parent, or auto/fit-content to fit the content.',
  height: 'Use px (1 to 16000), 100% to fill the parent, or auto/fit-content to fit the content.',
  'font-size': 'Use px between 1 and 1000.',
  'font-weight': 'Use 100 to 900, normal or bold, within the font\'s weight range.',
  'font-family': `Use a bundled family: ${families}.`,
  'line-height': 'Use a unitless multiplier (0.5 to 5), px or %.',
  'letter-spacing': 'Use px between -100 and 100, or normal.',
  color: 'Use #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(), rgba(), hsl(), hsla(), transparent or a basic color name. CSS variables, color-mix() and other color spaces are not supported.',
  'text-align': 'Use left, center or right.',
  gap: 'Use one px value between 0 and 2000.',
  padding: 'Use one or two px values (vertical horizontal). Per-side padding is not supported.',
  'padding-block': 'Use one px value.',
  'padding-inline': 'Use one px value.',
  opacity: 'Use a number from 0 to 1.',
  'box-shadow': 'Use one outer shadow: x y blur spread color, in px. Inset and multiple shadows are not supported.',
  background: 'Use a hex, rgb(), rgba(), hsl() or hsla() color, transparent, or linear-gradient(angle, color, color) with two stops.',
  'background-color': 'Use a hex, rgb(), rgba(), hsl() or hsla() color, or transparent. CSS variables are not supported.',
  'background-image': 'Use linear-gradient(angle, color, color) with two stops. Images must be <img> elements.',
  border: 'Use border:<px> solid <color>. Dashed and dotted borders are not supported.',
  'border-width': 'Use one px value.',
  'border-color': 'Use one hex, rgb(), rgba(), hsl() or hsla() color.',
  'border-style': 'Only solid borders are supported.',
  'border-radius': 'Use one px value or 50%.',
  'box-sizing': 'Layers are always border-box. Remove it.',
  overflow: 'Frames always clip their children. Remove it.',
  margin: 'Margins are not supported. Space siblings with the parent\'s gap and padding instead.',
  'object-fit': 'Use cover or contain.',
  'text-decoration': 'Use underline and/or line-through, with an optional solid, double, dotted, dashed or wavy style, color and px thickness.',
  'text-decoration-line': 'Use none, underline or line-through.',
  'text-decoration-style': 'Use solid, double, dotted, dashed or wavy.',
  'text-decoration-color': 'Use a hex, rgb(), rgba(), hsl() or hsla() color, or currentColor.',
  'text-decoration-thickness': 'Use px between 0.5 and 100, or auto.',
  'text-underline-offset': 'Use px between -100 and 100, or auto.',
  'font-style': 'Use italic, oblique or normal.',
  'text-transform': 'Use uppercase, lowercase, capitalize or none.',
  '-webkit-line-clamp': 'Use a whole number of lines from 1 to 100, or none.',
  'line-clamp': 'Use a whole number of lines from 1 to 100, or none.',
  '-webkit-box-orient': 'Use vertical together with -webkit-line-clamp.',
  'text-overflow': 'Use ellipsis with white-space:nowrap for one truncated line.',
  'white-space': 'Only nowrap together with text-overflow:ellipsis is supported.',
}
const elementHints: [RegExp, string][] = [
  [/^svg$/, 'Use find_icons and create_icon, then <img src="<hash>">.'],
  [/^(input|textarea|select|option)$/, 'Draw the field as a div with a border, padding and placeholder text.'],
  [/^(table|thead|tbody|tfoot|tr|td|th|dl|dt|dd)$/, 'Use flex rows and columns of divs.'],
  [/^style$/, 'Stylesheets are not read. Put every style in the element\'s style attribute.'],
  [/^(picture|canvas)$/, 'Use <img src="sunset"> or an uploaded image hash from upload_image.'],
  [/^(pre|kbd|samp)$/, 'Use <code>, or a <span> or <p> with font-family "JetBrains Mono" or "Geist Mono".'],
  [/^(blockquote|q|cite|mark|sup|sub|abbr|time)$/, 'Use <p> or <span> with inline styles.'],
]

function hint(hints: [RegExp, string][], key: string, fallback: string) {
  return hints.find(([pattern]) => pattern.test(key))?.[1] ?? fallback
}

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
  if (substitute) warn({ severity: 'dropped', property: 'font-family', value, message: `Font ${name} is not bundled; using ${substitute}.`, suggestion: `Use a bundled family: ${families}.` })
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
  return value === 'currentcolor' ? { color: undefined } : hexColor(value) && { color: hexColor(value) }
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

const amountPattern = /^(?:\d+\.?\d*|\.\d+)%?$/

function amount(value: string, max: number) {
  if (!amountPattern.test(value)) return
  const n = value.endsWith('%') ? Number(value.slice(0, -1)) / 100 * max : Number(value)
  if (n <= max) return n
}

function functional(value: string) {
  const match = /^(rgb|hsl)a?\(([^()]*)\)$/.exec(value)
  if (!match) return
  const body = match[2]!.trim()
  let parts: string[], alpha: string | undefined
  if (body.includes(',')) {
    parts = body.split(',').map(part => part.trim())
    alpha = parts.length === 4 ? parts.pop() : undefined
  } else {
    const [main = '', after, ...rest] = body.split('/').map(part => part.trim())
    if (rest.length) return
    parts = main.split(/\s+/)
    alpha = after
  }
  const opacity = alpha === undefined ? 1 : amount(alpha, 1)
  if (parts.length !== 3 || opacity === undefined) return
  let channels = parts.map(part => amount(part, 255))
  if (match[1] === 'hsl') {
    const hue = numeric(parts[0]!.replace(/deg$/, ''), -100000, 100000)
    const [s, l] = parts.slice(1).map(part => amount(part.replace(/%$/, '') + '%', 1))
    if (hue === undefined || s === undefined || l === undefined) return
    const k = (n: number) => (n + (hue % 360 + 360) % 360 / 30) % 12
    const a = s * Math.min(l, 1 - l)
    channels = [0, 8, 4].map(n => 255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))))
  }
  if (channels.some(n => n === undefined)) return
  return { color: '#' + channels.map(n => Math.round(n!).toString(16).padStart(2, '0')).join(''), opacity }
}

function paint(value: string) {
  if (value === 'transparent') return { color: '#000000', opacity: 0 }
  const name = colors.get(value)
  if (name) return { color: name, opacity: 1 }
  if (/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/.test(value)) {
    const full = value.length <= 5 ? value.replace(/[\da-f]/g, '$&$&') : value
    return { color: full.slice(0, 7), opacity: parseInt(full.slice(7) || 'ff', 16) / 255 }
  }
  return functional(value)
}

function hexColor(value: string) {
  const result = paint(value)
  if (!result) return
  const alpha = Math.round(result.opacity * 255)
  return alpha === 255 ? result.color : result.color + alpha.toString(16).padStart(2, '0')
}

function gradient(value: string) {
  const stops = /^linear-gradient\((.*)\)$/.exec(value)?.[1]?.split(/,(?![^()]*\))/).map(s => s.trim())
  if (!stops) return
  const direction = stops.length === 3 ? stops.shift() : '180deg'
  if (!direction || stops.length !== 2) return
  const sides = new Map([['to top', 0], ['to right', 90], ['to bottom', 180], ['to left', 270]])
  const angle = sides.get(direction) ?? numeric(direction.replace(/deg$/, ''), 0, 360)
  const from = hexColor(stops[0]?.replace(/\s+0%$/, '') ?? '')
  const to = hexColor(stops[1]?.replace(/\s+100%$/, '') ?? '')
  if (angle !== undefined && from && to) return { angle, from, to }
}

function shadow(value: string) {
  const tokens = value.match(/(?:rgb|hsl)a?\([^()]*\)|\S+/g) ?? []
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
    else if (!['style', 'id', 'layer-name', 'data-name', 'data-layer-name', 'aria-label', 'alt', 'src', 'hidden'].includes(key) && !(key === 'href' && element.tagName === 'a')) {
      const attribute = key.slice(0, 40)
      warn(key === 'class'
        ? { severity: 'dropped', attribute, message: 'Ignored the class attribute; stylesheets and class names are not read.', suggestion: 'Put every style in the style attribute.' }
        : { severity: 'ignored', attribute, message: `Ignored attribute ${attribute}.`, suggestion: 'Remove it. Only style, layer-name, id, aria-label, alt, src, width, height and hidden are read.' })
    }
  }
  const css = attrs.get('style') ?? ''
  if (css.length > 4096) throw new Error('Inline style exceeds 4096 characters.')
  for (const entry of css.split(';')) {
    if (!entry.trim()) continue
    const colon = entry.indexOf(':')
    if (colon <= 0) {
      warn({ severity: 'dropped', value: entry.trim().slice(0, 80), message: 'Ignored a malformed inline style declaration.', suggestion: 'Write declarations as property:value, separated by semicolons.' })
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
    if (result === undefined) {
      warn({ severity: 'dropped', property: key, value: value.slice(0, 80), message: `Unsupported ${key} value; used the default.`, suggestion: valueHints[key] ?? cssHelp })
    }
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
  if (tag === 'code') font.font = mono

  font.fontSize = read('font-size', v => pixels(v, 1, 1000)) ?? font.fontSize
  font.weight = read('font-weight', v => v === 'bold' ? 700 : v === 'normal' ? 400 : numeric(v, 1, 1000)) ?? font.weight
  font.font = read('font-family', v => fontFamily(v, warn)) ?? font.font
  font.lineHeight = read('line-height', v => {
    if (v === 'normal') return 1.3
    const divisor = v.endsWith('px') ? font.fontSize : v.endsWith('%') ? 100 : 1
    const n = numeric(v.replace(/(?:px|%)$/, ''), divisor * .5, divisor * 5)
    if (n !== undefined) return n / divisor
  }) ?? font.lineHeight
  font.color = read('color', hexColor) ?? font.color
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
  if (font.italic && !fontInfo(font.font).italic) {
    warn({ severity: 'dropped', property: 'font-style', value: 'italic', message: `${font.font} has no italic; the text stays upright.`, suggestion: `Use a family with italics: ${italicFamilies}.` })
  }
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
      const ink = hexColor(v)
      const blend = gradient(v)
      if (blend) frame.gradient = blend
      else if (v === 'none' || (ink && colorAlpha(ink) === 0)) return true
      else if (ink) frame.fill = ink
      else return
      frame.transparent = false
      return true
    })
  }
  const border = read('border', v => {
    if (v === 'none' || v === '0') return { stroke: 0, color: font.color }
    const parts = /^(\S+)\s+solid(?:\s+(.+))?$/.exec(v)
    const stroke = pixels(parts?.[1] ?? '')
    const color = parts?.[2] ? hexColor(parts[2]) : font.color
    if (stroke !== undefined && color) return { stroke, color }
  })
  frame.stroke = read('border-width', pixels) ?? border?.stroke ?? 0
  frame.border = read('border-color', hexColor) ?? border?.color ?? frame.border
  read('border-style', v => v === 'solid' ? v : undefined)
  frame.radius = read('border-radius', v => {
    if (v === '50%') return Math.min(frame.w / 2, frame.h / 2, 2000)
    const n = pixels(v, 0, 16000)
    if (n !== undefined) return Math.min(n, 2000)
  }) ?? 0
  read('box-sizing', v => v === 'border-box' ? v : undefined)
  read('overflow', v => v === 'hidden' ? v : undefined)
  read('margin', v => pixels(v) === 0 ? 0 : undefined)
  for (const [key, value] of style) {
    const property = key.slice(0, 40)
    const quiet = harmless.has(key) || (key === 'position' && (value === 'relative' || value === 'static'))
    warn({ severity: quiet ? 'ignored' : 'dropped', property, value: value.slice(0, 80), message: `Ignored CSS property ${property}.`,
      suggestion: quiet ? 'It has no effect on the design. Remove it.' : hint(propertyHints, key, `Remove it. ${cssHelp}`) })
  }
  return { frame, font, stretch, name, image, flex, display }
}

function runnable(element: Element): boolean {
  if (!inline.has(element.tagName)) return false
  const { frame, flex, display } = styles(element, undefined, false, () => {})
  const plain = !!frame.transparent && !frame.radius && !frame.stroke && !frame.padX && !frame.padY && !frame.shadow &&
    frame.opacity === 1 && !frame.hidden && frame.width === 'fit' && frame.height === 'fit' && !flex && display !== 'block' && display !== 'inline-block'
  return plain && content(element.childNodes).every(child => typeof child === 'string' || runnable(child))
}

const wholeLayer: [keyof Font, string][] = [
  ['fontSize', 'font-size'], ['lineHeight', 'line-height'], ['letterSpacing', 'letter-spacing'], ['textTransform', 'text-transform'],
  ['decorationStyle', 'text-decoration-style'], ['decorationColor', 'text-decoration-color'],
  ['decorationThickness', 'text-decoration-thickness'], ['underlineOffset', 'text-underline-offset'],
]

function safeHref(value: string | undefined, warn: Warn) {
  if (value === undefined) return
  const href = value.trim()
  if (href.length <= 2000 && /^(?:https?:\/\/\S+|mailto:\S+)$/i.test(href)) return href
  warn({ severity: 'dropped', attribute: 'href', value: href.slice(0, 80), message: 'Kept the link text but not its href; only http, https and mailto links are kept.', suggestion: 'Use an absolute https:// or mailto: link.' })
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

const weightHint = 'Use a weight inside the family range listed under fonts in get_design_guide.'

function look(font: Font): Omit<Run, 'text' | 'href'> {
  return { weight: font.weight, italic: !!font.italic, color: font.color, decoration: font.decoration ?? 'none', font: font.font }
}

function textLayer(value: string, parent: Context | undefined, warn: Warn) {
  if (value.length > 50000) throw new Error('A text layer cannot exceed 50000 characters.')
  const layer = { ...newText(value, 16), ...parent?.font }
  const weight = layer.weight
  layer.weight = fitWeight(layer.font, weight, message => warn({ severity: 'ignored', property: 'font-weight', value: String(weight), message, suggestion: weightHint }))
  layer.name = value.trim().slice(0, 60) || 'Text'
  if (parent?.stretch && parent.frame.layout === 'column' && parent.frame.width !== 'fit') layer.width = 'fill'
  return layer
}

const maxWarnings = 100

function selector(element: Element) {
  const tag = element.tagName.slice(0, 40)
  const attrs = new Map(element.attrs.map(({ name, value }) => [name, value.trim()]))
  const named = ['layer-name', 'data-layer-name', 'data-name', 'aria-label', 'id', 'alt'].find(key => attrs.get(key))
  const label = named && JSON.stringify(attrs.get(named)?.slice(0, 40))
  const siblings = (element.parentNode?.childNodes ?? []).filter(node => 'tagName' in node && node.tagName === element.tagName)
  const nth = !named && siblings.length > 1 ? `:nth-of-type(${siblings.indexOf(element) + 1})` : ''
  return `${tag}${named ? `[${named}=${label}]` : ''}${nth}`
}

export function importHtml(html: string): { layers: Layer[], warnings: ImportWarning[] } {
  const notes: { site: Site, note: Note }[] = []
  let omitted = 0
  const warner = (site: Site): Warn => note => {
    if (notes.some(item => item.site === site && JSON.stringify(item.note) === JSON.stringify(note))) return
    if (notes.length < maxWarnings) notes.push({ site, note })
    else omitted++
  }
  const fragmentSite: Site = { path: 'fragment' }
  function richText(items: (Element | string)[], context: Context, site: Site) {
    const runs: Run[] = []
    const base = look(context.font)
    function walk(nodes: (Element | string)[], parent: Context, parentSite: Site, href?: string) {
      for (const node of nodes) {
        if (typeof node === 'string') {
          const style = look(parent.font)
          const run: Run = { text: node, ...href && { href } }
          for (const key of runKeys) if (key !== 'href' && style[key] !== base[key]) Object.assign(run, { [key]: style[key] })
          if (run.weight !== undefined) run.weight = fitWeight(run.font ?? context.font.font, run.weight)
          runs.push(run)
          continue
        }
        const childSite: Site = { path: `${parentSite.path} > ${selector(node)}`, parent: parentSite }
        const warn = warner(childSite)
        const child = styles(node, parent, false, warn)
        for (const [key, property] of wholeLayer) {
          if (child.font[key] !== context.font[key]) warn({ severity: 'dropped', property, message: `${property} applies to the whole text layer; this range uses the paragraph's value.`, suggestion: 'Set it on the paragraph, or put the text in its own <p>.' })
        }
        const link = node.tagName === 'a' ? safeHref(node.attrs.find(attr => attr.name === 'href')?.value, warn) : undefined
        walk(content(node.childNodes), child, childSite, link ?? href)
      }
    }
    walk(items, context, site)
    for (const [i, run] of runs.entries()) {
      const before = runs[i - 1]?.text
      if (i === 0 || before?.endsWith(' ') || before?.endsWith('\n')) run.text = run.text.replace(/^ +/, '')
    }
    const last = runs.findLast(run => run.text)
    if (last) last.text = last.text.replace(/ +$/, '')
    const text = textLayer(runs.map(run => run.text).join(''), context, warner(site))
    setRuns(text, runs)
    return text
  }
  function convert(items: (Element | string)[], parent?: Context, inlineFlow = false, parentSite?: Site): Layer[] {

    const layers: Layer[] = []
    for (const [i, item] of items.entries()) {
      if (typeof item === 'string') {
        let value = item
        if (!inlineFlow || i === 0) value = value.replace(/^ +/, '')
        if (!inlineFlow || i === items.length - 1) value = value.replace(/ +$/, '')
        if (!value) continue
        const layer = textLayer(value, parent, warner(parentSite ?? fragmentSite))
        if (items.length > 1 && layer.maxLines) {
          delete layer.maxLines
          warner(parentSite ?? fragmentSite)({ severity: 'dropped', property: '-webkit-line-clamp', message: 'Line clamp applies only to an element with plain text; ignored on mixed inline content.',
            suggestion: 'Move the clamped text into its own <p> or <span> with no inline children.' })
        }
        layers.push(layer)
        continue
      }
      const tag = item.tagName
      const site: Site = { path: parentSite ? `${parentSite.path} > ${selector(item)}` : selector(item), parent: parentSite }
      const warn = warner(site)
      const textTag = paragraphs.has(tag) || inline.has(tag)
      if (!textTag && !containers.has(tag) && tag !== 'img' && tag !== 'hr') {
        warn({ severity: 'dropped', message: `Skipped unsupported element <${tag.slice(0, 40)}> and its content.`,
          suggestion: hint(elementHints, tag, 'Use div, section, p, span, h1-h6, button, img or hr with inline styles.') })
        continue
      }
      const children = content(item.childNodes)
      const inlineRow = children.length > 1 && children.every(child => typeof child === 'string' || inline.has(child.tagName))
      const rich = children.length > 1 && children.every(child => typeof child === 'string' || runnable(child))
      const context = styles(item, parent, inlineRow && !rich, warn)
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
      } else if (rich && !flex && !image) {
        const text = richText(children, context, site)
        if (textTag && !boxed) layer = text
        else {
          frame.children = [text]
          site.layer = frame
          layers.push(frame)
          continue
        }
      } else {
        if (image) {
          image.width = image.height = 'fill'
          frame.children = [image]
        } else {
          site.layer = frame
          frame.children = convert(children, context, inlineRow && !flex, site)
        }
        site.layer = frame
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
      site.layer = layer
      layers.push(layer)
    }
    return layers
  }
  const layers = convert(content(fragment(html)))
  if (!layers.length) throw new Error('HTML contains no supported content.')
  const owner = (site?: Site): Layer | undefined => site && (site.layer ?? owner(site.parent))
  const warnings = notes.map(({ site, note }): ImportWarning => ({ ...note, element: site.path, layerId: owner(site)?.id }))
  if (omitted) warnings.push({ severity: 'ignored', element: 'fragment', message: `${omitted} more warnings were omitted.`, suggestion: 'Fix the warnings above and import again to see the rest.' })
  return { layers, warnings }
}
