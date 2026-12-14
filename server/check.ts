import { colorAlpha, indexDesign, inFlow, sidesOf, type Entry, type Frame, type Layer, type Sides } from '../src/model.ts'
import type { z } from 'zod'
import { describeCharacters, uncoveredCharacters } from './coverage.ts'
import type { operationsSchema } from './operations.ts'

type Box = { x: number; y: number; w: number; h: number }
type Content = { w: number; h: number; clientW: number; clientH: number }
export type Measured = { bounds: Record<string, Box>; content?: Record<string, Content> }
type Operation = z.infer<typeof operationsSchema>[number]
type Props = Extract<Operation, { op: 'update' }>['props']
export type Rule = 'text-overflow' | 'text-clipped' | 'clipped' | 'fixed-height-overflow' | 'zero-size' | 'hidden'
  | 'low-contrast' | 'missing-glyphs' | 'overlap' | 'fractional' | 'default-name'
export type Finding = { rule: Rule; layerId: string; name: string; message: string; fix?: Operation }

const tolerance = .5
const defaultName = /^((?:frame|rectangle|image|text|layer|group|html fragment)(?: copy)*(?: \d+)?|(?:div|span|section|article|header|footer|main|nav|aside|ul|ol|li|p|a|button|figure|label|form|strong|b))$/i
const tagName = /^[a-z0-9]+$/
const isDefaultName = (name: string) => defaultName.test(name) && (/^(frame|rectangle|image|text|layer|group|html fragment)/i.test(name) || tagName.test(name))

function update(id: string, props: Props): Operation {
  return { op: 'update', id, props }
}

const round = (value: number) => Math.round(value)
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max))
const contains = (outer: Box, inner: Box) => inner.x >= outer.x - tolerance && inner.y >= outer.y - tolerance &&
  inner.x + inner.w <= outer.x + outer.w + tolerance && inner.y + inner.h <= outer.y + outer.h + tolerance
const intersection = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))

function inset(box: Box, by: Sides): Box {
  return { x: box.x + by.left, y: box.y + by.top, w: Math.max(0, box.w - by.left - by.right), h: Math.max(0, box.h - by.top - by.bottom) }
}

type Rgb = [number, number, number]
const rgb = (hex: string): Rgb => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) as Rgb
const hex = (color: Rgb) => `#${color.map(c => Math.round(c).toString(16).padStart(2, '0')).join('')}`
const mix = (below: Rgb, above: Rgb, alpha: number): Rgb => below.map((c, i) => c + ((above[i] ?? 0) - c) * alpha) as Rgb

function luminance(color: Rgb) {
  const [r = 0, g = 0, b = 0] = color.map(c => {
    const v = c / 255
    return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4
  })
  return .2126 * r + .7152 * g + .0722 * b
}

export function contrast(a: Rgb, b: Rgb) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return ((light ?? 0) + .05) / ((dark ?? 0) + .05)
}

function usesSize(layer: Layer, parent: Frame | undefined, axis: 'width' | 'height') {
  const auto = layer.kind === 'text' || (layer.kind === 'frame' && layer.layout !== 'free')
  return !(layer[axis] === 'fit' && auto) && !(layer[axis] === 'fill' && inFlow(layer, parent))
}

function firstText(layer: Layer): string | undefined {
  if (layer.kind === 'text') return layer.text.trim() || undefined
  if (layer.kind === 'frame') for (const child of layer.children) {
    const found = firstText(child)
    if (found) return found
  }
}

function suggestedName(layer: Layer, parent: Frame | undefined) {
  if (layer.kind === 'text') return layer.text.trim().slice(0, 60) || undefined
  if (layer.kind === 'rect' && (layer.h <= 2 || layer.w <= 2)) return 'Divider'
  const label = layer.kind === 'frame' ? firstText(layer)?.slice(0, 40) : undefined
  const noun = layer.kind === 'frame' ? 'group' : layer.kind === 'rect' ? 'background' : layer.kind
  if (label) return `${label} ${noun}`
  return parent && !isDefaultName(parent.name) ? `${parent.name.slice(0, 100)} ${noun}` : undefined
}

export function checkLayers(root: Layer, scopeId: string, measured: Measured): Finding[] {
  const index = indexDesign({ layers: [root] })
  const scope = index.get(scopeId)
  if (!scope) throw new Error('Layer not found. Read get_tree for current IDs.')
  const inScope = new Set(indexDesign({ layers: [scope.layer] }).keys())
  const order = [...index.values()]
  const findings: Finding[] = []
  const flagged = new Map<string, Set<Rule>>()
  const report = (entry: Entry, rule: Rule, message: string, fix?: Operation) => {
    if (!inScope.has(entry.layer.id)) return
    findings.push({ rule, layerId: entry.layer.id, name: entry.layer.name, message, ...(fix && { fix }) })
    flagged.set(entry.layer.id, (flagged.get(entry.layer.id) ?? new Set()).add(rule))
  }
  const has = (id: string | undefined, ...rules: Rule[]) => !!id && rules.some(rule => flagged.get(id)?.has(rule))
  const box = (id: string) => measured.bounds[id]
  const alpha = (entry: Entry) => {
    let value = entry.layer.opacity
    for (let parent = entry.parent; parent; parent = index.get(parent.id)?.parent) value *= parent.opacity
    return value
  }

  for (const entry of order) {
    const { layer, parent } = entry
    if (entry.hidden) {
      if (layer.hidden && !(parent && index.get(parent.id)?.hidden)) {
        report(entry, 'hidden', 'Hidden layers are left out of screenshots and exports. Delete it, or set hidden:false if it belongs in the design.', { op: 'delete', id: layer.id })
      }
      continue
    }
    if (layer.kind === 'text') {
      const uncovered = (layer.runs ?? [{ text: layer.text }]).map(run => ({ font: run.font ?? layer.font, chars: uncoveredCharacters(run.font ?? layer.font, run.text) }))
      const missing = [...new Set(uncovered.flatMap(run => run.chars))]
      const font = uncovered.find(run => run.chars.length)?.font ?? layer.font
      const kept = layer.text.replace(/[^\n]/gu, char => missing.includes(char) ? '' : char).replace(/[ \t]{2,}/g, ' ').replace(/^[ \t]+|[ \t]+$/gm, '')
      if (missing.length) report(entry, 'missing-glyphs', `${font} does not bundle ${describeCharacters(missing)}, so each machine draws them with its own fallback font and the text changes width. Use an icon (create_icon) or a character the font covers.`,
        kept.trim() ? update(layer.id, { text: kept }) : undefined)
    }

    const b = box(layer.id)
    if (!b) continue
    const content = measured.content?.[layer.id]

    if (b.w < tolerance || b.h < tolerance) {
      const empty = (layer.kind === 'text' && !layer.text.trim()) || (layer.kind === 'frame' && layer.children.length === 0)
      const axis = b.w < tolerance ? 'width' : 'height'
      report(entry, 'zero-size', `Renders ${round(b.w)}×${round(b.h)} px, so it is invisible.${empty ? ' It has no content.' : ` Its ${axis} is ${layer[axis]}; give it a fixed size or content.`}`,
        empty ? { op: 'delete', id: layer.id } : update(layer.id, axis === 'width' ? { width: 'fixed', w: layer.w } : { height: 'fixed', h: layer.h }))
    }

    if (layer.kind === 'text' && layer.height !== 'fit' && content && content.h > content.clientH + 1) {
      report(entry, 'text-overflow', `Text needs ${content.h} px but its fixed height is ${content.clientH} px, so lines spill out of the layer.`, update(layer.id, { height: 'fit' }))
    }

    if (layer.kind === 'frame' && layer.layout !== 'free' && layer.height === 'fixed' && content && content.h > content.clientH + 1) {
      report(entry, 'fixed-height-overflow', `Content is ${content.h} px tall but the frame is fixed at ${content.clientH} px, so the bottom is cut off.`, update(layer.id, { height: 'fit' }))
    }

    if (parent && parent.clip !== false && !has(parent.id, 'fixed-height-overflow', 'zero-size')) {
      const parentBox = box(parent.id)
      const clip = parentBox && inset(parentBox, sidesOf(parent.stroke))
      if (clip && !(b.w < tolerance || b.h < tolerance) && !contains(clip, b)) {
        const horizontal = b.x < clip.x - tolerance || b.x + b.w > clip.x + clip.w + tolerance
        const vertical = b.y < clip.y - tolerance || b.y + b.h > clip.y + clip.h + tolerance
        let fix: Operation | undefined
        if (!inFlow(layer, parent)) {
          const props: Props = {}
          if (layer.position === 'absolute') fix = update(parent.id, { clip: false })
          else if (layer.right === undefined && layer.bottom === undefined) {
            if (horizontal) {
              const x = clamp(layer.x, 0, clip.w - Math.min(b.w, clip.w))
              if (x !== layer.x) props.x = round(x)
              if (b.w > clip.w - x + tolerance) Object.assign(props, layer.kind === 'text' ? { width: 'fixed', w: round(clip.w - x), height: 'fit' } : { width: 'fixed', w: round(clip.w - x) })
            }
            if (vertical) {
              const y = clamp(layer.y, 0, clip.h - Math.min(b.h, clip.h))
              if (y !== layer.y) props.y = round(y)
              if (b.h > clip.h - y + tolerance && layer.kind !== 'text') Object.assign(props, { height: 'fixed', h: round(clip.h - y) })
            }
          }
          if (Object.keys(props).length) fix = update(layer.id, props)
        } else if (vertical && parent.height !== 'fit') {
          fix = update(parent.id, { height: 'fit' })
        } else if (horizontal) {
          fix = layer.width !== 'fill' ? update(layer.id, { width: 'fill' }) : parent.width !== 'fit' ? update(parent.id, { width: 'fit' }) : undefined
        }
        const side = [horizontal && 'horizontally', vertical && 'vertically'].filter(Boolean).join(' and ')
        const where = `"${parent.name}" (${parent.layout} layout)`
        if (layer.kind === 'text') report(entry, 'text-clipped', `Text extends ${side} past ${where} and is cut off.`, fix)
        else report(entry, 'clipped', `Layer extends ${side} past ${where}, which clips its children.`, fix)
      }
    }

    if (layer.kind === 'text' && layer.text.trim()) {
      const center = { x: b.x + b.w / 2, y: b.y + b.h / 2 }
      const position = order.indexOf(entry)
      let backgrounds: Rgb[] | undefined = [[255, 255, 255]]
      let backdrop = 'the canvas'
      for (const below of order.slice(0, position)) {
        const under = below.layer
        const area = box(under.id)
        if (below.hidden || !area || center.x < area.x || center.y < area.y || center.x > area.x + area.w || center.y > area.y + area.h) continue
        const opacity = alpha(below)
        if (under.kind === 'image') {
          backgrounds = undefined
          continue
        }
        if (under.kind === 'text' || under.kind === 'icon' || under.transparent) continue
        const colors = under.gradient ? [under.gradient.from, under.gradient.to] : [under.fill]
        if (!backgrounds && colors.some(fill => colorAlpha(fill) * opacity < 1)) continue
        backgrounds = (backgrounds ?? [[255, 255, 255]]).flatMap(color => colors.map(fill => mix(color, rgb(fill), colorAlpha(fill) * opacity))).slice(0, 16)
        backdrop = `"${under.name}"`
      }
      if (backgrounds) {
        const opacity = alpha(entry)
        const ratio = (color: Rgb, alpha = opacity) => Math.min(...(backgrounds ?? []).map(bg => contrast(mix(bg, color, alpha), bg)))
        const ranges = (layer.runs ?? [{ text: layer.text }]).filter(run => run.text.trim()).map(run => {
          const weight = run.weight ?? layer.weight
          const large = layer.fontSize >= 24 || (layer.fontSize >= 18.66 && weight >= 700)
          const needed = large ? 3 : 4.5
          const color = run.color ?? layer.color
          return { run, color, large, needed, actual: ratio(rgb(color), opacity * colorAlpha(color)) }
        })
        const worst = ranges.filter(range => range.actual < range.needed).sort((a, b) => a.actual / a.needed - b.actual / b.needed)[0]
        if (worst) {
          const { run, color: current, large, needed, actual } = worst
          const average = luminance(backgrounds.reduce((sum, c) => mix(sum, c, 1 / backgrounds!.length), backgrounds[0] ?? [255, 255, 255]))
          const target: Rgb = average > .179 ? [0, 0, 0] : [255, 255, 255]
          let fix: Operation | undefined
          for (let step = colorAlpha(current) < 1 ? 0 : 1; step <= 20; step++) {
            const color = hex(mix(rgb(current), target, step / 20))
            if (ratio(rgb(color)) >= needed) {
              fix = run.color && layer.runs
                ? update(layer.id, { runs: layer.runs.map(item => item.color === run.color ? { ...item, color } : item) })
                : update(layer.id, { color })
              break
            }
          }
          const where = run.color && layer.runs ? `"${run.text.trim().slice(0, 40)}" has contrast` : 'Contrast is'
          report(entry, 'low-contrast', `${where} ${actual.toFixed(2)}:1 on ${backdrop}; ${large ? 'large' : 'body'} text needs ${needed}:1.`, fix)
        }
      }
    }

    if (layer.kind === 'frame' && layer.layout === 'free') {
      const children = layer.children.filter(child => !child.hidden && box(child.id))
      for (const [i, first] of children.entries()) {
        for (const second of children.slice(i + 1)) {
          const a = box(first.id)!
          const c = box(second.id)!
          if (intersection(a, c) <= tolerance) continue
          const nested = contains(a, c) || contains(c, a)
          if (nested && !(first.kind === 'text' && second.kind === 'text')) continue
          const entrySecond = index.get(second.id)
          if (!entrySecond || has(second.id, 'overlap')) continue
          report(entrySecond, 'overlap', `Overlaps "${first.name}" in free layout. Move it, or use a row or column layout so siblings cannot collide.`,
            update(second.id, { y: round(first.y + a.h + 8) }))
        }
      }
    }

    const geometry: Props = {}
    if (!inFlow(layer, parent)) {
      if (parent && !Number.isInteger(layer.x)) geometry.x = round(layer.x)
      if (parent && !Number.isInteger(layer.y)) geometry.y = round(layer.y)
    }
    if (usesSize(layer, parent, 'width') && !Number.isInteger(layer.w)) geometry.w = Math.max(1, round(layer.w))
    if (usesSize(layer, parent, 'height') && !Number.isInteger(layer.h)) geometry.h = Math.max(1, round(layer.h))
    if (Object.keys(geometry).length) {
      report(entry, 'fractional', `Position or size is at fractional pixels (${Object.keys(geometry).map(key => `${key} ${layer[key as 'x' | 'y' | 'w' | 'h']}`).join(', ')}), which renders blurry edges.`, update(layer.id, geometry))
    }

    if (isDefaultName(layer.name) && !(layer.kind === 'text' && layer.name === 'Text')) {
      const name = suggestedName(layer, parent)
      report(entry, 'default-name', `"${layer.name}" is a default name. Name the layer for its role, such as Header, Card or Primary button.`, name ? update(layer.id, { name }) : undefined)
    }
  }
  return findings
}
