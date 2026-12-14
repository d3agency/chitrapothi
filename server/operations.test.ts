import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { formatVersion, indexDesign, maxDepth, newFrame, newRect, newText, parseDesign, type Design } from '../src/model.ts'
import { fontFamilies } from '../src/fonts.ts'
import { applyOperations, buildLayers, operationsSchema, type OperationWarning } from './operations.ts'

const shadow = { x: 0, y: 4, blur: 16, spread: -2, color: '#111111', opacity: .3 }
const gradient = { from: '#ffcc99', to: '#ffffff', angle: 90 }

function edit(document: Design, input: unknown) {
  return applyOperations(document, operationsSchema.parse(input))
}

test('the tool advertises a finite input schema with no recursive references', () => {
  const schema = z.toJSONSchema(operationsSchema, { io: 'input' })
  assert.equal(schema.type, 'array')
  assert.doesNotMatch(JSON.stringify(schema), /"\$ref"/)
})

test('compact layers use editor defaults, typed styles and fresh IDs throughout', () => {
  const input = [{
    kind: 'frame', layout: 'column', transparent: true, children: [
      { kind: 'text', text: 'Title', w: 110, letterSpacing: -.5, decoration: 'underline' },
      { kind: 'rect', shadow, gradient },
      { kind: 'image' },
    ],
  }]
  const layers = buildLayers(input)
  const [card] = layers
  assert(card?.kind === 'frame' && card.transparent)
  const [title, box, photo] = card.children
  assert(title?.kind === 'text' && box?.kind === 'rect' && photo?.kind === 'image')
  assert.equal(title.width, 'fixed')
  assert.equal(title.height, 'fit')
  assert.equal(title.letterSpacing, -.5)
  assert.equal(title.decoration, 'underline')
  assert.deepEqual(box.shadow, shadow)
  assert.deepEqual(box.gradient, gradient)
  assert.equal(photo.asset, 'sunset')
  const document = parseDesign({ version: formatVersion, layers: [...layers, ...buildLayers(input)] })
  assert.equal(indexDesign(document).size, 8)
})

test('invalid or misplaced properties are errors, even inside children or effects', () => {
  for (const invalid of [
    {}, { kind: 'path' }, { kind: 'image', asset: 'https://example.com/x' },
    { kind: 'frame', children: null }, { kind: 'text', children: [] },
    { kind: 'text', fill: '#aaaaaa' }, { kind: 'text', fontSize: 0 },
    { kind: 'rect', id: crypto.randomUUID() }, { kind: 'rect', fill: 'red' },
    { kind: 'rect', shadow: { ...shadow, extra: true } },
    { kind: 'frame', gradient: { ...gradient, unused: true } },
  ]) assert.throws(() => buildLayers([{ kind: 'frame', children: [invalid] }]))

  const title = newText()
  const id = title.id
  for (const op of [
    { op: 'delete', id, extra: 'typo' }, { op: 'update', id, props: {} },
    { op: 'update', id, props: { id } }, { op: 'update', id, props: { kind: 'image' } },
    { op: 'update', id, props: { h: 0 } }, { op: 'update', id, props: { opacity: 1.1 } },
    { op: 'update', id, props: { shadow: { ...shadow, typo: 1 } } },
    { op: 'update', id, props: { text: 'Okay', typo: 1 } }, { op: 'update', id, props: { radius: 10 } },
    { op: 'update', id, props: { align: 'end' } }, { op: 'insert', layers: [] },
  ]) assert.throws(() => edit({ version: formatVersion, layers: [title] }, [op]))
})

test('ordered inserts, updates and replacement preserve siblings and report generated IDs in tree order', () => {
  const card = newFrame()
  const before = newRect()
  const after = newText('Before')
  card.children = [before, after]
  const original: Design = { version: formatVersion, layers: [card] }
  const { document, created, changed } = edit(original, [
    { op: 'insert', parentId: card.id, index: 1, layers: [{ kind: 'frame', children: [{ kind: 'text', text: 'Hi' }] }] },
    { op: 'update', id: after.id, props: { text: 'After', align: 'right', shadow } },
    { op: 'replace', id: before.id, layers: [{ kind: 'rect', name: 'A' }, { kind: 'image', name: 'B' }] },
  ])
  const [frame] = document.layers
  assert(frame?.kind === 'frame')
  assert.deepEqual(frame.children.map(layer => layer.name), ['A', 'B', 'Frame', 'Text'])
  const [a, b, inserted, title] = frame.children
  assert(inserted?.kind === 'frame')
  assert.deepEqual(created, [inserted.id, inserted.children[0]?.id, a?.id, b?.id])
  assert.deepEqual(new Set(changed), new Set([card.id, before.id, after.id]))
  assert.deepEqual(title, { ...after, text: 'After', align: 'right', shadow })
  assert.equal(after.text, 'Before')
  assert.deepEqual(card.children, [before, after])
})

test('move reorders after removal, changes parent, and supports moving back to the canvas', () => {
  const a = newRect()
  const b = newRect()
  const group = newFrame()
  const { document } = edit({ version: formatVersion, layers: [a, group, b] }, [
    { op: 'move', id: a.id, parentId: group.id, x: 12, y: 42 },
    { op: 'move', id: b.id, parentId: group.id },
    { op: 'move', id: a.id, index: 1 },
  ])
  assert.deepEqual(document.layers, [{ ...group, children: [b, { ...a, x: 12, y: 42 }] }])
  const moved = edit(document, [{ op: 'move', id: b.id, parentId: 'root', index: 0 }])
  assert.deepEqual(moved.document.layers, [b, { ...group, children: [{ ...a, x: 12, y: 42 }] }])
})

test('duplicates are independent subtrees with fresh IDs; delete removes the whole original', () => {
  const group = newFrame()
  group.children.push(newText('Title'))
  const canvas = edit({ version: formatVersion, layers: [group] }, [{ op: 'duplicate', id: group.id }])
  const adjacent = canvas.document.layers[1]
  assert(adjacent && adjacent.x > group.x + group.w && adjacent.y === group.y)
  const { document, created, changed } = edit({ version: formatVersion, layers: [group] }, [
    { op: 'duplicate', id: group.id, x: 500, y: 0 },
    { op: 'delete', id: group.id },
  ])
  const [copy] = document.layers
  assert(copy?.kind === 'frame')
  assert.equal(document.layers.length, 1)
  assert.equal(copy.x, 500)
  assert.equal(copy.y, 0)
  assert.deepEqual(created, [copy.id, copy.children[0]?.id])
  assert.deepEqual(changed, [group.id, group.children[0]?.id])
  assert(created.every(id => !changed.includes(id)))
})

test('a failed operation rolls back earlier edits and moves cannot create cycles', () => {
  const group = newFrame()
  const child = newFrame()
  const title = newText()
  group.children = [child]
  const design: Design = { version: formatVersion, layers: [group, title] }
  const before = structuredClone(design)
  for (const op of [
    { op: 'move', id: group.id, parentId: child.id },
    { op: 'move', id: group.id, parentId: group.id },
    { op: 'move', id: group.id, parentId: title.id },
    { op: 'insert', parentId: crypto.randomUUID(), layers: [{ kind: 'rect' }] },
    { op: 'move', id: child.id, index: 42 },
    { op: 'delete', id: crypto.randomUUID() },
  ]) {
    assert.throws(() => edit(design, [{ op: 'update', id: title.id, props: { text: 'Edited' } }, op]), /Operation 2/)
    assert.deepEqual(design, before)
  }
})

test('an ancestor lock blocks changes to descendants and destinations until explicitly unlocked', () => {
  const card = newFrame()
  const child = newFrame()
  const outside = newRect()
  card.children.push(child)
  card.locked = true
  const original: Design = { version: formatVersion, layers: [card, outside] }
  for (const op of [
    { op: 'update', id: card.id, props: { locked: false, x: 1 } },
    { op: 'update', id: child.id, props: { locked: false } },
    { op: 'insert', parentId: child.id, layers: [{ kind: 'text' }] },
    { op: 'delete', id: child.id }, { op: 'duplicate', id: card.id },
    { op: 'move', id: outside.id, parentId: child.id },
    { op: 'replace', id: child.id, layers: [{ kind: 'text' }] },
  ]) assert.throws(() => edit(original, [op]), /locked/)
  const { document } = edit(original, [
    { op: 'update', id: card.id, props: { locked: false } },
    { op: 'update', id: child.id, props: { hidden: true, gradient, shadow } },
    { op: 'update', id: child.id, props: { gradient: null, shadow: null } },
  ])
  const updated = indexDesign(document).get(child.id)?.layer
  assert(updated?.kind === 'frame' && updated.hidden)
  assert.equal(updated.shadow, undefined)
  assert.equal(updated.gradient, undefined)
})

test('align and distribute fixed-size siblings without changing stacking order', () => {
  const a = { ...newRect(), w: 10, h: 12, x: 0, y: 4 }
  const b = { ...newRect(), w: 20, h: 6, x: 80, y: 0 }
  const c = { ...newRect(), w: 15, h: 10, x: 120, y: 10 }
  const ids = [c.id, a.id, b.id]
  const { document } = edit({ version: formatVersion, layers: [a, b, c] }, [
    { op: 'align', ids, align: 'bottom' }, { op: 'distribute', ids, axis: 'x' },
  ])
  assert.deepEqual(document.layers.map(layer => [layer.id, layer.x, layer.y]), [
    [a.id, 0, 8], [b.id, 55, 14], [c.id, 120, 10],
  ])
})

test('nesting, cyclic inputs, operation counts and total new layers are bounded', () => {
  let nested: unknown = { kind: 'rect' }
  for (let i = 0; i < maxDepth; i++) nested = { kind: 'frame', children: [nested] }
  const outer = newFrame()
  assert.throws(() => edit({ version: formatVersion, layers: [outer] }, [
    { op: 'insert', parentId: outer.id, layers: [nested] },
  ]), /nested frames/)
  const cyclic: unknown[] = []
  cyclic.push({ kind: 'frame', children: cyclic })
  assert.throws(() => buildLayers(cyclic), /nested frames/)
  assert.throws(() => operationsSchema.parse(Array(101).fill({ op: 'delete', id: outer.id })))
  const group = newFrame()
  group.children = Array.from({ length: 500 }, () => newRect())
  assert.throws(() => edit({ version: formatVersion, layers: [group] }, [
    { op: 'duplicate', id: group.id }, { op: 'duplicate', id: group.id },
  ]), /new layers/)
  const text = 'x'.repeat(50000)
  assert.throws(() => buildLayers(Array(200).fill({ kind: 'text', text })), /8 MiB/)
})

test('text accepts every bundled font family and nothing else', () => {
  for (const font of fontFamilies) {
    const [layer] = buildLayers([{ kind: 'text', text: font, font }])
    assert(layer?.kind === 'text')
    assert.equal(layer.font, font)
  }
  for (const font of ['Comic Sans MS', 'inter', 'Inter, sans-serif']) {
    assert.throws(() => buildLayers([{ kind: 'text', font }]))
  }
})

test('decoration fields build, update and clear with null', () => {
  const style = { decoration: 'underline line-through', decorationStyle: 'wavy', decorationColor: '#ff0000', decorationThickness: 2, underlineOffset: 3 }
  const [layer] = buildLayers([{ kind: 'text', text: 'Link', ...style }])
  assert(layer?.kind === 'text')
  assert.partialDeepStrictEqual(layer, style)
  const document: Design = { version: formatVersion, layers: [layer] }
  const props = { decorationStyle: null, decorationColor: null, decorationThickness: null, underlineOffset: null }
  const [cleared] = edit(document, [{ op: 'update', id: layer.id, props }]).document.layers
  assert(cleared?.kind === 'text')
  assert.equal(cleared.decoration, 'underline line-through')
  for (const key of Object.keys(props)) assert.equal(key in cleared && cleared[key as keyof typeof cleared] !== undefined, false, key)
  assert.deepEqual(parseDesign(JSON.parse(JSON.stringify({ version: formatVersion, layers: [cleared] }))).layers[0], JSON.parse(JSON.stringify(cleared)))
  for (const props of [{ decorationStyle: 'groovy' }, { decorationThickness: 0 }, { underlineOffset: 500 }, { decoration: 'overline' }]) {
    assert.throws(() => edit(document, [{ op: 'update', id: layer.id, props }]))
  }
})

test('italic, textTransform and maxLines build, update and clear', () => {
  const [layer] = buildLayers([{ kind: 'text', text: 'Label', italic: true, textTransform: 'uppercase', maxLines: 2 }])
  assert(layer?.kind === 'text')
  assert.partialDeepStrictEqual(layer, { italic: true, textTransform: 'uppercase', maxLines: 2 })
  const document: Design = { version: formatVersion, layers: [layer] }
  const [updated] = edit(document, [{ op: 'update', id: layer.id, props: { italic: false, textTransform: 'none', maxLines: null } }]).document.layers
  assert(updated?.kind === 'text')
  assert.equal(updated.italic, false)
  assert.equal(updated.textTransform, 'none')
  assert.equal(updated.maxLines, undefined)
  for (const props of [{ maxLines: 0 }, { maxLines: 1.5 }, { textTransform: 'small-caps' }, { italic: 'yes' }]) {
    assert.throws(() => edit(document, [{ op: 'update', id: layer.id, props }]))
  }
})

test('min and max sizes, wrap and rowGap build, update and clear with null', () => {
  const [row] = buildLayers([{ kind: 'frame', layout: 'row', wrap: true, gap: 8, rowGap: 12, maxW: 320, children: [{ kind: 'text', text: 'Tag', minW: 40, maxW: 120 }] }])
  assert(row?.kind === 'frame')
  assert.partialDeepStrictEqual(row, { wrap: true, gap: 8, rowGap: 12, maxW: 320 })
  assert.partialDeepStrictEqual(row.children[0], { minW: 40, maxW: 120 })
  const document: Design = { version: formatVersion, layers: [row] }
  const [updated] = edit(document, [{ op: 'update', id: row.id, props: { wrap: false, rowGap: null, maxW: null, minH: 48 } }]).document.layers
  assert(updated?.kind === 'frame')
  assert.partialDeepStrictEqual(updated, { wrap: false, minH: 48 })
  assert.equal(updated.rowGap, undefined)
  assert.equal(updated.maxW, undefined)
  for (const props of [{ minW: 0 }, { maxH: 16001 }, { rowGap: -1 }, { wrap: 'yes' }]) {
    assert.throws(() => edit(document, [{ op: 'update', id: row.id, props }]))
  }
})

test('position, right, bottom and clip build, update and clear with null, and anchored layers refuse align', () => {
  const [row] = buildLayers([{ kind: 'frame', layout: 'row', clip: false, children: [
    { kind: 'rect', name: 'Badge', position: 'absolute', right: -4, y: -4, w: 12, h: 12 },
    { kind: 'rect', name: 'Dot', position: 'absolute', x: 4, y: 4, w: 8, h: 8 },
  ] }])
  assert(row?.kind === 'frame')
  const [badge, dot] = row.children
  assert(badge && dot)
  assert.partialDeepStrictEqual(row, { clip: false })
  assert.partialDeepStrictEqual(badge, { position: 'absolute', right: -4, y: -4 })
  const document: Design = { version: formatVersion, layers: [row] }
  assert.throws(() => edit(document, [{ op: 'align', ids: [badge.id, dot.id], align: 'left' }]), /Clear right/)
  const [updated] = edit(document, [
    { op: 'update', id: row.id, props: { clip: true } },
    { op: 'update', id: badge.id, props: { position: null, right: null, bottom: 8 } },
  ]).document.layers
  assert(updated?.kind === 'frame')
  assert.equal(updated.clip, true)
  assert.equal(updated.children[0]?.position, undefined)
  assert.equal(updated.children[0]?.right, undefined)
  assert.equal(updated.children[0]?.bottom, 8)
  for (const props of [{ position: 'fixed' }, { right: 2000000 }, { clip: 'no' }]) {
    assert.throws(() => edit(document, [{ op: 'update', id: badge.id, props }]))
  }
})

test('image radius, borders and objectPosition build, update and clear', () => {
  const [photo] = buildLayers([{ kind: 'image', asset: 'sunset', w: 48, h: 48, radius: 24, stroke: 2, border: '#ffffff', objectPosition: 'top' }])
  assert(photo?.kind === 'image')
  assert.partialDeepStrictEqual(photo, { radius: 24, stroke: 2, border: '#ffffff', objectPosition: 'top' })
  const document: Design = { version: formatVersion, layers: [photo] }
  const [updated] = edit(document, [{ op: 'update', id: photo.id, props: { radius: { tl: 8, tr: 8, br: 0, bl: 0 }, borderStyle: 'dashed', objectPosition: null } }]).document.layers
  assert(updated?.kind === 'image')
  assert.partialDeepStrictEqual(updated, { radius: { tl: 8, tr: 8, br: 0, bl: 0 }, borderStyle: 'dashed' })
  assert.equal(updated.objectPosition, undefined)
  for (const props of [{ objectPosition: 'middle' }, { radius: -1 }, { border: 'red' }, { stroke: { top: 1 } }]) {
    assert.throws(() => edit(document, [{ op: 'update', id: photo.id, props }]))
  }
})

test('weights clamp to the font range on insert, update and font changes, with warnings', () => {
  const warnings: OperationWarning[] = []
  const [layer] = buildLayers([{ kind: 'text', text: 'Serif', font: 'Lora', weight: 900 }], warnings)
  assert(layer?.kind === 'text')
  assert.equal(layer.weight, 700)
  assert.deepEqual(warnings.map(warning => [warning.layerId, warning.value, warning.message]), [[layer.id, 900, "Weight 900 is outside Lora's 400-700 range; using 700."]])
  const document: Design = { version: formatVersion, layers: [{ ...layer, font: 'Inter', weight: 300 }] }
  const changed = edit(document, [{ op: 'update', id: layer.id, props: { font: 'Playfair Display' } }])
  assert.equal(changed.document.layers[0]?.kind === 'text' && changed.document.layers[0].weight, 400)
  assert.deepEqual(changed.warnings.map(warning => warning.message), ["Weight 300 is outside Playfair Display's 400-900 range; using 400."])
  const fine = edit(document, [{ op: 'update', id: layer.id, props: { weight: 800 } }, { op: 'insert', layers: [{ kind: 'text', font: 'DM Sans', weight: 1000 }] }])
  assert.deepEqual(fine.warnings, [])
  assert.throws(() => edit(document, [{ op: 'update', id: layer.id, props: { weight: 1001 } }]))
})

test('runs build from runs alone, keep their styles when text changes, and clear with null', () => {
  const runs = [{ text: 'Read the ' }, { text: 'terms', weight: 700, href: 'https://example.com/terms' }, { text: ' now' }]
  const [layer] = buildLayers([{ kind: 'text', runs }])
  assert(layer?.kind === 'text')
  assert.equal(layer.text, 'Read the terms now')
  assert.deepEqual(layer.runs, runs)
  const document: Design = { version: formatVersion, layers: [layer] }
  const [retyped] = edit(document, [{ op: 'update', id: layer.id, props: { text: 'Read the terms today' } }]).document.layers
  assert(retyped?.kind === 'text')
  assert.deepEqual(retyped.runs, [{ text: 'Read the ' }, { text: 'terms', weight: 700, href: 'https://example.com/terms' }, { text: ' today' }])
  const [restyled] = edit(document, [{ op: 'update', id: layer.id, props: { runs: [{ text: 'Read ' }, { text: 'the terms now', italic: true }] } }]).document.layers
  assert(restyled?.kind === 'text')
  assert.equal(restyled.text, 'Read the terms now')
  assert.deepEqual(restyled.runs?.map(run => run.italic), [undefined, true])
  const [plain] = edit(document, [{ op: 'update', id: layer.id, props: { runs: null } }]).document.layers
  assert(plain?.kind === 'text')
  assert.equal(plain.runs, undefined)
  assert.equal(plain.text, 'Read the terms now')
  const [merged] = buildLayers([{ kind: 'text', text: 'Same', runs: [{ text: 'Sa', weight: 400 }, { text: 'me' }] }])
  assert(merged?.kind === 'text')
  assert.equal(merged.runs, undefined)
  for (const props of [{ text: 'Other', runs }, { runs: [] }, { runs: [{ text: '' }] }, { runs: [{ text: 'x', href: 'javascript:alert(1)' }] }, { runs: [{ text: 'x', font: 'Comic Sans' }] }]) {
    assert.throws(() => edit(document, [{ op: 'update', id: layer.id, props }]))
  }
  assert.throws(() => parseDesign({ version: formatVersion, layers: [{ ...layer, text: 'Different' }] }), /join/)
})

test('run weights clamp to the run font range with a warning', () => {
  const warnings: OperationWarning[] = []
  const [layer] = buildLayers([{ kind: 'text', runs: [{ text: 'Serif ', font: 'Lora', weight: 900 }, { text: 'sans', weight: 900 }] }], warnings)
  assert(layer?.kind === 'text')
  assert.deepEqual(layer.runs?.map(run => run.weight), [700, 900])
  assert.deepEqual(warnings.map(warning => warning.message), ["Weight 900 is outside Lora's 400-700 range; using 700."])
})

test('icon layers build with defaults, accept kebab-case and alias names, and reject unknown icons', () => {
  const [icon, alias] = buildLayers([{ kind: 'icon', icon: 'arrow-right', color: '#2f5bea80', w: 20, h: 20 }, { kind: 'icon', icon: 'edit' }])
  assert.partialDeepStrictEqual(icon, { kind: 'icon', name: 'Icon', icon: 'ArrowRight', color: '#2f5bea80', strokeWidth: 2, w: 20, h: 20, width: 'fixed' })
  assert.partialDeepStrictEqual(alias, { icon: 'SquarePen', color: '#202025', w: 24, h: 24 })
  assert(icon?.kind === 'icon')
  const document: Design = { version: formatVersion, layers: [icon] }
  const [updated] = edit(document, [{ op: 'update', id: icon.id, props: { icon: 'Bell', strokeWidth: 1.5, color: '#e5484d' } }]).document.layers
  assert.partialDeepStrictEqual(updated, { icon: 'Bell', strokeWidth: 1.5, color: '#e5484d' })
  assert.throws(() => buildLayers([{ kind: 'icon', icon: 'NoSuchIcon' }]), /Unknown icon NoSuchIcon/)
  for (const props of [{ icon: 'nope' }, { strokeWidth: 9 }, { fill: '#ffffff' }]) {
    assert.throws(() => edit(document, [{ op: 'update', id: icon.id, props }]))
  }
})
