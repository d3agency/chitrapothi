import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { formatVersion, indexDesign, migrate, migrations, newText, NewerFormatError, parseDesign, previewDesign, type Migration } from '../src/model.ts'

const fixtureDir = new URL('./fixtures/format-v1/', import.meta.url)
const fixtures = readdirSync(fixtureDir).filter(name => name.endsWith('.json'))
  .map(name => ({ name, json: JSON.parse(readFileSync(new URL(name, fixtureDir), 'utf8')) as unknown }))

function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value)
    for (const child of Object.values(value)) freeze(child)
  }
  return value
}

const trail = (step: string): Migration => design => ({ ...design, trail: [...(design.trail as string[] ?? []), step] })

test('the current format version is one more than the number of migrations', () => {
  assert.equal(formatVersion, migrations.length + 1)
})

test('migrate applies each step once, in order, from the stored version', () => {
  const steps = [trail('1 to 2'), trail('2 to 3')]
  const v1 = freeze({ version: 1, layers: [] })
  assert.deepEqual(migrate(v1, steps), { version: 3, layers: [], trail: ['1 to 2', '2 to 3'] })
  assert.deepEqual(migrate({ version: 2, layers: [] }, steps), { version: 3, layers: [], trail: ['2 to 3'] })
  assert.deepEqual(migrate({ version: 3, layers: [] }, steps), { version: 3, layers: [] })
  assert.deepEqual(v1, { version: 1, layers: [] })
})

test('migrate stamps the next version after each step, whatever the step returns', () => {
  const seen: unknown[] = []
  const steps: Migration[] = [design => { seen.push(design.version); return { ...design, version: 99 } }, design => { seen.push(design.version); return design }]
  assert.equal(migrate({ version: 1, layers: [] }, steps).version, 3)
  assert.deepEqual(seen, [1, 2])
})

test('a version newer than the build raises NewerFormatError naming both formats', () => {
  assert.throws(() => migrate({ version: 3, layers: [] }, [trail('1 to 2')]), (e: unknown) => e instanceof NewerFormatError && e.version === 3)
  const newer = { version: formatVersion + 1, layers: [] }
  assert.throws(() => parseDesign(newer), (e: unknown) => e instanceof NewerFormatError &&
    e.message.includes(`format ${formatVersion + 1}`) && e.message.includes(`format ${formatVersion})`))
})

test('a missing or invalid version is rejected, not migrated', () => {
  for (const version of [undefined, 0, -1, 1.5, '1', null]) {
    assert.throws(() => migrate({ version, layers: [] }), (e: unknown) => !(e instanceof NewerFormatError))
  }
  assert.throws(() => migrate([]))
})

test('a newer file previews with the fields this build knows, and fails when its shape changed', () => {
  const [first] = fixtures
  assert(first)
  const current = parseDesign(first.json)
  const newer = { ...current, version: formatVersion + 1, layers: current.layers.map(layer => ({ ...layer, future: true })) }
  assert.deepEqual(previewDesign(newer), current)
  assert.throws(() => previewDesign({ version: formatVersion + 1, layers: [{ kind: 'future' }] }))
})

test('v1 fixtures from the examples and from MCP parse at the current format without changing them', () => {
  assert.deepEqual(fixtures.map(f => f.name).sort(), ['mcp-report.json', 'pricing-card.json'])
  for (const { name, json } of fixtures) {
    freeze(json)
    assert.equal((json as { version: unknown }).version, 1, name)
    const design = parseDesign(json)
    assert.equal(design.version, formatVersion, name)
    const ids = (value: unknown): string[] => JSON.stringify(value).match(/"id":"[^"]+"/g) ?? []
    assert.deepEqual([...indexDesign(design).keys()].map(id => `"id":"${id}"`), ids(json), name)
    assert.deepEqual(parseDesign(design), design, name)
  }
})

test('format 2 adds optional text runs: v1 fixtures migrate with every text layer plain and unchanged', () => {
  for (const { name, json } of fixtures) {
    freeze(json)
    const migrated = migrate(json) as { version: number, layers: unknown[] }
    assert.equal(migrated.version, 2, name)
    assert.deepEqual(migrated.layers, (json as { layers: unknown[] }).layers, name)
    const texts = [...indexDesign(parseDesign(json)).values()].flatMap(({ layer }) => layer.kind === 'text' ? [layer] : [])
    assert(texts.length > 0, name)
    for (const layer of texts) assert.equal(layer.runs, undefined, name)
  }
  const styled = { version: 2, layers: [{ ...newText('Hi', 16), runs: [{ text: 'H', weight: 700 }, { text: 'i' }] }] }
  assert.deepEqual(parseDesign(styled), styled)
})
