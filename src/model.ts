import { z } from 'zod'
import { fontFamilies } from './fonts.ts'

z.config({ jitless: true })

const number = z.number().min(-1000000).max(1000000)
const size = z.number().min(1).max(16000)
const spacing = z.number().min(0).max(2000)
export const colorPattern = /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i
const color = z.string().regex(colorPattern)
const sizing = z.enum(['fixed', 'fit', 'fill'])
export const decorationLines = ['none', 'underline', 'line-through', 'underline line-through'] as const
export const decorationStyles = ['solid', 'dotted', 'dashed', 'wavy', 'double'] as const
export const textTransforms = ['none', 'uppercase', 'lowercase', 'capitalize'] as const
export const borderStyles = ['solid', 'dashed'] as const
export const sideKeys = ['top', 'right', 'bottom', 'left'] as const
export const cornerKeys = ['tl', 'tr', 'br', 'bl'] as const
export const objectPositions = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'] as const
const sides = z.object({ top: spacing, right: spacing, bottom: spacing, left: spacing })
const corners = z.object({ tl: spacing, tr: spacing, br: spacing, bl: spacing })
export type Sides = z.infer<typeof sides>
export type ObjectPosition = typeof objectPositions[number]
export type Corners = z.infer<typeof corners>
const box = z.object({
  id: z.uuid(), name: z.string().min(1).max(150), hidden: z.boolean(), locked: z.boolean(),
  x: number, y: number, w: size, h: size, width: sizing, height: sizing,
  minW: size.optional(), maxW: size.optional(), minH: size.optional(), maxH: size.optional(),
  opacity: z.number().min(0).max(1),
  shadow: z.object({ x: number, y: number, blur: spacing, spread: number, color, opacity: z.number().min(0).max(1) }).optional(),
  position: z.enum(['flow', 'absolute']).optional(), right: number.optional(), bottom: number.optional(),
})
const surface = box.extend({
  fill: color, border: color, stroke: z.union([spacing, sides]), radius: z.union([spacing, corners]),
  borderStyle: z.enum(borderStyles).optional(),
  transparent: z.boolean().optional(),
  gradient: z.object({ angle: number, from: color, to: color }).optional(),
})
const frame = surface.extend({
  kind: z.literal('frame'), layout: z.enum(['free', 'row', 'column']),
  align: z.enum(['start', 'center', 'end', 'baseline']), gap: spacing, padding: z.union([spacing, sides]),
  justify: z.enum(['start', 'center', 'end', 'space-between']),
  clip: z.boolean().optional(),
  wrap: z.boolean().optional(), rowGap: spacing.optional(),
})
const rect = surface.extend({ kind: z.literal('rect') })
const weight = z.number().min(100).max(1000)
export const runKeys = ['weight', 'italic', 'color', 'decoration', 'font', 'href'] as const
const run = z.object({
  text: z.string().min(1).max(50000), weight: weight.optional(), italic: z.boolean().optional(), color: color.optional(),
  decoration: z.enum(decorationLines).optional(), font: z.enum(fontFamilies).optional(),
  href: z.string().max(2000).regex(/^(?:https?:\/\/[^\s]+|mailto:[^\s]+)$/i).optional(),
})
const text = box.extend({
  kind: z.literal('text'), text: z.string().max(50000), runs: z.array(run).min(1).max(5000).optional(),
  font: z.enum(fontFamilies), weight,
  fontSize: z.number().min(1).max(1000), lineHeight: z.number().min(.5).max(5),
  color, align: z.enum(['left', 'center', 'right']),
  letterSpacing: number.optional(), decoration: z.enum(decorationLines).optional(),
  decorationStyle: z.enum(decorationStyles).optional(), decorationColor: color.optional(),
  decorationThickness: z.number().min(.5).max(100).optional(), underlineOffset: z.number().min(-100).max(100).optional(),
  italic: z.boolean().optional(), textTransform: z.enum(textTransforms).optional(), maxLines: z.int().min(1).max(100).optional(),
})
const image = box.extend({
  kind: z.literal('image'), asset: z.union([z.literal('sunset'), z.string().regex(/^[0-9a-f]{64}$/)]),
  fit: z.enum(['cover', 'contain']), objectPosition: z.enum(objectPositions).optional(),
  radius: z.union([spacing, corners]).optional(), stroke: z.union([spacing, sides]).optional(),
  border: color.optional(), borderStyle: z.enum(borderStyles).optional(),
})

const icon = box.extend({
  kind: z.literal('icon'), icon: z.string().regex(/^[A-Z][A-Za-z0-9]{0,99}$/), color, strokeWidth: z.number().min(.25).max(6),
})

export { frame, rect, text, image, icon }

export function sidesOf(value: number | Sides): Sides {
  return typeof value === 'number' ? { top: value, right: value, bottom: value, left: value } : value
}

export function cornersOf(value: number | Corners): Corners {
  return typeof value === 'number' ? { tl: value, tr: value, br: value, bl: value } : value
}

export function compact<T extends Sides | Corners>(value: T): number | T {
  const values = Object.values(value)
  return values.every(v => v === values[0]) ? values[0]! : value
}

export function colorAlpha(color: string) {
  return color.length === 9 ? parseInt(color.slice(7), 16) / 255 : 1
}

export function withAlpha(color: string, alpha: number) {
  return color.slice(0, 7) + Math.round(colorAlpha(color) * alpha * 255).toString(16).padStart(2, '0')
}

export type Frame = z.infer<typeof frame> & { children: Layer[] }
export type Layer = Frame | z.infer<typeof rect> | z.infer<typeof text> | z.infer<typeof image> | z.infer<typeof icon>
export type Migration = (design: Record<string, unknown>) => Record<string, unknown>
type Stored = Record<string, unknown>

function paddingToSides(layer: Stored): Stored {
  if (layer.kind !== 'frame') return layer
  const { padX, padY, ...rest } = layer
  const children = Array.isArray(rest.children) ? rest.children.map(child => paddingToSides(child as Stored)) : rest.children
  if (typeof padX !== 'number' || typeof padY !== 'number') return { ...rest, children }
  return { ...rest, padding: padX === padY ? padX : { top: padY, right: padX, bottom: padY, left: padX }, children }
}

const richText: Migration = design => design

export const migrations: readonly Migration[] = [
  design => ({ ...design, layers: Array.isArray(design.layers) ? design.layers.map(layer => paddingToSides(layer as Stored)) : design.layers }),
  richText,
]
export const formatVersion = 3

export class NewerFormatError extends Error {
  readonly version: number
  constructor(version: number) {
    super(`This file uses document format ${version}, which is newer than this version of Chitrapothi (format ${formatVersion}). Update Chitrapothi to edit it.`)
    this.version = version
  }
}

const stored = z.looseObject({ version: z.int().min(1) })

export function migrate(input: unknown, steps: readonly Migration[] = migrations) {
  const original = stored.parse(input)
  if (original.version > steps.length + 1) throw new NewerFormatError(original.version)
  let design: Record<string, unknown> = original
  for (let version = original.version; version <= steps.length; version++) {
    design = { ...steps[version - 1]!(design), version: version + 1 }
  }
  return design
}

export function previewDesign(input: unknown): Design {
  return parseDesign({ ...stored.parse(input), version: formatVersion })
}

export type Design = { version: typeof formatVersion; layers: Layer[] }
const layerSchema: z.ZodType<Layer> = z.lazy(() => z.discriminatedUnion('kind', [
  frame.extend({ children: z.array(layerSchema) }), rect, text, image, icon,
]))
const schema = z.object({ version: z.literal(formatVersion), layers: z.array(layerSchema) })
export const maxDepth = 32

export function parseDesign(input: unknown): Design {
  const design = schema.parse(migrate(input))
  const ids = new Set<string>()
  function check(layers: Layer[], depth: number) {
    if (depth > maxDepth) throw new Error('Too many nested frames')
    for (const layer of layers) {
      if (ids.has(layer.id)) throw new Error('Duplicate layer')
      ids.add(layer.id)
      if (layer.kind === 'text' && layer.runs && layer.runs.map(run => run.text).join('') !== layer.text) {
        throw new Error('Text runs must join to the layer text')
      }
      if (layer.kind === 'frame') check(layer.children, depth + 1)
    }
  }
  check(design.layers, 0)
  return design
}

function base(name: string, w: number, h: number): z.infer<typeof box> {
  return { id: crypto.randomUUID(), name, hidden: false, locked: false,
    x: 0, y: 0, w, h, width: 'fixed', height: 'fixed', opacity: 1 }
}
const paint = { fill: '#ffffff', stroke: 0, border: '#c9cad3', radius: 0 }

export function newFrame(name = 'Frame'): Frame {
  return { ...base(name, 420, 540), ...paint, kind: 'frame', layout: 'free',
    align: 'start', justify: 'start', gap: 12, padding: 0, children: [] }
}

export function newText(value = 'Text', fontSize = 20, weight = 400, color = '#202025'): Extract<Layer, { kind: 'text' }> {
  return { ...base('Text', 200, 30), kind: 'text', text: value, font: 'Inter', weight,
    color, fontSize, lineHeight: 1.3, align: 'left', width: 'fit', height: 'fit' }
}

export function newRect(): Layer {
  return { ...base('Rectangle', 144, 100), ...paint, fill: '#dfdfe6', kind: 'rect' }
}

export function newImage(asset: string): Extract<Layer, { kind: 'image' }> {
  return { ...base('Image', 280, 180), kind: 'image', asset, fit: 'cover' }
}

export function newIcon(name = 'Star', color = '#202025'): Extract<Layer, { kind: 'icon' }> {
  return { ...base('Icon', 24, 24), kind: 'icon', icon: name, color, strokeWidth: 2 }
}

export function layerName(layer: Layer) {
  return layer.kind === 'text' && layer.name === 'Text' && layer.text ? layer.text : layer.name
}

export function uniqueNames(names: string[]) {
  const taken = new Set<string>()
  return names.map(name => {
    let unique = name
    for (let n = 2; taken.has(unique.toLowerCase()); n++) unique = `${name} ${n}`
    taken.add(unique.toLowerCase())
    return unique
  })
}

export function fileBase(name: string) {
  return name.slice(0, 100).replace(/[^\p{L}\p{N}\p{M} _.-]/gu, '-').trim().replace(/^[.\s-]+|[.\s-]+$/g, '') || 'Layer'
}

export type Entry = {
  layer: Layer
  parent: Frame | undefined
  siblings: Layer[]
  locked: boolean
  hidden: boolean
  depth: number
}

export function indexDesign(design: Pick<Design, 'layers'>) {
  const result = new Map<string, Entry>()
  function walk(siblings: Layer[], depth: number, parent?: Frame, locked = false, hidden = false) {
    for (const layer of siblings) {
      const entry = { layer, siblings, parent, depth, locked: locked || layer.locked, hidden: hidden || layer.hidden }
      result.set(layer.id, entry)
      if (layer.kind === 'frame') walk(layer.children, depth + 1, layer, entry.locked, entry.hidden)
    }
  }
  walk(design.layers, 0)
  return result
}

export function inFlow(layer: Layer, parent: Frame | undefined) {
  return !!parent && parent.layout !== 'free' && layer.position !== 'absolute'
}

export function shift(layer: Layer, dx: number, dy: number) {
  if (layer.right === undefined) layer.x += dx
  else layer.right -= dx
  if (layer.bottom === undefined) layer.y += dy
  else layer.bottom -= dy
}

function copyLayer(layer: Layer): Layer {
  if (layer.kind !== 'frame') return structuredClone(layer)
  const { children, ...fields } = layer
  return { ...structuredClone(fields), children: [...children] }
}

export type Draft = { design: Design; entries: { get(id: string): Entry | undefined } }

export function draft(design: Design, index: Map<string, Entry>): Draft {
  const layers = [...design.layers]
  const owned = new Map<string, Layer>()
  function own(layer: Layer, container: Layer[]) {
    const known = owned.get(layer.id)
    if (known) return known
    const copy = copyLayer(layer)
    owned.set(layer.id, copy)
    const at = container.indexOf(layer)
    if (at >= 0) container[at] = copy
    return copy
  }
  function ownAll(layer: Layer) {
    if (layer.kind === 'frame') for (const child of layer.children) ownAll(own(child, layer.children))
  }
  return {
    design: { ...design, layers },
    entries: {
      get(id) {
        const entry = index.get(id)
        if (!entry) return
        const path: Layer[] = []
        for (let at: Entry | undefined = entry; at; at = at.parent && index.get(at.parent.id)) path.unshift(at.layer)
        let parent: Frame | undefined
        let layer: Layer | undefined
        for (const item of path) {
          layer = own(item, parent ? parent.children : layers)
          if (item !== entry.layer && layer.kind === 'frame') parent = layer
        }
        if (!layer) return
        ownAll(layer)
        return { ...entry, layer, parent, siblings: parent ? parent.children : layers }
      },
    },
  }
}

export function reuse(next: Design, previous: Design, known?: Map<string, Entry>): Design {
  const layers = reuseLayers(next.layers, previous.layers, known)
  return layers === previous.layers ? previous : { ...next, layers }
}

function reuseLayers(next: Layer[], previous: Layer[], known?: Map<string, Entry>): Layer[] {
  let before: Map<string, Layer> | undefined
  const layers = next.map((layer, i) => {
    const old = previous[i]?.id === layer.id ? previous[i]
      : (before ??= new Map(previous.map(item => [item.id, item]))).get(layer.id) ?? known?.get(layer.id)?.layer
    return old ? reuseLayer(layer, old, known) : layer
  })
  return layers.length === previous.length && layers.every((layer, i) => layer === previous[i]) ? previous : layers
}

function reuseLayer(next: Layer, previous: Layer, known?: Map<string, Entry>): Layer {
  if (next === previous) return previous
  if (next.kind === 'frame' && previous.kind === 'frame') next.children = reuseLayers(next.children, previous.children, known)
  const a: Record<string, unknown> = next
  const b: Record<string, unknown> = previous
  for (const key in a) {
    const value = a[key]
    if (value !== b[key] && (key === 'children' || typeof value !== 'object' || JSON.stringify(value) !== JSON.stringify(b[key]))) return next
  }
  for (const key in b) if (!(key in a) && b[key] !== undefined) return next
  return previous
}

export function duplicate(source: Layer) {
  const copy = structuredClone(source)
  for (const { layer } of indexDesign({ layers: [copy] }).values()) layer.id = crypto.randomUUID()
  shift(copy, 24, 24)
  copy.name = `${source.name.slice(0, 145)} copy`
  return copy
}
