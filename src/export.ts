import inter from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?inline'
import interLicense from '@fontsource-variable/inter/LICENSE?raw'
import lora from '@fontsource-variable/lora/files/lora-latin-wght-normal.woff2?inline'
import loraLicense from '@fontsource-variable/lora/LICENSE?raw'
import lucideLicense from '../node_modules/lucide-react/LICENSE?raw'
import { strToU8, zipSync } from 'fflate'
import { pixels } from './geometry'

const fonts = `
@font-face { font-family: Inter; font-weight: 100 900; src: url("${inter}") format("woff2"); }
@font-face { font-family: Lora; font-weight: 400 700; src: url("${lora}") format("woff2"); }
`

const styles = `
* { box-sizing: border-box; }
body { margin: 0; font-family: Inter, sans-serif; }
`

const tags = new Set([
  'div', 'span', 'br', 'img', 'section', 'article', 'main', 'header', 'footer',
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 'b', 'i',
])

function snapshot(frame: HTMLElement) {
  const doc = document.implementation.createHTMLDocument()
  const images = new Map<string, HTMLImageElement[]>()

  function copy(element: HTMLElement): HTMLElement {
    if (!tags.has(element.localName)) throw new Error('Unsupported element in this layer.')
    const node = doc.createElement(element.localName)
    const id = element.getAttribute('data-id')
    if (id !== null) node.setAttribute('data-id', id)
    const css = element.style.cssText
    if (/(?:url|image|image-set|src)\s*\(|\\/i.test(css)) {
      throw new Error('Use image layers instead of CSS image URLs to export this layer.')
    }
    node.style.cssText = css
    if (node instanceof HTMLImageElement && element instanceof HTMLImageElement) {
      node.alt = element.alt
      const src = element.src
      const copies = images.get(src) ?? []
      copies.push(node)
      images.set(src, copies)
    }
    for (const child of element.childNodes) {
      if (child instanceof Text) node.append(child.data)
      else if (child instanceof HTMLElement) node.append(copy(child))
    }
    return node
  }

  const root = copy(frame)
  const { width, height } = frame.getBoundingClientRect()
  if (!width || !height) throw new Error('Cannot export an empty layer.')
  root.style.width = `${width}px`
  root.style.height = `${height}px`
  return { root, width, height, images }
}

function encodePng(image: HTMLImageElement): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Unable to create a canvas for this layer.')
  context.drawImage(image, 0, 0)
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Unable to encode PNG.')), 'image/png')
  })
}

async function loadImage(src: string) {
  const url = new URL(src)
  if (url.protocol !== 'data:' && (url.origin !== location.origin || !url.pathname.startsWith('/api/assets/'))) {
    throw new Error('Only uploaded images can be exported.')
  }
  const response = await fetch(url, { redirect: 'error' })
  if (!response.ok) throw new Error(`Unable to load an image (${response.status}).`)
  const blob = await response.blob()
  const mime = blob.type.split(';')[0]
  if (mime && /^image\/(png|jpeg|webp|gif|avif)$/.test(mime)) {
    return { blob, extension: mime.slice(6) }
  }
  if (mime !== 'image/svg+xml') throw new Error('Unsupported image format.')
  const image = new Image()
  image.src = URL.createObjectURL(blob)
  try {
    await image.decode()
    return { blob: await encodePng(image), extension: 'png' }
  } finally {
    URL.revokeObjectURL(image.src)
  }
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(reader.error)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

type Frame = ReturnType<typeof snapshot>

function indent(node: HTMLElement, depth = 1) {
  if (!node.children.length || node.children.length !== node.childNodes.length) return
  const children = Array.from(node.children).filter(child => child instanceof HTMLElement)
  const layout = ['flex', 'inline-flex', 'grid', 'inline-grid'].includes(node.style.display)
  if (!layout && children.some(child => child.style.position !== 'absolute')) return
  for (const child of children) {
    indent(child, depth + 1)
    child.before('\n' + '  '.repeat(depth + 1))
  }
  node.append('\n' + '  '.repeat(depth))
}

async function archive({ root, images }: Frame, name: string) {
  const files: Record<string, Uint8Array> = {
    'images/Lucide-LICENSE.txt': strToU8(lucideLicense),
    'fonts/fonts.css': strToU8(fonts),
    'fonts/Inter-LICENSE.txt': strToU8(interLicense),
    'fonts/Lora-LICENSE.txt': strToU8(loraLicense),
  }
  await Promise.all(Array.from(images, async ([src, nodes], index) => {
    const { blob, extension } = await loadImage(src)
    const path = `images/image-${index + 1}.${extension}`
    files[path] = new Uint8Array(await blob.arrayBuffer())
    for (const node of nodes) node.src = path
  }))
  const title = root.ownerDocument.createElement('title')
  title.textContent = name
  indent(root)
  files['index.html'] = strToU8(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'self' file: 'unsafe-inline'; font-src data:">
  ${title.outerHTML}
  <link rel="stylesheet" href="fonts/fonts.css">
  <style>${styles}</style>
</head>
<body>
  ${root.outerHTML}
</body>
</html>
`)
  return new Blob([new Uint8Array(zipSync(files, { level: 0 }))], { type: 'application/zip' })
}

async function rasterize({ root, width, height, images }: Frame, scale: number) {
  await Promise.all(Array.from(images, async ([src, nodes]) => {
    const data = await dataUrl((await loadImage(src)).blob)
    for (const node of nodes) node.src = data
  }))
  const markup = new XMLSerializer().serializeToString(root)
  const w = pixels(width)
  const h = pixels(height)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w * scale}" height="${h * scale}" viewBox="0 0 ${w} ${h}">
    <foreignObject width="100%" height="100%">
      <body xmlns="http://www.w3.org/1999/xhtml"><style>${fonts}${styles}</style>${markup}</body>
    </foreignObject>
  </svg>`
  const image = new Image()
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  await image.decode()
  return encodePng(image)
}

export async function exportFrame(frame: HTMLElement, name: string, format: 'zip' | 'png' | 'png2x', { transparent = false } = {}): Promise<void> {
  const copy = snapshot(frame)
  const scale = format === 'png2x' ? 2 : 1
  if (format !== 'zip' && copy.width * copy.height * scale * scale > 32_000_000) {
    throw new Error('This PNG exceeds 32 megapixels. Reduce the layer size or scale.')
  }
  if (format !== 'zip' && transparent) {
    copy.root.style.backgroundColor = 'transparent'
    copy.root.style.backgroundImage = 'none'
  }
  const file = format === 'zip' ? await archive(copy, name) : await rasterize(copy, scale)
  const base = name.replace(/[^\p{L}\p{N}\p{M} _.-]/gu, '-').trim().replace(/^[.\s-]+|[.\s-]+$/g, '') || 'Layer'
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = base + (format === 'zip' ? '.zip' : format === 'png2x' ? '@2x.png' : '.png')
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30_000)
}
