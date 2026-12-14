import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import cover from './cover.svg?no-inline'
import { exportFrame } from './export'
import { LayerView } from './layers'
import type { Layer } from './model'
import './studio.css'

async function renderLayer(layer: Layer, nodeId?: string) {
  const mount = document.getElementById('frame')
  if (!mount) throw new Error('Missing render target.')
  const root = createRoot(mount)
  flushSync(() => root.render(<LayerView layer={layer} root/>))
  const target = nodeId ? mount.querySelector(`[data-id="${nodeId}"]`) : mount.firstElementChild
  if (!(target instanceof HTMLElement)) throw new Error('Cannot render a hidden layer.')
  await Promise.all([
    ...Array.from(document.fonts, font => font.load()),
    ...Array.from(document.images, image => image.decode()),
  ])
  const frame = target
  if (frame.parentElement !== mount) {
    const size = frame.getBoundingClientRect()
    Object.assign(frame.style, {
      position: 'relative', left: '0', top: '0', width: `${size.width}px`, height: `${size.height}px`,
    })
    mount.replaceChildren(frame)
  }
  return {
    size: { width: frame.offsetWidth, height: frame.offsetHeight },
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
    html() {
      for (const image of document.images) {
        if (image.src.startsWith('data:')) image.src = cover
      }
      return frame.outerHTML
    },
    zip: () => exportFrame(frame, layer.name, 'zip'),
  }
}

declare global {
  interface Window {
    renderLayer: typeof renderLayer
  }
}

window.renderLayer = renderLayer
