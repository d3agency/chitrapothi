import { runKeys, type Layer } from './model.ts'

export type Text = Extract<Layer, { kind: 'text' }>
export type Run = NonNullable<Text['runs']>[number]
export type RunStyle = Omit<Run, 'text'>
export type Look = Required<Pick<Run, 'weight' | 'font' | 'color'>> & Pick<Run, 'italic' | 'decoration' | 'href'>

export function runsOf(layer: Pick<Text, 'text' | 'runs'>): Run[] {
  return layer.runs ?? (layer.text ? [{ text: layer.text }] : [])
}

export function look(layer: Text, run: RunStyle): Look {
  return {
    weight: run.weight ?? layer.weight, font: run.font ?? layer.font, color: run.color ?? layer.color,
    italic: run.italic ?? layer.italic, decoration: run.decoration ?? layer.decoration, href: run.href,
  }
}

function base(layer: Text, key: (typeof runKeys)[number]) {
  return key === 'href' ? undefined : key === 'decoration' ? layer.decoration ?? 'none' : key === 'italic' ? !!layer.italic : layer[key]
}

function style(run: Run): RunStyle {
  const { text: _, ...rest } = run
  return rest
}

const same = (a: RunStyle, b: RunStyle) => runKeys.every(key => a[key] === b[key])

export function setRuns(layer: Text, runs: Run[]) {
  const merged: Run[] = []
  for (const run of runs) {
    if (!run.text) continue
    const next: Run = { text: run.text }
    for (const key of runKeys) {
      const value = run[key]
      if (value !== undefined && value !== base(layer, key)) Object.assign(next, { [key]: value })
    }
    const last = merged.at(-1)
    if (last && same(style(last), style(next))) last.text += next.text
    else merged.push(next)
  }
  layer.text = merged.map(run => run.text).join('')
  if (merged.length > 1 || (merged[0] && Object.keys(merged[0]).length > 1)) layer.runs = merged
  else delete layer.runs
}

export function split(runs: Run[], from: number, to: number) {
  const before: Run[] = [], inside: Run[] = [], after: Run[] = []
  let at = 0
  for (const run of runs) {
    const end = at + run.text.length
    const cut = (start: number, stop: number) => ({ ...run, text: run.text.slice(Math.max(0, start - at), Math.max(0, stop - at)) })
    if (from > at) before.push(cut(at, Math.min(end, from)))
    if (to > at && from < end) inside.push(cut(Math.max(at, from), Math.min(end, to)))
    if (to < end) after.push(cut(Math.max(at, to), end))
    at = end
  }
  const keep = (list: Run[]) => list.filter(run => run.text)
  return { before: keep(before), inside: keep(inside), after: keep(after) }
}

function styleAt(runs: Run[], offset: number): RunStyle {
  let at = 0
  let found: Run | undefined
  for (const run of runs) {
    at += run.text.length
    found = run
    if (offset <= at && offset > at - run.text.length) break
  }
  return found ? style(found) : {}
}

export function replace(layer: Text, from: number, to: number, value: string, runs = runsOf(layer)) {
  const { before, after } = split(runs, from, to)
  const inserted = value ? [{ ...styleAt(runs, from), text: value }] : []
  setRuns(layer, [...before, ...inserted, ...after])
}

export function retext(layer: Text, next: string) {
  const prev = layer.text
  if (prev === next) return
  if (!layer.runs) {
    layer.text = next
    return
  }
  let start = 0
  while (start < prev.length && start < next.length && prev[start] === next[start]) start++
  let end = 0
  while (end < prev.length - start && end < next.length - start && prev[prev.length - 1 - end] === next[next.length - 1 - end]) end++
  replace(layer, start, prev.length - end, next.slice(start, next.length - end))
}

export function restyle(layer: Text, from: number, to: number, change: (run: Run, look: Look) => RunStyle, runs = runsOf(layer)) {
  const { before, inside, after } = split(runs, from, to)
  setRuns(layer, [...before, ...inside.map(run => ({ ...run, ...change(run, look(layer, run)) })), ...after])
}

export function looks(layer: Text, from = 0, to = layer.text.length, runs = runsOf(layer)) {
  const range = from === to ? split(runs, Math.max(0, from - 1), Math.max(from, 1)).inside : split(runs, from, to).inside
  return (range.length ? range : [{ text: '' }]).map(run => look(layer, run))
}
