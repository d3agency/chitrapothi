import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { after, test } from 'node:test'
import { examples } from '../src/examples.ts'
import { fontLibrary } from '../src/fonts.ts'
import { frame, icon, image, rect, text, type Layer } from '../src/model.ts'
import { checkLayers } from './check.ts'
import { designGuide, instructions, recipes } from './guide.ts'
import { importHtml } from './html.ts'
import { buildLayers } from './operations.ts'
import { closeRenderer, renderFrame } from './render.ts'

after(closeRenderer)

const guide = designGuide(instructions, true)
const groups: Record<string, string[]> = { all: ['frame', 'rect', 'text', 'image', 'icon'], surfaces: ['frame', 'rect', 'image'], frameAndRect: ['frame', 'rect'], textAndIcon: ['text', 'icon'], frame: ['frame'], text: ['text'], image: ['image'], icon: ['icon'] }

test('the guide documents every field of every layer kind, generated from the model', () => {
  for (const [kind, schema] of Object.entries({ frame, rect, text, image, icon })) {
    const documented = Object.entries(guide.fields).filter(([group]) => groups[group]?.includes(kind)).flatMap(([, fields]) => Object.keys(fields))
    for (const key of Object.keys(schema.shape).filter(key => key !== 'id' && key !== 'kind')) {
      assert(documented.includes(key), `${kind}.${key} is missing from get_design_guide`)
    }
  }
  assert.match(guide.fields.text?.align ?? '', /^left \| center \| right/)
  assert.match(guide.fields.frame?.align ?? '', /^start \| center \| end/)
  assert.match(guide.fields.text?.textTransform ?? '', /uppercase/)
  assert.deepEqual(guide.fonts.map(font => font.family), fontLibrary.map(font => font.family))
})

test('the guide fits an agent context budget and asks for check_design before done', () => {
  const size = JSON.stringify(guide).length
  assert(size < 16_000, `get_design_guide is ${size} characters; keep it under 16000`)
  assert(guide.workflow.some(step => step.includes('check_design')))
})

test('the guide lists recipes by name and use and points to get_recipe', () => {
  assert.deepEqual(guide.recipes, recipes.map(({ name, use }) => ({ name, use })))
  assert(guide.workflow.some(step => step.includes('get_recipe')))
})

test('the guide names every registered example by ID and points to list_examples', () => {
  assert.deepEqual(guide.examples, examples.map(({ id }) => id))
  assert(guide.workflow.some(step => step.includes('list_examples') && step.includes('insert_example')))
})

for (const recipe of recipes) {
  test(`recipe "${recipe.name}" imports with zero warnings and passes check_design`, async () => {
    let root: Layer | undefined
    if ('html' in recipe) {
      const { layers, warnings } = importHtml(recipe.html)
      assert.deepEqual(warnings, [])
      assert.equal(layers.length, 1)
      root = layers[0]
    } else {
      root = buildLayers(recipe.layers)[0]
    }
    assert(root)
    const [inspected] = await renderFrame({ targets: [{ layer: root }], format: 'inspect', distDir: resolve('dist'), asset: () => undefined })
    assert(inspected)
    assert.deepEqual(checkLayers(root, root.id, JSON.parse(inspected.bytes.toString('utf8'))), [])
  })
}
