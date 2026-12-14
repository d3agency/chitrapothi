import * as lucide from 'lucide-react'
import { icons, type LucideIcon } from 'lucide-react'

const library: ReadonlyMap<string, LucideIcon> = new Map(Object.entries(icons))
const canonical = new Map([...library].map(([name, component]) => [component, name]))
const kebab = new Map([...library.keys()].map(name => [name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase(), name]))
const folded = new Map<string, string>([
  ...Object.entries(lucide).flatMap(([alias, component]) => {
    const name = canonical.get(component as LucideIcon)
    return name ? [[alias.replace(/^Lucide|Icon$/g, '').toLowerCase(), name] as const] : []
  }),
  ...[...library.keys()].map(name => [name.toLowerCase(), name] as const),
])

export const iconNames = [...library.keys()]

export function iconComponent(name: string) {
  return library.get(name)
}

export function iconName(value: string) {
  return library.has(value) ? value : kebab.get(value.toLowerCase()) ?? folded.get(value.replace(/-/g, '').toLowerCase())
}

export function findIcons(query: string, limit = 80) {
  const needle = query.toLowerCase().replace(/[\s_-]+/g, '')
  return iconNames.filter(name => name.toLowerCase().includes(needle)).slice(0, limit)
}
