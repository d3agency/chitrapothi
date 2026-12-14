import cover from './cover.svg?no-inline'

function images(root: HTMLElement) {
  return root instanceof HTMLImageElement ? [root] : Array.from(root.querySelectorAll('img'))
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(reader.error)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

function clean(node: HTMLElement) {
  const copy = node.cloneNode(true)
  if (!(copy instanceof HTMLElement)) throw new Error('Cannot copy this layer.')
  return copy
}

function placeholders(node: HTMLElement) {
  const copy = clean(node)
  for (const image of images(copy)) {
    if (image.getAttribute('src')?.startsWith('data:')) image.setAttribute('src', cover)
  }
  return copy
}

export const markup = (node: HTMLElement) => placeholders(node).outerHTML

async function embed(node: HTMLElement) {
  const copy = clean(node)
  await Promise.all(images(copy).map(async image => {
    const src = image.getAttribute('src') ?? ''
    if (src.startsWith('data:')) return
    const response = await fetch(new URL(src, location.href), { redirect: 'error' })
    if (!response.ok) throw new Error(`Unable to load an image (${response.status}).`)
    image.setAttribute('src', await dataUrl(await response.blob()))
  }))
  return copy
}

function slug(name: string) {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  return /^[a-z]/.test(base) ? base : `layer${base ? '-' + base : ''}`
}

function classes(roots: HTMLElement[], name: (id: string) => string) {
  const taken = new Set<string>()
  const rules: string[] = []
  for (const root of roots) {
    for (const element of [root, ...Array.from(root.querySelectorAll<HTMLElement>('[style]'))]) {
      const css = element.getAttribute('style')
      if (!css) continue
      const base = slug(name(element.closest('[data-id]')?.getAttribute('data-id') ?? ''))
      let unique = base
      for (let n = 2; taken.has(unique); n++) unique = `${base}-${n}`
      taken.add(unique)
      const declarations = css.split(/;\s*/).filter(Boolean).map(rule => `  ${rule};`)
      rules.push(`.${unique} {\n${declarations.join('\n')}\n}`)
      element.removeAttribute('style')
      element.classList.add(unique)
    }
  }
  return `<style>\n${rules.join('\n')}\n</style>\n${roots.map(root => root.outerHTML).join('\n')}`
}

export async function copyMarkup(nodes: HTMLElement[], options: { embedImages: boolean; name?: (id: string) => string }) {
  if (!options.embedImages && !options.name) return nodes.map(markup).join('\n')
  const roots = options.embedImages ? await Promise.all(nodes.map(embed)) : nodes.map(placeholders)
  return options.name ? classes(roots, options.name) : roots.map(root => root.outerHTML).join('\n')
}
