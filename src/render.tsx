import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { exportFrame } from './export'
import { installFonts, loadFaces } from './font-files'
import { measured, pixels } from './geometry'
import { LayerView } from './layers'
import { markup } from './markup'
import type { Layer } from './model'
import './studio.css'

function find(layer: Layer, id: string): Layer | undefined {
  if (layer.id === id) return layer
  if (layer.kind === 'frame') for (const child of layer.children) {
    const hit = find(child, id)
    if (hit) return hit
  }
}

async function renderLayer(layer: Layer, nodeId?: string, name = layer.name) {
  const mount = document.getElementById('frame')
  if (!mount) throw new Error('Missing render target.')
  const root = createRoot(mount)
  flushSync(() => root.render(<LayerView layer={layer} root/>))
  const target = nodeId ? mount.querySelector(`[data-id="${nodeId}"]`) : mount.firstElementChild
  if (!(target instanceof HTMLElement)) throw new Error('Cannot render a hidden layer.')
  await Promise.all([
    loadFaces(target),
    ...Array.from(document.images, image => image.decode()),
  ])
  const source = find(layer, target.dataset.id ?? '')
  if (!source) throw new Error('Missing render target.')
  flushSync(() => root.render(<LayerView layer={measured(source, target)} root/>))
  const frame = mount.firstElementChild
  if (!(frame instanceof HTMLElement)) throw new Error('Missing render target.')
  await Promise.all(Array.from(document.images, image => image.decode()))
  return {
    size: { width: pixels(frame.getBoundingClientRect().width), height: pixels(frame.getBoundingClientRect().height) },
    inspect() {
      const nodes = Array.from(mount.querySelectorAll('[data-id]'))
      const bounds = Object.fromEntries(nodes.map(node => {
        const { x, y, width, height } = node.getBoundingClientRect()
        return [node.getAttribute('data-id'), { x, y, w: width, h: height }]
      }))
      const content = Object.fromEntries(nodes.flatMap(node => node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight
        ? [[node.getAttribute('data-id'), { w: node.scrollWidth, h: node.scrollHeight, clientW: node.clientWidth, clientH: node.clientHeight }]]
        : []))
      return JSON.stringify({ bounds, content })
    },
    html: () => markup(frame),
    zip: () => exportFrame(frame, name, 'zip'),
  }
}

declare global {
  interface Window {
    renderLayer: typeof renderLayer
  }
}

installFonts()
window.renderLayer = renderLayer
