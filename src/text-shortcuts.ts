import { fitWeight } from './fonts'
import type { Layer } from './model'

type Text = Extract<Layer, { kind: 'text' }>
type Shortcut = { name: string; code: string; key: string; shift?: boolean; alt?: boolean; apply: (texts: Text[]) => (layer: Text) => void }

const lines = (layer: Text) => new Set(layer.decoration?.split(' ').filter(line => line !== 'none'))

function toggleLine(line: 'underline' | 'line-through') {
  return (texts: Text[]) => {
    const on = texts.every(text => lines(text).has(line))
    return (layer: Text) => {
      const next = lines(layer)
      if (on) next.delete(line)
      else next.add(line)
      layer.decoration = next.size === 2 ? 'underline line-through' : next.has('underline') ? 'underline' : next.has('line-through') ? 'line-through' : 'none'
    }
  }
}

const resize = (delta: number) => () => (layer: Text) => { layer.fontSize = Math.min(1000, Math.max(1, layer.fontSize + delta)) }
const align = (value: Text['align']) => () => (layer: Text) => { layer.align = value }

export const textShortcuts: Shortcut[] = [
  { name: 'Bold', code: 'KeyB', key: 'B', apply: texts => {
    const bold = texts.every(text => text.weight >= 600)
    return layer => { layer.weight = fitWeight(layer.font, bold ? 400 : 700) }
  } },
  { name: 'Italic', code: 'KeyI', key: 'I', apply: texts => {
    const italic = texts.every(text => text.italic)
    return layer => { layer.italic = !italic }
  } },
  { name: 'Underline', code: 'KeyU', key: 'U', apply: toggleLine('underline') },
  { name: 'Strikethrough', code: 'KeyX', key: 'X', shift: true, apply: toggleLine('line-through') },
  { name: 'Larger', code: 'Period', key: '>', shift: true, apply: resize(1) },
  { name: 'Smaller', code: 'Comma', key: '<', shift: true, apply: resize(-1) },
  { name: 'Align left', code: 'KeyL', key: 'L', alt: true, apply: align('left') },
  { name: 'Align center', code: 'KeyT', key: 'T', alt: true, apply: align('center') },
  { name: 'Align right', code: 'KeyR', key: 'R', alt: true, apply: align('right') },
]

export function textShortcut(event: KeyboardEvent) {
  if (!(event.metaKey || event.ctrlKey)) return
  return textShortcuts.find(item => item.code === event.code && !!item.shift === event.shiftKey && !!item.alt === event.altKey)
}

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

export function shortcutHint(...names: string[]) {
  return names.map(name => {
    const item = textShortcuts.find(entry => entry.name === name)
    if (!item) throw new Error(`Unknown shortcut ${name}`)
    return mac ? `⌘${item.alt ? '⌥' : ''}${item.shift ? '⇧' : ''}${item.key}` : `Ctrl+${item.alt ? 'Alt+' : ''}${item.shift ? 'Shift+' : ''}${item.key}`
  }).join(' / ')
}
