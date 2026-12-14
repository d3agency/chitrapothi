import { fitWeight } from './fonts'
import { look, looks, restyle, runsOf, setRuns, type Look, type Run, type RunStyle, type Text } from './rich-text'

type Mark = { on: (look: Look) => boolean; set: (on: boolean, look: Look) => RunStyle }
type Shortcut = { name: string; code: string; key: string; shift?: boolean; alt?: boolean; mark?: Mark; apply: (texts: Text[]) => (layer: Text) => void }

const lines = (look: Look) => new Set(look.decoration?.split(' ').filter(line => line !== 'none'))

function line(name: 'underline' | 'line-through'): Mark {
  return {
    on: look => lines(look).has(name),
    set: (on, look) => {
      const next = lines(look)
      if (on) next.add(name)
      else next.delete(name)
      return { decoration: next.size === 2 ? 'underline line-through' : next.has('underline') ? 'underline' : next.has('line-through') ? 'line-through' : 'none' }
    },
  }
}

const marks = {
  bold: { on: look => look.weight >= 600, set: (on, look) => ({ weight: fitWeight(look.font, on ? 700 : 400) }) },
  italic: { on: look => !!look.italic, set: on => ({ italic: on }) },
  underline: line('underline'),
  strike: line('line-through'),
} satisfies Record<string, Mark>

function whole(mark: Mark) {
  return (texts: Text[]) => {
    const on = texts.every(text => looks(text).every(mark.on))
    return (layer: Text) => {
      const patch = mark.set(!on, look(layer, {}))
      Object.assign(layer, patch)
      setRuns(layer, runsOf(layer).map(run => {
        const next: Run = { ...run }
        for (const key of Object.keys(patch) as (keyof RunStyle)[]) delete next[key]
        return next
      }))
    }
  }
}

export function markRange(mark: Mark, layer: Text, from: number, to: number, runs = runsOf(layer)) {
  const on = looks(layer, from, to, runs).every(mark.on)
  restyle(layer, from, to, (_, current) => mark.set(!on, current), runs)
}

const resize = (delta: number) => () => (layer: Text) => { layer.fontSize = Math.min(1000, Math.max(1, layer.fontSize + delta)) }
const align = (value: Text['align']) => () => (layer: Text) => { layer.align = value }

export const textShortcuts: Shortcut[] = [
  { name: 'Bold', code: 'KeyB', key: 'B', mark: marks.bold, apply: whole(marks.bold) },
  { name: 'Italic', code: 'KeyI', key: 'I', mark: marks.italic, apply: whole(marks.italic) },
  { name: 'Underline', code: 'KeyU', key: 'U', mark: marks.underline, apply: whole(marks.underline) },
  { name: 'Strikethrough', code: 'KeyX', key: 'X', shift: true, mark: marks.strike, apply: whole(marks.strike) },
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
