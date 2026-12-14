import { inFlow, sidesOf, type Layer, type Frame, type Entry } from './model'

export type Point = { x: number; y: number }
export type Box = Point & { w: number; h: number }
export type Camera = Point & { zoom: number }
export type Axis = 'x' | 'y'
export type Guide = { axis: Axis; at: number }

export const pixels = (size: number) => Math.ceil(size - .01)

export function measured(layer: Layer, node: HTMLElement, zoom = 1): Layer {
  const { width, height } = node.getBoundingClientRect()
  const unscaled = (size: number) => Math.round(size / zoom * 64) / 64
  return { ...layer, w: unscaled(width), h: unscaled(height), width: 'fixed', height: 'fixed' }
}

export function bounds(boxes: Box[]): Box {
  const x = Math.min(...boxes.map(b => b.x))
  const y = Math.min(...boxes.map(b => b.y))
  const right = Math.max(...boxes.map(b => b.x + b.w))
  const bottom = Math.max(...boxes.map(b => b.y + b.h))
  return { x, y, w: right - x, h: bottom - y }
}

export function snap(box: Box, siblings: Box[], zoom: number) {
  const guides: Guide[] = []
  const offset = { x: 0, y: 0 }
  for (const axis of ['x', 'y'] as const) {
    const size = axis === 'x' ? 'w' : 'h'
    let distance = 5 / zoom
    let at: number | undefined
    for (const sibling of siblings) {
      for (const factor of [0, .5, 1]) {
        const target = sibling[axis] + sibling[size] * factor
        for (const anchor of [0, .5, 1]) {
          const delta = target - box[axis] - box[size] * anchor
          if (Math.abs(delta) < distance) {
            offset[axis] = delta
            distance = Math.abs(delta)
            at = target
          }
        }
      }
    }
    if (at !== undefined) guides.push({ axis, at })
  }
  return { guides, offset }
}

export function planeBox(id: string, plane: HTMLElement, zoom: number): Box | undefined {
  const node = plane.querySelector(`[data-id="${id}"]`)
  if (!node) return
  const origin = plane.getBoundingClientRect()
  const rect = node.getBoundingClientRect()
  return {
    x: (rect.left - origin.left) / zoom, y: (rect.top - origin.top) / zoom,
    w: rect.width / zoom, h: rect.height / zoom,
  }
}

export function origin(parent: Frame | undefined, plane: HTMLElement, zoom: number) {
  const at = parent && planeBox(parent.id, plane, zoom)
  if (!at || !parent) return { x: 0, y: 0 }
  const stroke = sidesOf(parent.stroke)
  return { x: at.x + stroke.left, y: at.y + stroke.top }
}

export function free(entry: Entry) {
  return !inFlow(entry.layer, entry.parent)
}

export function size(value: number) {
  return Math.max(1, Math.min(16000, Math.round(value)))
}

export function limit(layer: Layer, axis: 'w' | 'h', value: number) {
  const [min, max] = axis === 'w' ? [layer.minW, layer.maxW] : [layer.minH, layer.maxH]
  return Math.max(min ?? 0, Math.min(max ?? Infinity, value))
}

export function resize(layer: Layer, initial: Box, from: Box, to: Box, canMove: boolean) {
  const sx = from.w ? to.w / from.w : 1
  const sy = from.h ? to.h / from.h : 1
  if (sx !== 1) {
    layer.width = 'fixed'
    layer.w = size(limit(layer, 'w', initial.w * sx))
  }
  if (sy !== 1) {
    layer.height = 'fixed'
    layer.h = size(limit(layer, 'h', initial.h * sy))
  }
  if (canMove) {
    const dx = Math.round(to.x - from.x + (initial.x - from.x) * (sx - 1))
    const dy = Math.round(to.y - from.y + (initial.y - from.y) * (sy - 1))
    if (layer.right === undefined) layer.x += dx
    else layer.right -= dx + (sx !== 1 ? Math.round(layer.w - initial.w) : 0)
    if (layer.bottom === undefined) layer.y += dy
    else layer.bottom -= dy + (sy !== 1 ? Math.round(layer.h - initial.h) : 0)
  }
}
