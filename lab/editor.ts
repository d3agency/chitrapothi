import './card.css'
import { sample, exportPage } from './card'
import { icon } from './icons'

function element(selector: string, parent: ParentNode = document) {
  const el = parent.querySelector(selector)
  if (!(el instanceof HTMLElement)) throw new Error(`Missing ${selector}`)
  return el
}

const viewport = element('#viewport')
const bounds = element('#bounds')
const stack = element('#stack')
function controls() {
  const scene = element('#scene')
  const scale = element('#scale')
  const width = element('#width')
  const range = element('#range')
  const resetDialog = element('#reset-dialog')
  if (!(scene instanceof HTMLSelectElement && scale instanceof HTMLSelectElement &&
    width instanceof HTMLInputElement && range instanceof HTMLInputElement &&
    resetDialog instanceof HTMLDialogElement)) throw new Error('Invalid editor controls')
  return { scene, scale, width, range, resetDialog }
}

const { scene, scale, width, range, resetDialog } = controls()

let zoom = 1
let card: HTMLElement
let selected: HTMLElement
let preview: HTMLIFrameElement | undefined
const rows = new Map<HTMLElement, HTMLButtonElement>()

function layerIcon(layer: HTMLElement) {
  if (layer === card) return icon('frame')
  if (layer instanceof HTMLImageElement) return icon('image')
  if (layer.matches('li,.price')) return icon('row')
  if (layer.children.length) return icon('column')
  return icon(layer.matches('.cta,[aria-hidden]') ? 'box' : 'text')
}

function layerTree(layer: HTMLElement, level: number) {
  const branch = document.createElement('div')
  const line = document.createElement('div')
  const children = document.createElement('div')
  line.className = 'line'
  line.style.paddingLeft = `${6 + level * 15}px`
  if (layer.children.length) {
    const toggle = document.createElement('button')
    toggle.innerHTML = icon('arrow')
    toggle.setAttribute('aria-label', `Toggle ${layer.dataset.layer}`)
    children.hidden = level >= 2
    toggle.setAttribute('aria-expanded', String(!children.hidden))
    toggle.onclick = () => {
      children.hidden = !children.hidden
      toggle.setAttribute('aria-expanded', String(!children.hidden))
    }
    line.append(toggle)
    for (const child of layer.children) {
      if (child instanceof HTMLElement) children.append(layerTree(child, level + 1))
    }
  }
  const button = document.createElement('button')
  button.innerHTML = layerIcon(layer)
  button.append(layer.dataset.layer ?? '')
  button.onclick = () => select(layer)
  rows.set(layer, button)
  line.append(button)
  branch.append(line, children)
  return branch
}

function showProperties() {
  rows.clear()
  element('#tree').replaceChildren(layerTree(card, 0))
  const panel = element('#fields')
  panel.replaceChildren()
  for (const target of card.querySelectorAll<HTMLElement>('h1, p')) {
    const label = document.createElement('label')
    const input = document.createElement('textarea')
    input.rows = target.matches('h1') ? 1 : 2
    input.value = target.textContent
    input.onfocus = () => select(target)
    input.oninput = () => { target.textContent = input.value }
    label.append(target.dataset.layer ?? '', input)
    panel.append(label)
    target.ondblclick = () => {
      target.contentEditable = 'plaintext-only'
      target.focus()
      window.getSelection()?.selectAllChildren(target)
    }
    target.oninput = () => { input.value = target.innerText }
    target.onkeydown = e => {
      if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey && !e.isComposing)) {
        e.preventDefault()
        target.blur()
      }
    }
    target.onblur = () => {
      target.removeAttribute('contenteditable')
      target.textContent = input.value
    }
  }
}

function select(layer: HTMLElement) {
  if (selected) {
    delete selected.dataset.selected
    rows.get(selected)?.setAttribute('aria-pressed', 'false')
  }
  selected = layer
  selected.dataset.selected = ''
  const row = rows.get(layer)
  row?.setAttribute('aria-pressed', 'true')
  for (let node = row?.parentElement; node && node.id !== 'tree'; node = node.parentElement) {
    if (node.hidden) {
      node.hidden = false
      node.previousElementSibling?.querySelector('button')?.setAttribute('aria-expanded', 'true')
    }
  }
}

function refreshSize() {
  const height = card.getBoundingClientRect().height / zoom
  card.parentElement?.style.setProperty('--card-height', `${height}px`)
  element('#height').textContent = String(Math.round(height))
  element('.size', card.parentElement ?? stack).textContent = `${card.offsetWidth} × ${Math.round(height)}`
  const box = stack.getBoundingClientRect()
  bounds.style.width = `${box.width}px`
  bounds.style.height = `${box.height}px`
}

const observer = new ResizeObserver(refreshSize)
observer.observe(stack)

function resize(value: number) {
  const pixels = Math.max(Number(width.min), Math.min(Number(width.max), Math.round(value)))
  width.value = range.value = String(pixels)
  card.style.width = `${pixels}px`
  for (const button of document.querySelectorAll<HTMLElement>('[data-width]')) {
    button.setAttribute('aria-pressed', String(button.dataset.width === width.value))
  }
}

function setZoom(value: number) {
  const center = (viewport.scrollTop + viewport.clientHeight / 2) / zoom
  zoom = value
  scale.querySelector('[data-fit]')?.remove()
  const label = `${Math.round(zoom * 100)}%`
  if (![...scale.options].some(o => o.value === label)) {
    const option = new Option(label)
    option.dataset.fit = ''
    scale.add(option)
  }
  scale.value = label
  stack.style.transform = `scale(${zoom})`
  stack.style.setProperty('--unit', `${1 / zoom}px`)
  refreshSize()
  viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth) / 2
  viewport.scrollTop = scene.value === 'single' ? 0 : center * zoom - viewport.clientHeight / 2
  element('#in').toggleAttribute('disabled', zoom >= 2)
  element('#out').toggleAttribute('disabled', zoom <= .5)
}

function mount() {
  stack.replaceChildren()
  const large = scene.value !== 'single'
  stack.classList.toggle('visible', scene.value === 'visible')
  const count = large ? 20 : 1
  for (let i = 1; i <= count; i++) {
    const frame = document.createElement('div')
    frame.className = 'frame'
    const body = sample(large)
    body.style.width = '420px'
    body.dataset.layer = large ? `Pricing card ${i}` : 'Pricing card'
    frame.innerHTML = `<div class="caption">${icon('frame')}${body.dataset.layer}</div>
      <div class="outline"><span class="size"></span></div>`
    frame.append(body)
    for (const side of ['left', 'right']) {
      const grip = document.createElement('div')
      grip.className = `grip ${side}`
      grip.title = 'Drag to resize'
      grip.onpointerdown = start => {
        if (start.button !== 0) return
        start.preventDefault()
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
        activate(body)
        select(body)
        const original = body.offsetWidth
        const direction = side === 'left' ? -1 : 1
        grip.setPointerCapture(start.pointerId)
        grip.onpointermove = move => {
          resize(original + direction * (move.clientX - start.clientX) * 2 / zoom)
        }
        grip.onlostpointercapture = () => { grip.onpointermove = null }
      }
      frame.append(grip)
    }
    body.onpointerdown = event => {
      const target = event.target
      if (!(target instanceof HTMLElement)) return
      activate(body)
      select(target)
    }
    const slot = document.createElement('div')
    slot.className = 'slot'
    slot.append(frame)
    stack.append(slot)
    if (i === 1) activate(body)
  }
  select(card)
  setZoom(1)
  viewport.scrollTop = 0
}

function activate(body: HTMLElement) {
  if (body === card) return
  if (card) observer.unobserve(card)
  card = body
  observer.observe(card)
  showProperties()
  resize(card.offsetWidth)
  refreshSize()
}

function showPreview(open: boolean) {
  preview?.remove()
  preview = undefined
  document.body.classList.remove('preview')
  element('#preview').setAttribute('aria-pressed', String(open))
  element('#canvas').setAttribute('aria-pressed', String(!open))
  if (open) {
    preview = document.createElement('iframe')
    preview.title = 'Export preview'
    preview.setAttribute('sandbox', '')
    preview.width = String(card.offsetWidth)
    preview.height = String(Math.ceil(card.getBoundingClientRect().height / zoom))
    preview.srcdoc = exportPage(card)
    element('#stage').append(preview)
    document.body.classList.add('preview')
  }
}

element('#reset').onclick = () => {
  resetDialog.returnValue = ''
  resetDialog.showModal()
}
resetDialog.onclose = () => {
  if (resetDialog.returnValue !== 'reset') return
  showPreview(false)
  mount()
}
element('#preview').onclick = () => showPreview(true)
element('#canvas').onclick = () => showPreview(false)
element('#export').onclick = () => {
  const url = URL.createObjectURL(new Blob([exportPage(card)], { type: 'text/html' }))
  const link = document.createElement('a')
  link.download = 'pricing-card.html'
  link.href = url
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
width.onchange = () => resize(Number.isFinite(width.valueAsNumber) ? width.valueAsNumber : card.offsetWidth)
range.oninput = () => resize(range.valueAsNumber)
for (const button of document.querySelectorAll<HTMLElement>('[data-width]')) {
  button.onclick = () => resize(Number(button.dataset.width))
}
scale.onchange = () => setZoom(parseInt(scale.value) / 100)
element('#out').onclick = () => setZoom(Math.max(.5, zoom - .25))
element('#in').onclick = () => setZoom(Math.min(2, zoom + .25))
element('#fit').onclick = () => {
  const factor = Math.min((viewport.clientWidth - 80) / card.offsetWidth, (viewport.clientHeight - 150) / card.offsetHeight)
  setZoom(Math.max(.1, Math.floor(Math.min(2, factor) * 100) / 100))
  card.scrollIntoView({ block: 'center', inline: 'center' })
}
scene.onchange = mount
mount()
