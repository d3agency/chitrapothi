import { findFont, fontInfo, fontLibrary, fontPackage, type FontFamily } from './fonts'

type FontStyle = 'normal' | 'italic'
type Face = { family: FontFamily, style: FontStyle }

const root = '/node_modules/@fontsource-variable'
const files = import.meta.glob<string>('/node_modules/@fontsource-variable/*/files/*-latin-wght-*.woff2', {
  query: '?url', import: 'default', eager: true,
})
const licenses = import.meta.glob<string>('/node_modules/@fontsource-variable/*/LICENSE', { query: '?raw', import: 'default' })

function faces(): Face[] {
  return fontLibrary.flatMap(({ family, italic }): Face[] =>
    italic ? [{ family, style: 'normal' }, { family, style: 'italic' }] : [{ family, style: 'normal' }])
}

function file({ family, style }: Face) {
  const name = fontPackage(family)
  const url = files[`${root}/${name}/files/${name}-latin-wght-${style}.woff2`]
  if (!url) throw new Error(`Missing font file for ${family} ${style}`)
  return url
}

function face({ family, style }: Face, src: string) {
  const [min, max] = fontInfo(family).weights
  return `@font-face { font-family: "${family}"; font-style: ${style}; font-weight: ${min} ${max}; src: url("${src}") format("woff2"); }`
}

export function installFonts() {
  for (const item of faces()) {
    const [min, max] = fontInfo(item.family).weights
    document.fonts.add(new FontFace(item.family, `url("${file(item)}") format("woff2")`, { style: item.style, weight: `${min} ${max}` }))
  }
}

export function usedFaces(element: HTMLElement): Face[] {
  const used = new Map<string, Face>()
  const inherited = (node: HTMLElement, read: (style: CSSStyleDeclaration) => string) => {
    for (let at: HTMLElement | null = node; at; at = at === element ? null : at.parentElement) if (read(at.style)) return read(at.style)
    return ''
  }
  for (const node of [element, ...element.querySelectorAll<HTMLElement>('[style]')]) {
    const family = findFont(inherited(node, style => style.fontFamily).split(',')[0] ?? '')
    if (!family) continue
    const style = inherited(node, style => style.fontStyle) === 'italic' && fontInfo(family).italic ? 'italic' : 'normal'
    used.set(`${family} ${style}`, { family, style })
  }
  return [...used.values()]
}

export async function loadFaces(element: HTMLElement) {
  await Promise.all(usedFaces(element).map(({ family, style }) => document.fonts.load(`${style} 16px "${family}"`)))
}

export async function embeddedFonts(used: Face[], encode: (blob: Blob) => Promise<string>) {
  const rules = await Promise.all(used.map(async item => {
    const response = await fetch(file(item))
    if (!response.ok) throw new Error(`Unable to load the ${item.family} font (${response.status}).`)
    return face(item, await encode(await response.blob()))
  }))
  return rules.join('\n') + '\n'
}

export async function fontLicenses(used: Face[]) {
  const families = [...new Set(used.map(item => item.family))]
  return Object.fromEntries(await Promise.all(families.map(async family => {
    const load = licenses[`${root}/${fontPackage(family)}/LICENSE`]
    if (!load) throw new Error(`Missing license for ${family}`)
    return [`fonts/${family.replaceAll(' ', '-')}-LICENSE.txt`, await load()] as const
  })))
}
