import { z } from 'zod'
import { fitWeight } from '../src/fonts.ts'
import { iconName } from '../src/icons.ts'
import {
  inFlow, duplicate, frame, icon, image, indexDesign, maxDepth, newFrame, newIcon, newImage, newRect, newText,
  parseDesign, rect, text, type Design, type Entry, type Layer,
} from '../src/model.ts'
import { retext, setRuns, type Run, type Text } from '../src/rich-text.ts'

const maxCreated = 1000
const maxBytes = 8 * 1024 * 1024
const shadow = frame.shape.shadow.unwrap().strict().optional()
const gradient = frame.shape.gradient.unwrap().strict().optional()
const fields = {
  frame: frame.omit({ kind: true, id: true }).partial().strict().extend({ shadow, gradient }),
  rect: rect.omit({ kind: true, id: true }).partial().strict().extend({ shadow, gradient }),
  text: text.omit({ kind: true, id: true }).partial().strict().extend({ shadow }),
  image: image.omit({ kind: true, id: true }).partial().strict().extend({ shadow }),
  icon: icon.omit({ kind: true, id: true }).partial().strict().extend({
    shadow, icon: z.string().max(100).transform((value, context) => iconName(value) ?? (context.addIssue(`Unknown icon ${value}. Use find_icons.`), z.NEVER)).optional(),
  }),
}
const spec = z.discriminatedUnion('kind', [
  fields.frame.extend({ kind: frame.shape.kind, children: z.unknown().optional() }),
  fields.rect.extend({ kind: rect.shape.kind }),
  fields.text.extend({ kind: text.shape.kind }),
  fields.image.extend({ kind: image.shape.kind }),
  fields.icon.extend({ kind: icon.shape.kind }),
])

export type OperationWarning = {
  severity: 'ignored', layerId: string, property: 'weight', value: number, message: string, suggestion: string
}
const weightHint = 'Use a weight inside the family range listed under fonts in get_design_guide.'

function clampWeight(layer: Text, warnings: OperationWarning[]) {
  const fit = (font: Text['font'], value: number) => fitWeight(font, value, message =>
    warnings.push({ severity: 'ignored', layerId: layer.id, property: 'weight', value, message, suggestion: weightHint }))
  layer.weight = fit(layer.font, layer.weight)
  for (const run of layer.runs ?? []) if (run.weight !== undefined) run.weight = fit(run.font ?? layer.font, run.weight)
}

function writeText(layer: Text, text: string | undefined, runs: Run[] | null | undefined) {
  if (runs === null) delete layer.runs
  if (!runs) {
    if (text !== undefined) retext(layer, text)
    return
  }
  const joined = runs.map(run => run.text).join('')
  if (text !== undefined && text !== joined) throw new Error('runs must join to exactly the text; send runs alone to set both')
  setRuns(layer, runs)
}

export function buildLayers(input: unknown, warnings: OperationWarning[] = []): Layer[] {
  let remaining = maxCreated
  let bytes = maxBytes
  function build(value: unknown, depth: number): Layer[] {
    if (depth > maxDepth) throw new Error(`At most ${maxDepth} nested frames`)
    if (!Array.isArray(value)) throw new Error('Expected an array of layers')
    remaining -= value.length
    if (remaining < 0) throw new Error(`At most ${maxCreated} new layers`)
    return Array.from(value, (raw: unknown): Layer => {
      const layer = spec.parse(raw)
      switch (layer.kind) {
        case 'frame':
          return { ...newFrame(), ...layer, children: build(layer.children === undefined ? [] : layer.children, depth + 1) }
        case 'rect':
          return Object.assign(newRect(), layer)
        case 'image':
          return { ...newImage('sunset'), ...layer }
        case 'icon':
          return { ...newIcon(), ...layer }
        case 'text':
          bytes -= Buffer.byteLength(layer.text ?? '') + Buffer.byteLength(JSON.stringify(layer.runs ?? []))
          if (bytes < 0) throw new Error('Too much text; limit is 8 MiB')
          const { text: value, runs, ...rest } = layer
          const text: Text = {
            ...newText(), width: layer.w === undefined ? 'fit' as const : 'fixed' as const,
            height: layer.h === undefined ? 'fit' as const : 'fixed' as const, ...rest,
          }
          writeText(text, value, runs)
          clampWeight(text, warnings)
          return text
      }
    })
  }
  return build(input, 0)
}

const layers = z.array(z.unknown()).min(1).max(maxCreated).describe(
  'Each layer requires kind: frame, rect, text, image or icon. IDs are generated. Other fields are optional, as in update.props. ' +
  'All: name, hidden, locked, x, y, w, h (px), width, height (fixed/fit/fill), minW, maxW, minH, maxH (px limits; null clears), opacity (0–1), shadow. ' +
  'Children of row/column frames: position (flow/absolute); absolute ones use x, y from the parent\'s padding box. Absolute and free-layout children: right, bottom (px, replace x or y; null clears). ' +
  'Frames and rects: fill, border, stroke (px, or {top,right,bottom,left}), borderStyle (solid/dashed), radius (px, or {tl,tr,br,bl}), transparent, gradient. Colors: #rrggbb or #rrggbbaa (alpha). ' +
  'Frames: layout (free/row/column), clip (default true; false shows overflow such as shadows and badges), gap, wrap (rows only: children flow onto new lines), rowGap (space between wrapped lines; default gap), padding (px, or {top,right,bottom,left}), align (start/center/end/baseline), justify, children (same layer array). ' +
  'Text: text, color, font (bundled family name, see get_design_guide), fontSize, weight, lineHeight, letterSpacing, align (left/center/right), decoration (none/underline/line-through/"underline line-through"), ' +
  'decorationStyle (solid/dotted/dashed/wavy/double), decorationColor, decorationThickness and underlineOffset (px; omit for auto), ' +
  'italic (boolean; only fonts with italic in get_design_guide slant), textTransform (none/uppercase/lowercase/capitalize), maxLines (1-100, clamps with an ellipsis), ' +
  'runs (styled ranges [{text, weight?, italic?, color?, decoration?, font?, href?}] that join to the text; send runs without text to set both). ' +
  'Image: asset (sunset or uploaded hash), fit (cover/contain), objectPosition (center, top, bottom-right and the other 9-point positions; null clears), and radius, stroke, border and borderStyle as on frames (round avatar: radius half the size). ' +
  'Icon: icon (Lucide name from find_icons), color, strokeWidth (0.25-6, default 2 in a 24 unit box); size with w and h (default 24). ' +
  'Example: [{"kind":"frame","layout":"column","padding":24,"children":[{"kind":"text","text":"Title","weight":700}]}]',
)
const props = z.strictObject({
  ...fields.frame.shape, ...fields.rect.shape, ...fields.text.shape, ...fields.image.shape, ...fields.icon.shape,
  align: z.union([frame.shape.align, text.shape.align]).optional(),
  shadow: shadow.nullable(), gradient: gradient.nullable(),
  decorationStyle: text.shape.decorationStyle.nullable(), decorationColor: text.shape.decorationColor.nullable(),
  decorationThickness: text.shape.decorationThickness.nullable(), underlineOffset: text.shape.underlineOffset.nullable(),
  maxLines: text.shape.maxLines.nullable(), borderStyle: frame.shape.borderStyle.nullable(), runs: text.shape.runs.nullable(),
  minW: frame.shape.minW.nullable(), maxW: frame.shape.maxW.nullable(), minH: frame.shape.minH.nullable(), maxH: frame.shape.maxH.nullable(),
  rowGap: frame.shape.rowGap.nullable(),
  objectPosition: image.shape.objectPosition.nullable(),
  position: frame.shape.position.nullable(), right: frame.shape.right.nullable(), bottom: frame.shape.bottom.nullable(),
}).refine(value => Object.keys(value).length > 0, 'Supply at least one property')
  .describe('Only properties of the target kind. Set shadow, gradient, maxLines, borderStyle, runs, objectPosition, position, right, bottom, a min/max size, rowGap or a decoration style field to null to clear it. Setting text alone keeps runs on unchanged text. Unlock with {"locked":false} alone.')
const id = z.uuid()
const position = {
  parentId: z.union([id, z.literal('root')]).optional().describe('Frame ID or "root". Defaults to the current parent, or root for insert.'),
  index: z.int().nonnegative().optional().describe('Zero-based destination index, after removal for moves.'),
}
const placement = {
  ...position,
  x: frame.shape.x.optional(), y: frame.shape.y.optional(),
}
const ids = z.array(id).max(maxCreated).refine(values => new Set(values).size === values.length, 'Select distinct layers')
export const operationsSchema = z.array(z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('insert'), ...position, layers }).describe('Append unless index is set.'),
  z.strictObject({ op: z.literal('update'), id, props }),
  z.strictObject({ op: z.literal('move'), id, ...placement }).describe('Keep local x/y and order unless specified. Append when reparenting.'),
  z.strictObject({ op: z.literal('duplicate'), id, ...placement }).describe('Copy a subtree after the original, or append in another parent.'),
  z.strictObject({ op: z.literal('delete'), id }),
  z.strictObject({ op: z.literal('replace'), id, layers }).describe('Replace a subtree in place with new layers and IDs.'),
  z.strictObject({ op: z.literal('align'), ids: ids.min(2), align: z.enum(['left', 'center', 'right', 'top', 'middle', 'bottom']) }),
  z.strictObject({ op: z.literal('distribute'), ids: ids.min(3), axis: z.enum(['x', 'y']) }),
])).min(1).max(100).describe(
  `Atomic, ordered edits. Up to ${maxCreated} new layers including descendants and copies. ` +
  'Positions are local to the parent. Row/column frames position children by index. Align and distribute fixed-size siblings in free layout.',
)
type Operation = z.infer<typeof operationsSchema>[number]

function arrange(op: Extract<Operation, { op: 'align' | 'distribute' }>, entries: Entry[]) {
  const parent = entries[0]?.parent
  if (entries.some(e => e.parent !== parent || inFlow(e.layer, parent))) {
    throw new Error('Select siblings in a free layout, or absolute children of one frame')
  }
  const axis = op.op === 'distribute' ? op.axis : ['left', 'center', 'right'].includes(op.align) ? 'x' : 'y'
  const size = axis === 'x' ? 'w' : 'h'
  const layers = entries.map(entry => entry.layer)
  if (layers.some(layer => layer[axis === 'x' ? 'right' : 'bottom'] !== undefined)) {
    throw new Error(`Clear ${axis === 'x' ? 'right' : 'bottom'} (set it to null) before aligning along ${axis}`)
  }
  if (layers.some(layer => layer[axis === 'x' ? 'width' : 'height'] !== 'fixed')) {
    throw new Error('Use fixed sizes along the chosen axis')
  }
  const start = Math.min(...layers.map(layer => layer[axis]))
  const end = Math.max(...layers.map(layer => layer[axis] + layer[size]))
  if (op.op === 'align') {
    const factor = ['left', 'top'].includes(op.align) ? 0 : ['right', 'bottom'].includes(op.align) ? 1 : .5
    for (const layer of layers) layer[axis] = start + factor * (end - start - layer[size])
  } else {
    const gap = (end - start - layers.reduce((total, layer) => total + layer[size], 0)) / (layers.length - 1)
    let cursor = start
    for (const layer of layers.sort((a, b) => a[axis] - b[axis])) {
      layer[axis] = cursor
      cursor += layer[size] + gap
    }
  }
}

export function applyOperations(design: Design, operations: z.infer<typeof operationsSchema>) {
  const document = structuredClone(design)
  const created: string[] = []
  const changed = new Set<string>()
  const warnings: OperationWarning[] = []
  let bytes = maxBytes
  for (const [i, op] of operations.entries()) {
    const entries = indexDesign(document)
    function editable(id: string, unlock = false) {
      const entry = entries.get(id)
      if (!entry) throw new Error(`Unknown layer ${id}`)
      if (entry.locked && (!unlock || (entry.parent && entries.get(entry.parent.id)?.locked))) {
        throw new Error(`Layer ${id} or its parent is locked`)
      }
      return entry
    }
    function place(layers: Layer[], parentId?: string, index?: number) {
      const subtree = indexDesign({ layers })
      let siblings = document.layers
      if (parentId && parentId !== 'root') {
        if (subtree.has(parentId)) throw new Error('Cannot move a layer into itself or a descendant')
        const { layer, depth } = editable(parentId)
        if (layer.kind !== 'frame') throw new Error(`Parent ${parentId} must be a frame`)
        for (const child of subtree.values()) {
          const level = child.depth + depth + 1
          if (level > maxDepth || (level === maxDepth && child.layer.kind === 'frame')) {
            throw new Error(`At most ${maxDepth} nested frames`)
          }
        }
        siblings = layer.children
        changed.add(parentId)
      }
      if (op.op !== 'move') {
        if (created.length + subtree.size > maxCreated) throw new Error(`At most ${maxCreated} new layers per batch`)
        bytes -= Buffer.byteLength(JSON.stringify(layers))
        if (bytes < 0) throw new Error('New layers exceed 8 MiB')
        created.push(...subtree.keys())
      }
      const at = index ?? siblings.length
      if (at > siblings.length) throw new Error(`Index ${at} exceeds destination length ${siblings.length}`)
      siblings.splice(at, 0, ...layers)
    }
    try {
      if (op.op === 'insert') {
        place(buildLayers(op.layers, warnings), op.parentId, op.index)
        continue
      }
      if (op.op === 'align' || op.op === 'distribute') {
        arrange(op, op.ids.map(id => editable(id)))
        for (const id of op.ids) changed.add(id)
        continue
      }
      const unlock = op.op === 'update' && op.props.locked === false && Object.keys(op.props).length === 1
      const { layer, siblings, parent } = editable(op.id, unlock)
      if (op.op === 'update') {
        const patch = Object.fromEntries(Object.entries(op.props).map(([key, value]) => [key, value ?? undefined]))
        const { text, runs, ...rest } = fields[layer.kind].parse(patch) as Partial<Text>
        Object.assign(layer, rest)
        if (layer.kind === 'text') {
          writeText(layer, text, op.props.runs === null ? null : runs)
          clampWeight(layer, warnings)
        }
        changed.add(layer.id)
        continue
      }
      const index = siblings.indexOf(layer)
      if (op.op === 'delete' || op.op === 'replace') {
        siblings.splice(index, 1)
        for (const id of indexDesign({ layers: [layer] }).keys()) changed.add(id)
        if (parent) changed.add(parent.id)
        if (op.op === 'replace') place(buildLayers(op.layers, warnings), parent?.id, index)
        continue
      }
      const parentId = op.parentId ?? parent?.id
      const sameParent = parentId === parent?.id || (!parent && parentId === 'root')
      const item = op.op === 'move' ? layer : duplicate(layer)
      if (op.op === 'duplicate' && !parent && sameParent && item.kind === 'frame') {
        item.x = layer.x + layer.w + 64
        item.y = layer.y
      }
      if (op.x !== undefined) item.x = op.x
      if (op.y !== undefined) item.y = op.y
      if (op.op === 'move') {
        siblings.splice(index, 1)
        changed.add(layer.id)
        if (parent) changed.add(parent.id)
      }
      const position = op.op === 'move' ? index : index + 1
      place([item], parentId, op.index ?? (sameParent ? position : undefined))
    } catch (error) {
      throw new Error(`Operation ${i + 1} (${op.op}): ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  if (Buffer.byteLength(JSON.stringify(document)) > maxBytes) throw new Error('Design exceeds 8 MiB')
  return { document: parseDesign(document), created, changed: [...changed], warnings }
}
