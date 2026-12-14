import { useCallback, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { bounds, planeBox, type Camera, type Point } from './geometry'

export type SetCamera = Dispatch<SetStateAction<Camera>>
export type ZoomAt = (zoom: number | ((current: number) => number), point?: Point) => void

export const minZoom = .05
export const maxZoom = 8
export const clampZoom = (zoom: number, fallback = 1) => Number.isFinite(zoom) ? Math.min(maxZoom, Math.max(minZoom, zoom)) : fallback

export function useCamera(plane: RefObject<HTMLDivElement | null>) {
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, zoom: 1 })
  const { zoom } = camera

  function fit(ids: string[], max = 1) {
    const el = plane.current
    const area = el?.parentElement
    if (!el || !area) return
    const boxes = ids.flatMap(id => planeBox(id, el, zoom) ?? [])
    const { x, y, w, h } = boxes.length ? bounds(boxes) : { x: 0, y: 0, w: 0, h: 0 }
    const next = clampZoom(Math.min(max, (area.clientWidth - 100) / Math.max(w, 1), (area.clientHeight - 154) / Math.max(h, 1)), zoom)
    setCamera({ zoom: next, x: Math.round((area.clientWidth - w * next) / 2 - x * next),
      y: Math.round((area.clientHeight - h * next) / 2 - y * next - 14) })
  }

  const zoomAt = useCallback<ZoomAt>((requested, pos) => {
    const area = plane.current?.parentElement
    if (!area) return
    const { x, y } = pos ?? { x: area.clientWidth / 2, y: area.clientHeight / 2 }
    setCamera(current => {
      const next = clampZoom(typeof requested === 'function' ? requested(current.zoom) : requested, current.zoom)
      return { zoom: next, x: x - (x - current.x) * next / current.zoom, y: y - (y - current.y) * next / current.zoom }
    })
  }, [plane])

  return { camera, setCamera, zoomAt, fit }
}
