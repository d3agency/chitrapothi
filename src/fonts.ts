export type FontCategory = 'sans' | 'serif' | 'mono' | 'display'

export type FontInfo = {
  family: string
  category: FontCategory
  fallback: 'sans-serif' | 'serif' | 'monospace'
  weights: readonly [min: number, max: number]
  italic: boolean
}

export const fontLibrary = [
  { family: 'Inter', category: 'sans', fallback: 'sans-serif', weights: [100, 900], italic: true },
  { family: 'Geist', category: 'sans', fallback: 'sans-serif', weights: [100, 900], italic: true },
  { family: 'DM Sans', category: 'sans', fallback: 'sans-serif', weights: [100, 1000], italic: true },
  { family: 'Manrope', category: 'sans', fallback: 'sans-serif', weights: [200, 800], italic: false },
  { family: 'Plus Jakarta Sans', category: 'sans', fallback: 'sans-serif', weights: [200, 800], italic: true },
  { family: 'IBM Plex Sans', category: 'sans', fallback: 'sans-serif', weights: [100, 700], italic: true },
  { family: 'Space Grotesk', category: 'display', fallback: 'sans-serif', weights: [300, 700], italic: false },
  { family: 'Lora', category: 'serif', fallback: 'serif', weights: [400, 700], italic: true },
  { family: 'Source Serif 4', category: 'serif', fallback: 'serif', weights: [200, 900], italic: true },
  { family: 'Fraunces', category: 'display', fallback: 'serif', weights: [100, 900], italic: true },
  { family: 'Playfair Display', category: 'display', fallback: 'serif', weights: [400, 900], italic: true },
  { family: 'Geist Mono', category: 'mono', fallback: 'monospace', weights: [100, 900], italic: true },
  { family: 'JetBrains Mono', category: 'mono', fallback: 'monospace', weights: [100, 800], italic: true },
] as const satisfies readonly FontInfo[]

export type FontFamily = (typeof fontLibrary)[number]['family']

export const fontFamilies = fontLibrary.map(font => font.family) as [FontFamily, ...FontFamily[]]

const byFamily = new Map<string, FontInfo>(fontLibrary.map(font => [font.family, font]))

export function fontInfo(family: FontFamily): FontInfo {
  const font = byFamily.get(family)
  if (!font) throw new Error(`Unknown font ${family}`)
  return font
}

const weightNames = [
  [100, 'Thin'], [200, 'ExtraLight'], [300, 'Light'], [400, 'Regular'], [500, 'Medium'],
  [600, 'Semibold'], [700, 'Bold'], [800, 'ExtraBold'], [900, 'Black'], [1000, 'ExtraBlack'],
] as const

export function weightPresets(family: FontFamily) {
  const [min, max] = fontInfo(family).weights
  return weightNames.filter(([weight]) => weight >= min && weight <= max)
}

export function fitWeight(family: FontFamily, weight: number, warn?: (message: string) => void) {
  const [min, max] = fontInfo(family).weights
  const fitted = Math.min(max, Math.max(min, weight))
  if (fitted !== weight) warn?.(`Weight ${weight} is outside ${family}'s ${min}-${max} range; using ${fitted}.`)
  return fitted
}

export function fontPackage(family: FontFamily) {
  return family.toLowerCase().replaceAll(' ', '-')
}

export function fontStack(family: FontFamily) {
  return `"${family}", ${fontInfo(family).fallback}`
}

export function findFont(name: string): FontFamily | undefined {
  const key = name.trim().replace(/^['"]|['"]$/g, '').toLowerCase()
  return fontFamilies.find(family => family.toLowerCase() === key)
}
