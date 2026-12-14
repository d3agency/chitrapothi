import { useState, type RefObject } from 'react'
import { bounds, planeBox, type Camera, type Point } from './geometry'

export function useCamera(plane: RefObject<HTMLDivElement | null>) {
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, zoom: 1 })
  const { zoom } = camera

  function fit(ids: string[], max = 1) {
    const el = plane.current
    const area = el?.parentElement
    if (!el || !area) return
    const boxes = ids.flatMap(id => planeBox(id, el, zoom) ?? [])
    const { x, y, w, h } = boxes.length ? bounds(boxes) : { x: 0, y: 0, w: 0, h: 0 }
    const next = Math.max(.05, Math.min(max, (area.clientWidth - 100) / Math.max(w, 1), (area.clientHeight - 154) / Math.max(h, 1)))
    setCamera({ zoom: next, x: Math.round((area.clientWidth - w * next) / 2 - x * next),
      y: Math.round((area.clientHeight - h * next) / 2 - y * next - 14) })
  }

  function zoomAt(requested: number, pos?: Point) {
    const area = plane.current?.parentElement
    if (!area) return
    const next = Math.min(8, Math.max(.05, requested))
    const { x, y } = pos ?? { x: area.clientWidth / 2, y: area.clientHeight / 2 }
    setCamera({ zoom: next, x: x - (x - camera.x) * next / zoom, y: y - (y - camera.y) * next / zoom })
  }

  return { camera, setCamera, zoomAt, fit }
}
