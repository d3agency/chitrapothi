import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import sharp from 'sharp'
import { assetIds, examples, exampleDocument } from '../src/examples.ts'
import { fontPackage, type FontFamily } from '../src/fonts.ts'
import { indexDesign, parseDesign } from '../src/model.ts'
import { exampleAsset, examplesDir, previewWidth } from './examples.ts'

const files = readdirSync(examplesDir)

test('every example file is in the registry and every registry entry has a document and a preview', () => {
  const documents = files.filter(name => name.endsWith('.json')).map(name => name.slice(0, -5)).sort()
  assert.deepEqual(documents, examples.map(example => example.id).sort())
  for (const { id } of examples) {
    assert.match(id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    assert.ok(files.includes(`${id}.png`), `${id}.png is missing`)
  }
})

for (const { id, name, description } of examples) {
  test(`${id} parses, stays within budget and ships its assets`, async () => {
    const path = resolve(examplesDir, `${id}.json`)
    const document = parseDesign(JSON.parse(readFileSync(path, 'utf8')))
    assert.ok(name.trim() && description.trim())
    assert.ok(document.layers.length > 0)
    assert.ok(statSync(path).size < 1024 * 1024)
    for (const asset of assetIds(document)) {
      const file = exampleAsset(asset)
      assert.ok(file, `examples/assets/${asset} is missing`)
      assert.equal(createHash('sha256').update(file.data).digest('hex'), asset)
    }
    const preview = resolve(examplesDir, `${id}.png`)
    assert.ok(statSync(preview).size < 250 * 1024)
    assert.equal((await sharp(preview).metadata()).width, previewWidth)
  })
}

function bundledRange(font: FontFamily) {
  const css = readFileSync(resolve(import.meta.dirname, '../node_modules/@fontsource-variable', fontPackage(font), 'index.css'), 'utf8')
  const block = css.split('@font-face').find(face => /-latin-wght-normal\.woff2/.test(face))
  const range = block && /unicode-range:\s*([^;]+);/.exec(block)?.[1]
  if (!range) throw new Error(`No Latin range for ${font}`)
  return range.split(',').map(part => {
    const [from = '', to = from] = part.trim().replace(/^U\+/i, '').split('-')
    return [parseInt(from, 16), parseInt(to, 16)] as const
  })
}

test('example text uses only characters its bundled font covers, so no platform fallback font draws it', () => {
  const ranges = new Map<FontFamily, ReturnType<typeof bundledRange>>()
  for (const { id, document } of examples) {
    for (const { layer } of indexDesign(document).values()) {
      if (layer.kind !== 'text') continue
      const range = ranges.get(layer.font) ?? bundledRange(layer.font)
      ranges.set(layer.font, range)
      const missing = [...layer.text].filter(char => char !== '\n' && !range.some(([from, to]) => char.codePointAt(0)! >= from && char.codePointAt(0)! <= to))
      assert.deepEqual(missing, [], `${id}: "${layer.name}" uses characters ${layer.font} does not bundle`)
    }
  }
})

test('creating from an example copies the document with fresh layer IDs', () => {
  for (const example of examples) {
    const copy = exampleDocument(example.id)
    const stored = [...indexDesign(example.document).keys()]
    const fresh = [...indexDesign(copy).keys()]
    assert.equal(fresh.length, stored.length)
    assert.ok(fresh.every(key => !stored.includes(key)))
    assert.deepEqual(parseDesign(copy).layers.map(layer => layer.name), example.document.layers.map(layer => layer.name))
  }
})
