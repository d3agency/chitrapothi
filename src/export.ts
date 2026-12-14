import lucideLicense from '../node_modules/lucide-react/LICENSE?raw'
import { strToU8, zipSync } from 'fflate'
import { embeddedFonts, fontLicenses, usedFaces } from './font-files'
import { pixels } from './geometry'
import { fileBase, uniqueNames } from './model'

const styles = `
* { box-sizing: border-box; }
body { margin: 0; font-family: Inter, sans-serif; }
`

const tags = new Set([
  'div', 'span', 'br', 'img', 'section', 'article', 'main', 'header', 'footer',
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 'b', 'i', 'a',
])

const svgTags = new Set(['svg', 'g', 'path', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'rect'])
const svgAttributes = new Set(['viewBox', 'width', 'height', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin',
  'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'points', 'aria-hidden'])

function snapshot(frame: HTMLElement) {
  const doc = document.implementation.createHTMLDocument()
  const images = new Map<string, HTMLImageElement[]>()

  function vector(element: SVGElement): SVGElement {
    if (!svgTags.has(element.localName)) throw new Error('Unsupported vector element in this layer.')
    const node = doc.createElementNS('http://www.w3.org/2000/svg', element.localName)
    for (const { name, value } of element.attributes) if (svgAttributes.has(name) && !/url\s*\(/i.test(value)) node.setAttribute(name, value)
    if (element.style.cssText && !/url\s*\(/i.test(element.style.cssText)) node.setAttribute('style', element.style.cssText)
    for (const child of element.children) if (child instanceof SVGElement) node.append(vector(child))
    return node
  }

  function copy(element: HTMLElement): HTMLElement {
    if (!tags.has(element.localName)) throw new Error('Unsupported element in this layer.')
    const node = doc.createElement(element.localName)
    const id = element.getAttribute('data-id')
    if (id !== null) node.setAttribute('data-id', id)
    const href = element.getAttribute('href')
    if (node instanceof HTMLAnchorElement && href && /^(?:https?:|mailto:)/i.test(href)) node.setAttribute('href', href)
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
      else if (child instanceof SVGElement) node.append(vector(child))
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
  const faces = usedFaces(root)
  const files: Record<string, Uint8Array> = {
    'images/Lucide-LICENSE.txt': strToU8(lucideLicense),
    'fonts/fonts.css': strToU8(await embeddedFonts(faces, dataUrl)),
  }
  for (const [path, license] of Object.entries(await fontLicenses(faces))) files[path] = strToU8(license)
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
  return files
}

async function rasterize({ root, width, height, images }: Frame, scale: number) {
  await Promise.all(Array.from(images, async ([src, nodes]) => {
    const data = await dataUrl((await loadImage(src)).blob)
    for (const node of nodes) node.src = data
  }))
  const fonts = await embeddedFonts(usedFaces(root), dataUrl)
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

type Format = 'zip' | 'png' | 'png2x'
export type ExportItem = { node: HTMLElement; name: string; transparent?: boolean }

const suffix = (format: Format) => format === 'zip' ? '.zip' : format === 'png2x' ? '@2x.png' : '.png'
const zip = (files: Record<string, Uint8Array>) => new Blob([new Uint8Array(zipSync(files, { level: 0 }))], { type: 'application/zip' })

async function render({ node, name, transparent = false }: ExportItem, format: Format) {
  const copy = snapshot(node)
  const scale = format === 'png2x' ? 2 : 1
  if (format !== 'zip' && copy.width * copy.height * scale * scale > 32_000_000) {
    throw new Error(`${name.slice(0, 60)} exceeds 32 megapixels as a PNG. Reduce the layer size or scale.`)
  }
  if (format !== 'zip' && transparent) {
    copy.root.style.backgroundColor = 'transparent'
    copy.root.style.backgroundImage = 'none'
  }
  return format === 'zip' ? archive(copy, name) : rasterize(copy, scale)
}

function download(file: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30_000)
}

export async function exportFrame(frame: HTMLElement, name: string, format: Format, { transparent = false } = {}): Promise<void> {
  const file = await render({ node: frame, name, transparent }, format)
  download(file instanceof Blob ? file : zip(file), fileBase(name) + suffix(format))
}

export async function exportLayers(items: ExportItem[], archive: string, format: Format): Promise<void> {
  const files: Record<string, Uint8Array> = {}
  const names = uniqueNames(items.map(item => fileBase(item.name)))
  for (const [index, item] of items.entries()) {
    const file = await render(item, format)
    const base = names[index] ?? 'Layer'
    if (file instanceof Blob) files[base + suffix(format)] = new Uint8Array(await file.arrayBuffer())
    else for (const [path, data] of Object.entries(file)) files[`${base}/${path}`] = data
  }
  download(zip(files), `${fileBase(archive)}.zip`)
}
