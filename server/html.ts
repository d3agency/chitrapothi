import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5'
import { findFont, fitWeight, fontInfo, fontLibrary, type FontFamily } from '../src/fonts.ts'
import { iconName } from '../src/icons.ts'
import { describeCharacters, uncoveredCharacters } from './coverage.ts'
import { borderStyles, colorAlpha, compact, cornerKeys, decorationStyles, maxDepth, objectPositions, runKeys, sideKeys, textTransforms, newFrame, newIcon, newImage, newRect, newText, type Frame, type Layer, type ObjectPosition } from '../src/model.ts'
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

export const containers = new Set('div section article header footer main nav aside figure ul ol li button form table thead tbody tfoot tr td th'.split(' '))
const fields = new Set(['input', 'textarea'])
const textInputs = new Set(['text', 'email', 'password', 'search', 'tel', 'url', 'number'])
const placeholderColor = '#757575'
const semantic = /^(?:href|target|rel|type|role|for|name|title|tabindex|lang|dir|disabled|readonly|required|autocomplete|placeholder|value|rows|aria-[\w-]+)$/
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
const harmless = new Set(['cursor', 'transition', 'animation', 'outline', 'user-select', 'pointer-events', 'text-rendering', '-webkit-font-smoothing', '-moz-osx-font-smoothing', 'will-change', 'content',
  'appearance', '-webkit-appearance', 'box-sizing', 'flex-shrink', 'flex-basis', 'vertical-align', 'resize'])
const propertyHints: [RegExp, string][] = [
  [/^margin/, 'Margins are not supported. Space siblings with the parent\'s gap and padding instead.'],
  [/^(top|left|right|bottom)$/, 'Offsets apply only with position:absolute. Lay out with flex otherwise.'],
  [/^inset$/, 'Use top, right, bottom and left longhands in px with position:absolute.'],
  [/^z-index$/, 'Paint order follows layer order. Reorder with a batch_edit move.'],
  [/^(grid|grid-.*|place-.*|align-self|align-content|justify-self|justify-items|order)$/, 'Use nested flex rows and columns with align-items and justify-content.'],
  [/^font-variant.*$/, 'Type the text in the case you want, or use text-transform.'],
  [/^(white-space|overflow-wrap|word-break|word-wrap|hyphens)$/, 'Text always wraps to its width. For one truncated line use white-space:nowrap with text-overflow:ellipsis; for more lines use -webkit-line-clamp.'],
  [/^overflow-(x|y)$/, 'Use overflow hidden or visible, which applies to both axes.'],
  [/^(transform|rotate|scale|translate|transform-origin)$/, 'Transforms are not supported. Lay out with flex, or use x and y in a free-layout frame.'],
  [/^(filter|backdrop-filter|mix-blend-mode)$/, 'Filters and blend modes are not supported. Use a solid fill, gradient, shadow or opacity.'],
  [/^aspect-ratio$/, 'Set width and height in px and use object-fit cover or contain.'],
  [/^font$/, 'Use font-family, font-size, font-weight and line-height longhands.'],
  [/^(text-shadow|text-indent|word-spacing|text-align-last)$/, 'Not supported for text. Remove it.'],
]
const valueHints: Record<string, string> = {
  'list-style': 'Use none, disc or decimal.',
  'list-style-type': 'Use none, disc or decimal.',
  'table-layout': 'Use fixed or auto.',
  'border-collapse': 'Use collapse or separate.',
  'border-spacing': 'Use one px value.',
  'vertical-align': 'Use top, middle or bottom on table cells.',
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
  gap: 'Use one or two px values (row column) between 0 and 2000.',
  'row-gap': 'Use one px value between 0 and 2000.',
  'column-gap': 'Use one px value between 0 and 2000.',
  'flex-wrap': 'Use wrap on rows, or nowrap. wrap-reverse and wrapping columns are not supported.',
  ...Object.fromEntries(['min-width', 'max-width', 'min-height', 'max-height'].map(key => [key, 'Use px between 1 and 16000, or none. Percentages other than 100% are not supported.'])),
  padding: 'Use one to four px values (top right bottom left).',
  'padding-block': 'Use one or two px values.',
  'padding-inline': 'Use one or two px values.',
  ...Object.fromEntries(sideKeys.map(side => [`padding-${side}`, 'Use one px value.'])),
  opacity: 'Use a number from 0 to 1.',
  'box-shadow': 'Use one outer shadow: x y blur spread color, in px. Inset and multiple shadows are not supported.',
  background: 'Use a hex, rgb(), rgba(), hsl() or hsla() color, transparent, or linear-gradient(angle, color, color) with two stops.',
  'background-color': 'Use a hex, rgb(), rgba(), hsl() or hsla() color, or transparent. CSS variables are not supported.',
  'background-image': 'Use linear-gradient(angle, color, color) with two stops. Images must be <img> elements.',
  border: 'Use border:<px> solid|dashed <color>, or none. Dotted and double borders are not supported.',
  'border-width': 'Use one to four px values.',
  'border-color': 'Use one hex, rgb(), rgba(), hsl() or hsla() color. All sides share one border color.',
  'border-style': 'Use solid, dashed or none. All sides share one style.',
  'border-radius': 'Use one to four px values, or 50%. Elliptical corners (with /) are not supported.',
  ...Object.fromEntries(sideKeys.flatMap(side => [
    [`border-${side}`, `Use border-${side}:<px> solid|dashed <color>, or none.`],
    [`border-${side}-width`, 'Use one px value.'],
    [`border-${side}-color`, 'Use one color. All sides share one border color.'],
    [`border-${side}-style`, 'Use solid, dashed or none.'],
  ])),
  ...Object.fromEntries(['top-left', 'top-right', 'bottom-right', 'bottom-left'].map(corner => [`border-${corner}-radius`, 'Use one px value or 50%.'])),
  'box-sizing': 'Layers are always border-box. Remove it.',
  overflow: 'Use hidden (the default) or visible to let children, shadows and badges show outside.',
  position: 'Use static, relative or absolute. fixed and sticky are not supported.',
  ...Object.fromEntries(['top', 'right', 'bottom', 'left'].map(key => [key, 'Use px (negative is fine) or auto. Percentages are not supported.'])),
  margin: 'Margins are not supported. Space siblings with the parent\'s gap and padding instead.',
  'object-fit': 'Use cover or contain.',
  'object-position': 'Use keywords such as top, center or bottom right, or 0%, 50% and 100% on each axis.',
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
  [/^svg$/, 'Inline SVG paths are not imported. Use a Lucide icon from find_icons: <svg data-icon="arrow-right">, or a create_icon layer.'],
  [/^(input|textarea|select|option)$/, 'Draw the field as a div with a border, padding and placeholder text.'],
  [/^(caption|colgroup|col|dl|dt|dd)$/, 'Use flex rows and columns of divs.'],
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

function values<T>(value: string, max: number, parse: (part: string) => T | undefined): T[] | undefined {
  const parts = value.split(/\s+(?![^()]*\))/).map(parse)
  if (!parts.length || parts.length > max || parts.includes(undefined)) return
  const [first, second = first, third = first, fourth = second] = parts as T[]
  return max === 4 ? [first!, second!, third!, fourth!] : parts as T[]
}

const positive = (value: number | Record<string, number>) => typeof value === 'number' ? value > 0 : Object.values(value).some(n => n > 0)

function focus(value: string): ObjectPosition | undefined {
  const parts = value.split(/\s+/)
  if (parts.length > 2) return
  let x = 'center', y = 'center'
  for (const [i, part] of parts.entries()) {
    const percent = ({ '0': 0, '0%': 0, '50%': 1, '100%': 2 } as Record<string, number>)[part]
    if (part === 'left' || part === 'right') x = part
    else if (part === 'top' || part === 'bottom') y = part
    else if (percent !== undefined && i === 0) x = ['left', 'center', 'right'][percent]!
    else if (percent !== undefined) y = ['top', 'center', 'bottom'][percent]!
    else if (part !== 'center') return
  }
  const spot = x === 'center' ? y : y === 'center' ? x : `${y}-${x}`
  return objectPositions.find(item => item === spot)
}

const placement = ({ position, x, y, right, bottom }: Frame) => position === 'absolute'
  ? Object.fromEntries(Object.entries({ position, x, y, right, bottom }).filter(([, value]) => value !== undefined)) : {}

const limits = ({ minW, maxW, minH, maxH }: Frame) =>
  Object.fromEntries(Object.entries({ minW, maxW, minH, maxH }).filter(([, value]) => value !== undefined))

const uniform = <T,>(items: T[] | undefined) => items?.every(item => item === items[0]) ? items[0] : undefined

type Side = typeof sideKeys[number]
type Edge = { width: number; color?: string; style?: typeof borderStyles[number] }
const edgeWidths: Record<string, number> = { thin: 1, medium: 3, thick: 5 }
const edgeWidth = (value: string) => edgeWidths[value] ?? pixels(value)
const edgeStyle = (value: string) => value === 'none' || value === 'hidden' ? 'none' : borderStyles.find(style => style === value)

function edge(value: string, currentColor: string): Edge | undefined {
  if (value === 'none' || value === '0') return { width: 0 }
  const result: Partial<Edge> & { none?: boolean } = {}
  for (const token of value.split(/\s+(?![^()]*\))/)) {
    const width = edgeWidth(token)
    const style = edgeStyle(token)
    const color = hexColor(token)
    if (width !== undefined && result.width === undefined) result.width = width
    else if (style && result.style === undefined && !result.none) style === 'none' ? result.none = true : result.style = style
    else if (color && result.color === undefined) result.color = color
    else return
  }
  if (result.none) return { width: 0 }
  if (!result.style) return
  return { width: result.width ?? 3, style: result.style, color: result.color ?? currentColor }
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
    else if (key === 'colspan' || key === 'rowspan') {
      warn({ severity: 'dropped', attribute: key, message: `Ignored ${key}; every cell takes one column and one row.`, suggestion: 'Split the table, or lay out the spanning row as flex divs.' })
    } else if (!['style', 'id', 'layer-name', 'data-name', 'data-layer-name', 'aria-label', 'alt', 'src', 'hidden'].includes(key) && !semantic.test(key)) {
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

type Marker = 'none' | 'disc' | 'decimal'
type Table = { frame: Frame, fixed: boolean, spacing: number, widths?: (number | undefined)[] }
type Context = { frame: Frame, font: Font, stretch: boolean, flex: boolean, marker: Marker, table?: Table }
type ReadStyle = ReturnType<typeof declarations>['read']

function typography(tag: string, parent: Context | undefined, read: ReadStyle, warn: Warn) {
  const font: Font = parent ? { ...parent.font } : {
    font: 'Inter', fontSize: 16, color: '#202025', weight: 400, lineHeight: 1.3, align: 'left',
  }
  const heading = tag.startsWith('h') ? [32, 24, 20, 18, 16, 14][Number(tag.slice(1)) - 1] : undefined
  if (heading) font.fontSize = heading
  if (heading || tag === 'strong' || tag === 'b' || tag === 'th') font.weight = 700
  if (tag === 'th') font.align = 'center'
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
    (flex || inlineRow || tag === 'tr' ? 'row' : 'column')
  frame.hidden = attrs.has('hidden') || display === 'none'
  frame.opacity = read('opacity', v => numeric(v, 0, 1)) ?? 1
  const effect = read('box-shadow', shadow)
  if (effect) frame.shadow = effect
  const [rowGap = 0, columnGap = rowGap] = read('gap', v => values(v, 2, part => pixels(part))) ?? []
  const lines = read('row-gap', v => pixels(v)) ?? rowGap
  const across = read('column-gap', v => pixels(v)) ?? columnGap
  frame.gap = frame.layout === 'row' ? across : lines
  if (read('flex-wrap', v => v === 'nowrap' || v === 'wrap' && frame.layout === 'row' ? v : undefined) === 'wrap') {
    frame.wrap = true
    if (lines !== across) frame.rowGap = lines
  }
  const bound = (v: string) => ['none', 'auto', '0', '0px', '100%'].includes(v) ? { px: undefined } : (n => n === undefined ? undefined : { px: n })(pixels(v, 1, 16000))
  for (const [key, field] of [['min-width', 'minW'], ['max-width', 'maxW'], ['min-height', 'minH'], ['max-height', 'maxH']] as const) {
    const px = read(key, bound)?.px
    if (px !== undefined) frame[field] = px
  }
  const padding = { top: 0, right: 0, bottom: 0, left: 0 }
  const [top = 0, right = 0, bottom = 0, left = 0] = read('padding', v => values(v, 4, part => pixels(part))) ?? []
  Object.assign(padding, { top, right, bottom, left })
  const block = read('padding-block', v => values(v, 2, part => pixels(part)))
  if (block) Object.assign(padding, { top: block[0], bottom: block[1] ?? block[0] })
  const inlinePad = read('padding-inline', v => values(v, 2, part => pixels(part)))
  if (inlinePad) Object.assign(padding, { left: inlinePad[0], right: inlinePad[1] ?? inlinePad[0] })
  for (const side of sideKeys) padding[side] = read(`padding-${side}`, v => pixels(v)) ?? padding[side]
  frame.padding = compact(padding)
  function alignment(value: string) {
    const key = value.replace(/^flex-/, '')
    if (key === 'start' || key === 'center' || key === 'end') return key
  }
  const align = read('align-items', v => v === 'stretch' ? v : v === 'baseline' || v === 'first baseline' ? 'baseline' : alignment(v))
  const stretch = align === 'stretch' || (!align && (flex || !inlineRow) && tag !== 'button')
  frame.align = align === 'stretch' ? 'start' : align ?? (tag === 'button' ? 'center' : inlineRow && !flex ? 'baseline' : 'start')
  const cell = tag === 'td' || tag === 'th'
  const middle = (v: string) => v === 'top' || v === 'baseline' ? 'start' : v === 'middle' ? 'center' : v === 'bottom' ? 'end' : undefined
  const vertical = cell ? read('vertical-align', middle) : undefined
  const flow = inlineRow && !flex ? ({ left: 'start', center: 'center', right: 'end' } as const)[font.align] : undefined
  frame.justify = read('justify-content', v => v === 'space-between' ? v : alignment(v)) ?? flow ?? (tag === 'button' || tag === 'input' || cell ? vertical ?? 'center' : 'start')
  const listStyle = (v: string) => {
    const tokens = v.split(/\s+/).filter(token => token !== 'outside' && token !== 'inside')
    if (tokens.length === 1 && (tokens[0] === 'none' || tokens[0] === 'disc' || tokens[0] === 'decimal')) return tokens[0]
  }
  const marker = read('list-style', listStyle) ?? read('list-style-type', listStyle) ??
    (tag === 'ul' ? 'disc' : tag === 'ol' ? 'decimal' : parent?.marker ?? 'disc')
  let table = tag === 'table' ? undefined : parent?.table
  if (tag === 'table') {
    const collapse = read('border-collapse', v => v === 'collapse' || v === 'separate' ? v : undefined) === 'collapse'
    const spacing = read('border-spacing', v => pixels(v)) ?? 2
    const fixed = read('table-layout', v => v === 'fixed' || v === 'auto' ? v : undefined) === 'fixed'
    table = { frame, fixed, spacing: collapse ? 0 : spacing }
  }
  if (table && ['table', 'thead', 'tbody', 'tfoot', 'tr'].includes(tag)) frame.gap = table.spacing
  if (tag === 'table' && table?.spacing) frame.padding = typeof frame.padding === 'number' ? frame.padding + table.spacing : frame.padding

  frame.width = parent?.stretch && parent.frame.layout === 'column' && parent.frame.width !== 'fit' ? 'fill' : 'fit'
  frame.height = parent?.stretch && parent.frame.layout === 'row' && !parent.frame.wrap ? 'fill' : 'fit'
  let image
  if (tag === 'img') {
    const src = attrs.get('src')
    if (src !== 'sunset' && (!src || !/^[0-9a-f]{64}$/.test(src))) {
      throw new Error('Image src must be "sunset" or an uploaded asset digest.')
    }
    image = newImage(src)
    image.fit = read('object-fit', v => v === 'cover' || v === 'contain' ? v : undefined) ?? image.fit
    const spot = read('object-position', focus)
    if (spot && spot !== 'center') image.objectPosition = spot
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
  if (cell && table && frame.width === 'fit') {
    const index = (element.parentNode?.childNodes ?? []).filter(node => 'tagName' in node && (node.tagName === 'td' || node.tagName === 'th')).indexOf(element)
    const width = table.widths?.[index]
    if (width !== undefined) Object.assign(frame, { width: 'fixed', w: width })
    else if (table.frame.width !== 'fit') frame.width = 'fill'
  }
  const grow = read('flex', v => /^1(?: 1 0(?:px|%)?)?$/.test(v) ? 1 : undefined) ?? read('flex-grow', v => numeric(v, 0, 1))
  if (grow && parent) frame[parent.frame.layout === 'row' ? 'width' : 'height'] = 'fill'
  if (read('position', v => ['static', 'relative', 'absolute'].includes(v) ? v : undefined) === 'absolute') {
    frame.position = 'absolute'
    const offset = (v: string): { px?: number } | undefined => v === 'auto' ? {} : (n => n === undefined ? undefined : { px: n })(pixels(v, -1000000, 1000000))
    const [top, right, bottom, left] = (['top', 'right', 'bottom', 'left'] as const).map(key => read(key, offset)?.px)
    frame.x = left ?? 0
    frame.y = top ?? 0
    if (left === undefined && right !== undefined) frame.right = right
    if (top === undefined && bottom !== undefined) frame.bottom = bottom
    for (const [key, both] of [['right', left !== undefined && right !== undefined], ['bottom', top !== undefined && bottom !== undefined]] as const) {
      if (both) warn({ severity: 'dropped', property: key, message: `Kept ${key === 'right' ? 'left' : 'top'} and dropped ${key}; an absolute layer pins to one edge per axis.`,
        suggestion: 'Set width or height in px instead of stretching between both edges.' })
    }
    if (frame.width === 'fill') frame.width = 'fit'
    if (frame.height === 'fill') frame.height = 'fit'
  }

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
  const edges = Object.fromEntries(sideKeys.map(side => [side, { width: 0 } as Edge])) as Record<Side, Edge>
  const setEdge = (side: Side, edge: Partial<Edge> | undefined) => { if (edge) edges[side] = { ...edges[side], ...edge } }
  const whole = read('border', v => edge(v, font.color))
  for (const side of sideKeys) setEdge(side, whole)
  for (const side of sideKeys) setEdge(side, read(`border-${side}`, v => edge(v, font.color)))
  const widths = read('border-width', v => values(v, 4, edgeWidth))
  const shared = read('border-color', v => uniform(values(v, 4, hexColor)))
  const styled = read('border-style', v => uniform(values(v, 4, edgeStyle)))
  for (const [i, side] of sideKeys.entries()) {
    if (widths) edges[side].width = widths[i] ?? widths[0]!
    if (shared) edges[side].color = shared
    if (styled) setEdge(side, styled === 'none' ? { width: 0 } : { style: styled })
    const width = read(`border-${side}-width`, edgeWidth)
    if (width !== undefined) edges[side].width = width
    const color = read(`border-${side}-color`, hexColor)
    if (color) edges[side].color = color
    const style = read(`border-${side}-style`, edgeStyle)
    if (style) setEdge(side, style === 'none' ? { width: 0 } : { style })
  }
  const drawn = sideKeys.map(side => edges[side]).filter(item => item.width > 0)
  const colors = [...new Set(drawn.map(item => item.color ?? font.color))]
  const styles = [...new Set(drawn.map(item => item.style ?? 'solid'))]
  if (colors.length > 1) warn({ severity: 'dropped', property: 'border-color', value: colors.join(' '), message: `Sides use different border colors; used ${colors[0]} on every side.`, suggestion: 'Use one border color, or draw the odd side as a 1px rect inside a free-layout frame.' })
  if (styles.length > 1) warn({ severity: 'dropped', property: 'border-style', value: styles.join(' '), message: `Sides use different border styles; used ${styles[0]} on every side.`, suggestion: 'Use one border style for all sides.' })
  frame.stroke = compact({ top: edges.top.width, right: edges.right.width, bottom: edges.bottom.width, left: edges.left.width })
  frame.border = colors[0] ?? sideKeys.map(side => edges[side].color).find(Boolean) ?? frame.border
  if (styles[0] === 'dashed') frame.borderStyle = 'dashed'
  const corner = (v: string) => {
    if (v === '50%') return Math.min(frame.w / 2, frame.h / 2, 2000)
    const n = pixels(v, 0, 16000)
    if (n !== undefined) return Math.min(n, 2000)
  }
  const [tl = 0, tr = tl, br = tl, bl = tr] = read('border-radius', v => values(v, 4, corner)) ?? []
  const radius = { tl, tr, br, bl }
  for (const [i, key] of cornerKeys.entries()) {
    radius[key] = read(`border-${['top-left', 'top-right', 'bottom-right', 'bottom-left'][i]}-radius`, corner) ?? radius[key]
  }
  frame.radius = compact(radius)
  read('box-sizing', v => v === 'border-box' ? v : undefined)
  if (read('overflow', v => v === 'hidden' || v === 'clip' || v === 'visible' ? v : undefined) === 'visible') frame.clip = false
  read('margin', v => pixels(v) === 0 ? 0 : undefined)
  for (const [key, value] of style) {
    if (/^margin-(?:top|right|bottom|left|block|inline)$/.test(key) && value.split(/\s+/).every(part => pixels(part) === 0)) continue
    const property = key.slice(0, 40)
    const quiet = harmless.has(key) || (key === 'position' && (value === 'relative' || value === 'static'))
    warn({ severity: quiet ? 'ignored' : 'dropped', property, value: value.slice(0, 80), message: `Ignored CSS property ${property}.`,
      suggestion: quiet ? 'It has no effect on the design. Remove it.' : hint(propertyHints, key, `Remove it. ${cssHelp}`) })
  }
  return { frame, font, stretch, name, image, flex, display, marker, table }
}

function runnable(element: Element): boolean {
  if (!inline.has(element.tagName)) return false
  const { frame, flex, display } = styles(element, undefined, false, () => {})
  const plain = !!frame.transparent && ![frame.radius, frame.stroke, frame.padding].some(value => typeof value === 'number' ? value > 0 : Object.values(value).some(n => n > 0)) && !frame.shadow &&
    frame.opacity === 1 && !frame.hidden && frame.width === 'fit' && frame.height === 'fit' && !flex && display !== 'block' && display !== 'inline-block'
  return plain && content(element.childNodes).every(child => typeof child === 'string' || runnable(child))
}

function oneLayerStyle(nodes: (Element | string)[], parent: Context, base = parent.font): boolean {
  return nodes.every(node => {
    if (typeof node === 'string') return true
    const child = styles(node, parent, false, () => {})
    return wholeLayer.every(([key]) => child.font[key] === base[key]) && oneLayerStyle(content(node.childNodes), child, base)
  })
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

export const missingGlyphs = 'Use an icon (create_icon) or a character the font covers.'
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
  const missing = uncoveredCharacters(layer.font, value)
  if (missing.length) warn({ severity: 'dropped', value: missing.join(''), suggestion: missingGlyphs,
    message: `${layer.font} does not bundle ${describeCharacters(missing)}, so each machine draws them with its own fallback font.` })
  if (parent?.stretch && parent.frame.layout === 'column' && (parent.frame.width !== 'fit' || layer.align !== 'left')) layer.width = 'fill'
  return layer
}

const maxWarnings = 100

function listItem(element: Element, { frame, font, marker }: Context, warn: Warn) {
  const siblings = (element.parentNode?.childNodes ?? []).filter(node => 'tagName' in node && node.tagName === 'li')
  const bullet = textLayer(marker === 'decimal' ? `${siblings.indexOf(element) + 1}.` : '\u2022', { frame, font, stretch: false, flex: false, marker }, warn)
  bullet.name = 'Marker'
  const [only] = frame.children
  const body = frame.children.length === 1 && only ? only : { ...newFrame('Content'), layout: frame.layout, gap: frame.gap, align: frame.align,
    justify: frame.justify, transparent: true, width: 'fit', height: 'fit', children: frame.children } satisfies Layer
  if (frame.width !== 'fit') body.width = 'fill'
  frame.children = [bullet, body]
  Object.assign(frame, { layout: 'row', gap: Math.round(font.fontSize / 2), align: 'baseline' })
}

function tableRow(row: Frame, table: Table) {
  table.widths ??= row.children.map(cell => cell.width === 'fixed' ? cell.w : undefined)
}

function formField(element: Element, parent: Context | undefined, warn: Warn) {
  const tag = element.tagName
  const attrs = new Map(element.attrs.map(({ name, value }) => [name, value]))
  const type = tag === 'input' ? (attrs.get('type') ?? 'text').trim().toLowerCase() : 'textarea'
  if (tag === 'input' && !textInputs.has(type)) {
    warn({ severity: 'dropped', attribute: 'type', value: type.slice(0, 40), message: `Skipped <input type="${type.slice(0, 40)}">; only text-like inputs import.`,
      suggestion: 'Draw the control as divs with a border and fill, or use an icon from create_icon.' })
    return
  }
  const context = styles(element, parent, false, warn)
  const { frame, font } = context
  const typed = tag === 'textarea'
    ? element.childNodes.map(node => 'value' in node ? node.value : '').join('').replace(/^\r?\n/, '')
    : (attrs.get('value') ?? '')
  const value = type === 'password' ? '\u2022'.repeat([...typed].length) : typed
  const shown = value || attrs.get('placeholder')?.replace(/[\r\n]+/g, ' ') || ''
  const line = font.fontSize * font.lineHeight
  const sides = (value: number | { top: number, bottom: number }) => typeof value === 'number' ? value * 2 : value.top + value.bottom
  const rows = numeric(attrs.get('rows')?.trim() ?? '2', 1, 100) ?? 2
  if (frame.height === 'fit' && (tag === 'textarea' || !shown)) {
    frame.height = 'fixed'
    frame.h = Math.round((tag === 'textarea' ? rows : 1) * line + sides(frame.padding) + sides(frame.stroke))
  }
  if (!shown) return frame
  const text = textLayer(shown, context, warn)
  text.name = value ? 'Value' : 'Placeholder'
  if (!value) text.color = placeholderColor
  if (tag === 'input') text.maxLines = 1
  frame.children = [text]
  return frame
}

const vectorAttributes = new Set(['xmlns', 'viewbox', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin',
  'aria-hidden', 'focusable', 'role', 'class', 'data-icon', 'data-lucide'])

function iconOf(element: Element) {
  const attrs = new Map(element.attrs.map(({ name, value }) => [name, value.trim()]))
  const requested = attrs.get('data-icon') ?? attrs.get('data-lucide') ??
    (element.tagName === 'svg' ? attrs.get('class')?.split(/\s+/).find(name => name.startsWith('lucide-'))?.slice(7) : undefined)
  return requested === undefined ? undefined : { requested: requested.slice(0, 100), name: iconName(requested), attrs }
}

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
      if (fields.has(tag)) {
        const field = formField(item, parent, warn)
        if (field) {
          site.layer = field
          layers.push(field)
        }
        continue
      }
      const vector = iconOf(item)
      if (vector) {
        if (!vector.name) {
          warn({ severity: 'dropped', value: vector.requested, message: `Skipped unknown icon ${vector.requested}.`, suggestion: 'Use a Lucide name from find_icons, such as arrow-right or ArrowRight.' })
          continue
        }
        const attrs = item.attrs.filter(({ name }) => !vectorAttributes.has(name.toLowerCase()))
        for (const key of ['width', 'height']) {
          if (!vector.attrs.has(key) && !/(^|;)\s*(width|height)\s*:/i.test(vector.attrs.get('style') ?? '')) attrs.push({ name: key, value: '24' })
        }
        const { frame, font, name } = styles({ ...item, attrs }, parent, false, warn)
        const stroke = vector.attrs.get('stroke')?.toLowerCase()
        const layer = newIcon(vector.name, stroke && stroke !== 'currentcolor' ? hexColor(stroke) ?? font.color : font.color)
        const width = numeric(vector.attrs.get('stroke-width') ?? '2', .25, 6)
        if (width === undefined) warn({ severity: 'dropped', attribute: 'stroke-width', value: vector.attrs.get('stroke-width'), message: 'Unsupported stroke-width; used 2.', suggestion: 'Use a number from 0.25 to 6, in the 24-unit icon box.' })
        layer.strokeWidth = width ?? 2
        layer.name = name || `${vector.name} icon`
        Object.assign(layer, { width: frame.width, height: frame.height, w: frame.w, h: frame.h, hidden: frame.hidden, opacity: frame.opacity }, limits(frame), placement(frame))
        if (frame.shadow) layer.shadow = frame.shadow
        site.layer = layer
        layers.push(layer)
        continue
      }
      if (!textTag && !containers.has(tag) && tag !== 'img' && tag !== 'hr') {
        warn({ severity: 'dropped', message: `Skipped unsupported element <${tag.slice(0, 40)}> and its content.`,
          suggestion: hint(elementHints, tag, 'Use div, section, p, span, h1-h6, button, img or hr with inline styles.') })
        continue
      }
      const children = content(item.childNodes)
      const inlineRow = children.length > 1 && children.every(child => typeof child === 'string' || inline.has(child.tagName) || iconOf(child) !== undefined)
      const runs = children.length > 1 && children.every(child => typeof child === 'string' || runnable(child))
      const rich = runs && oneLayerStyle(children, styles(item, parent, false, () => {}))
      const context = styles(item, parent, inlineRow && !rich, warn)
      const { frame, image, name, flex } = context
      const boxed = !frame.transparent || [frame.radius, frame.stroke, frame.padding].some(positive)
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
      } else if (image && frame.transparent && !positive(frame.padding)) {
        layer = image
        if (positive(frame.radius)) image.radius = frame.radius
        if (positive(frame.stroke)) Object.assign(image, { stroke: frame.stroke, border: frame.border }, frame.borderStyle && { borderStyle: frame.borderStyle })
      } else if (textTag && !boxed && !flex && children.length === 1 && typeof first === 'string') {
        let value = first
        if (!inlineFlow || i === 0) value = value.replace(/^ +/, '')
        if (!inlineFlow || i === items.length - 1) value = value.replace(/ +$/, '')
        layer = textLayer(value, context, warn)
        const strut = parent && !parent.flex && inline.has(tag) ? parent.font.fontSize * parent.font.lineHeight : 0
        if (layer.fontSize * layer.lineHeight < strut) layer.lineHeight = Math.round(strut / layer.fontSize * 1000) / 1000
      } else if (rich && !flex && !image) {
        const text = richText(children, context, site)
        if (textTag && !boxed) layer = text
        else {
          frame.children = [text]
          if (tag === 'li' && context.marker !== 'none') listItem(item, context, warn)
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
          if (tag === 'li' && context.marker !== 'none') listItem(item, context, warn)
          if (tag === 'tr' && context.table) tableRow(frame, context.table)
          if (tag === 'table' && context.table && !context.table.fixed && context.table.widths?.includes(undefined)) {
            warn({ severity: 'dropped', property: 'table-layout', value: 'auto', message: 'Columns without a width share the table width equally, as with table-layout:fixed; automatic column sizing is not supported.',
              suggestion: 'Set table-layout:fixed, or give each cell in the first row a px width.' })
          }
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
      Object.assign(layer, limits(frame), placement(frame))
      site.layer = layer
      layers.push(layer)
    }
    return layers
  }
  const layers = convert(content(fragment(html)))
  const owner = (site?: Site): Layer | undefined => site && (site.layer ?? owner(site.parent))
  const warnings = notes.map(({ site, note }): ImportWarning => ({ ...note, element: site.path, layerId: owner(site)?.id }))
  if (!layers.length) {
    throw new Error(['HTML contains no supported content.', ...warnings.slice(0, 3).map(({ element, message, suggestion }) => `${element}: ${message} ${suggestion}`)].join(' '))
  }
  if (omitted) warnings.push({ severity: 'ignored', element: 'fragment', message: `${omitted} more warnings were omitted.`, suggestion: 'Fix the warnings above and import again to see the rest.' })
  return { layers, warnings }
}
