import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fontPackage, type FontFamily } from '../src/fonts.ts'

type Range = readonly [from: number, to: number]

const ranges = new Map<FontFamily, Range[]>()

function bundledRange(font: FontFamily): Range[] {
  const cached = ranges.get(font)
  if (cached) return cached
  const css = readFileSync(resolve(import.meta.dirname, '../node_modules/@fontsource-variable', fontPackage(font), 'index.css'), 'utf8')
  const block = css.split('@font-face').find(face => /-latin-wght-normal\.woff2/.test(face))
  const range = block && /unicode-range:\s*([^;]+);/.exec(block)?.[1]
  if (!range) throw new Error(`No Latin range for ${font}`)
  const parsed = range.split(',').map((part): Range => {
    const [from = '', to = from] = part.trim().replace(/^U\+/i, '').split('-')
    return [parseInt(from, 16), parseInt(to, 16)]
  })
  ranges.set(font, parsed)
  return parsed
}

export function uncoveredCharacters(font: FontFamily, text: string) {
  const range = bundledRange(font)
  return [...new Set(text)].filter(char => !range.some(([from, to]) => char.codePointAt(0)! >= from && char.codePointAt(0)! <= to))
}

export function describeCharacters(chars: string[]) {
  const listed = chars.slice(0, 8).map(char => `"${char}" (U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')})`).join(', ')
  return chars.length > 8 ? `${listed} and ${chars.length - 8} more` : listed
}
