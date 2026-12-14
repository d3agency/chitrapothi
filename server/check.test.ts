import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { after, test } from 'node:test'
import { exampleDocument } from '../src/examples.ts'
import { formatVersion, indexDesign, type Layer } from '../src/model.ts'
import { checkLayers, type Finding, type Rule } from './check.ts'
import { applyOperations, buildLayers, operationsSchema } from './operations.ts'
import { closeRenderer, renderFrame } from './render.ts'

after(closeRenderer)

async function check(root: Layer, scope = root.id) {
  const [inspected] = await renderFrame({ targets: [{ layer: root }], format: 'inspect', distDir: resolve('dist'), asset: () => undefined })
  assert(inspected)
  return checkLayers(root, scope, JSON.parse(inspected.bytes.toString('utf8')))
}

function build(layer: unknown) {
  const [root] = buildLayers([layer])
  assert(root)
  const ids = new Map([...indexDesign({ layers: [root] }).values()].map(({ layer }) => [layer.name, layer.id]))
  return { root, id: (name: string) => ids.get(name) ?? assert.fail(`No layer named ${name}`) }
}

function only(findings: Finding[], rule: Rule) {
  return findings.filter(finding => finding.rule === rule).map(finding => finding.layerId).sort()
}

async function applyFixes(root: Layer, findings: Finding[], rule: Rule) {
  const operations = operationsSchema.parse(findings.filter(f => f.rule === rule).map(f => f.fix ?? assert.fail(`No fix for ${f.layerId}`)))
  const [fixed] = applyOperations({ version: formatVersion, layers: [root] }, operations).document.layers
  assert(fixed)
  return only(await check(fixed), rule)
}

const text = (name: string, value: string, extra: object = {}) => ({ kind: 'text', name, text: value, fontSize: 16, ...extra })

test('the pricing card sample passes with zero findings', async () => {
  const [card] = exampleDocument('pricing-card').layers
  assert(card)
  assert.deepEqual(await check(card), [])
})

test('text-overflow: fixed-height text taller than its box', async () => {
  const { root, id } = build({ kind: 'frame', name: 'Card', w: 320, h: 240, children: [
    text('Body', 'Three short lines of copy that wrap inside a narrow box and overflow it.', { w: 160, h: 20 }),
    text('Caption', 'Fits', { w: 160, h: 40, y: 120 }),
  ] })
  const findings = await check(root)
  assert.deepEqual(only(findings, 'text-overflow'), [id('Body')])
  assert.deepEqual(findings.find(f => f.rule === 'text-overflow')?.fix, { op: 'update', id: id('Body'), props: { height: 'fit' } })
  assert.deepEqual(await applyFixes(root, findings, 'text-overflow'), [])
})

test('text-clipped: text wider than its column frame', async () => {
  const { root, id } = build({ kind: 'frame', name: 'Card', layout: 'column', w: 240, height: 'fit', padding: { top: 0, right: 20, bottom: 0, left: 20 }, children: [
    text('Headline', 'A headline set wider than the card', { w: 400 }),
    text('Body', 'Wraps inside the card', { width: 'fill' }),
  ] })
  const findings = await check(root)
  assert.deepEqual(only(findings, 'text-clipped'), [id('Headline')])
  assert.deepEqual(await applyFixes(root, findings, 'text-clipped'), [])
})

test('clipped: a child outside its free-layout frame is moved back inside', async () => {
  const { root, id } = build({ kind: 'frame', name: 'Card', w: 200, h: 200, stroke: 2, children: [
    { kind: 'rect', name: 'Badge', x: 180, y: 20, w: 40, h: 40 },
    { kind: 'rect', name: 'Swatch', x: 20, y: 20, w: 40, h: 40 },
  ] })
  const findings = await check(root)
  assert.deepEqual(only(findings, 'clipped'), [id('Badge')])
  assert.deepEqual(findings.find(f => f.rule === 'clipped')?.fix, { op: 'update', id: id('Badge'), props: { x: 156 } })
  assert.deepEqual(await applyFixes(root, findings, 'clipped'), [])
})

test('clipped: an absolute child past an auto layout frame suggests clip off, and a frame with clip off reports nothing', async () => {
  const { root, id } = build({ kind: 'frame', name: 'Avatars', layout: 'row', w: 200, h: 60, children: [
    { kind: 'frame', name: 'Avatar', layout: 'column', w: 40, h: 40, radius: 20, children: [
      { kind: 'rect', name: 'Badge', position: 'absolute', right: -4, y: -4, w: 12, h: 12 },
    ] },
    { kind: 'frame', name: 'Open avatar', layout: 'column', w: 40, h: 40, radius: 20, clip: false, children: [
      { kind: 'rect', name: 'Open badge', position: 'absolute', right: -4, y: -4, w: 12, h: 12 },
    ] },
  ] })
  const findings = await check(root)
  assert.deepEqual(only(findings, 'clipped'), [id('Badge')])
  assert.deepEqual(findings.find(f => f.rule === 'clipped')?.fix, { op: 'update', id: id('Avatar'), props: { clip: false } })
  assert.deepEqual(await applyFixes(root, findings, 'clipped'), [])
})

test('fixed-height-overflow: a fixed-height stack reports the frame, not each cut-off child', async () => {
  const { root, id } = build({ kind: 'frame', name: 'Panel', layout: 'column', w: 300, h: 80, padding: { top: 20, right: 0, bottom: 20, left: 0 }, gap: 12, children: [
    text('First', 'One'), text('Second', 'Two'), text('Third', 'Three'),
  ] })
  const findings = await check(root)
  assert.deepEqual(only(findings, 'fixed-height-overflow'), [id('Panel')])
  assert.deepEqual(only(findings, 'text-clipped'), [])
  assert.deepEqual(await applyFixes(root, findings, 'fixed-height-overflow'), [])
})

test('zero-size: fill inside a fit row, and empty text', async () => {
  const { root, id } = build({ kind: 'frame', name: 'Toolbar', layout: 'row', width: 'fit', height: 'fit', padding: 8, children: [
    text('Save', 'Save'), { kind: 'rect', name: 'Spacer', width: 'fill', h: 20 }, text('Caption', ''),
  ] })
  const findings = await check(root)
  assert.deepEqual(only(findings, 'zero-size'), [id('Spacer'), id('Caption')].sort())
  assert.deepEqual(findings.find(f => f.layerId === id('Caption'))?.fix, { op: 'delete', id: id('Caption') })
  assert.deepEqual(await applyFixes(root, findings, 'zero-size'), [])
})

test('hidden: one finding per hidden subtree', async () => {
  const { root, id } = build({ kind: 'frame', name: 'Card', layout: 'column', w: 300, height: 'fit', children: [
    text('Price', '$24'), text('Old price', '$30', { hidden: true }),
    { kind: 'frame', name: 'Promo', hidden: true, layout: 'column', children: [text('Promo text', 'Sale')] },
  ] })
  const findings = await check(root)
  assert.deepEqual(only(findings, 'hidden'), [id('Old price'), id('Promo')].sort())
  assert.deepEqual(await applyFixes(root, findings, 'hidden'), [])
})

test('low-contrast: WCAG AA on the fill below, with large text at 3:1 and text on images skipped', async () => {
  const { root, id } = build({ kind: 'frame', name: 'Card', w: 480, h: 320, fill: '#ffffff', children: [
    text('Hint', 'Light body copy', { color: '#949494', x: 20, y: 20 }),
    text('Heading', 'Large heading', { color: '#949494', fontSize: 28, x: 20, y: 50 }),
    { kind: 'rect', name: 'Backdrop', x: 20, y: 120, w: 200, h: 60, fill: '#222222' },
    text('Promo', 'Dark on dark', { color: '#444444', x: 30, y: 140 }),
    { kind: 'image', name: 'Photo', x: 240, y: 120, w: 200, h: 120 },
    text('Over photo', 'Caption', { color: '#ffffff', x: 250, y: 140 }),
  ] })
  const findings = await check(root)
  assert.deepEqual(only(findings, 'low-contrast'), [id('Hint'), id('Promo')].sort())
  assert.match(findings.find(f => f.layerId === id('Promo'))?.message ?? '', /"Backdrop"/)
  assert.deepEqual(await applyFixes(root, findings, 'low-contrast'), [])
})

test('low-contrast: each styled run is checked with its own color and weight, and the fix recolors that run', async () => {
  const { root, id } = build({ kind: 'frame', name: 'Card', w: 480, h: 200, fill: '#ffffff', children: [
    { kind: 'text', name: 'Terms', x: 20, y: 20, fontSize: 16, color: '#202025', runs: [{ text: 'Read the ' }, { text: 'faint terms', color: '#b0b0b0' }, { text: ' today' }] },
    { kind: 'text', name: 'Readable', x: 20, y: 80, fontSize: 16, color: '#202025', runs: [{ text: 'Plain ' }, { text: 'link', color: '#1f4fd1' }] },
  ] })
  const findings = await check(root)
  assert.deepEqual(only(findings, 'low-contrast'), [id('Terms')])
  assert.match(findings.find(f => f.rule === 'low-contrast')?.message ?? '', /^"faint terms" has contrast/)
  assert.deepEqual(await applyFixes(root, findings, 'low-contrast'), [])
})

test('low-contrast: alpha in text colors and fills blends with what is below', async () => {
  const { root, id } = build({ kind: 'frame', name: 'Card', w: 480, h: 280, fill: '#ffffff', children: [
    text('Faded', 'Quarter black copy', { color: '#00000040', x: 20, y: 20 }),
    text('Strong', 'Most of black', { color: '#000000cc', x: 20, y: 50 }),
    { kind: 'rect', name: 'Clear', x: 20, y: 100, w: 200, h: 60, fill: '#00000000' },
    text('On clear', 'White on nothing', { color: '#ffffff', x: 30, y: 120 }),
    { kind: 'rect', name: 'Overlay', x: 20, y: 180, w: 200, h: 60, fill: '#000000b3' },
    text('On overlay', 'White on 70% black', { color: '#ffffff', x: 30, y: 200 }),
    { kind: 'image', name: 'Photo', x: 240, y: 100, w: 200, h: 140 },
    { kind: 'rect', name: 'Scrim', x: 240, y: 180, w: 200, h: 60, fill: '#00000080' },
    text('On scrim', 'Caption', { color: '#ffffff', x: 250, y: 200 }),
  ] })
  const findings = await check(root)
  assert.deepEqual(only(findings, 'low-contrast'), [id('Faded'), id('On clear')].sort())
  assert.deepEqual(findings.find(f => f.layerId === id('Faded'))?.fix, { op: 'update', id: id('Faded'), props: { color: '#000000' } })
  assert.deepEqual(await applyFixes(root, findings, 'low-contrast'), [])
})

test('overlap: partially overlapping free-layout siblings, but not content on its background', async () => {
  const { root, id } = build({ kind: 'frame', name: 'Hero', w: 400, h: 300, children: [
    { kind: 'rect', name: 'Background', w: 400, h: 300 },
    text('Title', 'Title', { x: 20, y: 20, fontSize: 24 }),
    text('Subtitle', 'Subtitle', { x: 20, y: 30 }),
    { kind: 'rect', name: 'Card', x: 200, y: 150, w: 100, h: 100 },
    { kind: 'rect', name: 'Sticker', x: 280, y: 230, w: 40, h: 40 },
  ] })
  const findings = await check(root)
  assert.deepEqual(only(findings, 'overlap'), [id('Subtitle'), id('Sticker')].sort())
  assert.deepEqual(await applyFixes(root, findings, 'overlap'), [])
})

test('fractional: only coordinates and sizes the renderer uses', async () => {
  const { root, id } = build({ kind: 'frame', name: 'Board', w: 300.5, h: 200, x: 10.5, children: [
    { kind: 'rect', name: 'Chip', x: 10.25, y: 12, w: 40, h: 40 },
    { kind: 'frame', name: 'Stack', layout: 'column', x: 100, y: 10, w: 120, height: 'fit', children: [
      { kind: 'rect', name: 'Row', x: 3.3, w: 20.5, width: 'fill', h: 20 },
    ] },
  ] })
  const findings = await check(root)
  assert.deepEqual(only(findings, 'fractional'), [id('Board'), id('Chip')].sort())
  assert.deepEqual(findings.find(f => f.layerId === id('Chip'))?.fix, { op: 'update', id: id('Chip'), props: { x: 10 } })
  assert.deepEqual(await applyFixes(root, findings, 'fractional'), [])
})

test('missing-glyphs: text with characters the bundled font does not cover, fixed by dropping them', async () => {
  const { root, id } = build({ kind: 'frame', name: 'Features', layout: 'column', w: 320, height: 'fit', children: [
    text('Done', '✓ Done'),
    text('Rating', '★★★★★', { font: 'Geist' }),
    text('Next', 'Next  →  later\n→ Settings'),
    text('Covered', 'Café — “ok” • 5×3'),
  ] })
  const findings = await check(root)
  assert.deepEqual(only(findings, 'missing-glyphs'), [id('Done'), id('Rating'), id('Next')].sort())
  const rating = findings.find(f => f.layerId === id('Rating'))
  assert.match(rating?.message ?? '', /^Geist does not bundle "★" \(U\+2605\).*create_icon/)
  assert.equal(rating?.fix, undefined)
  const texts = Object.fromEntries(findings.filter(f => f.fix?.op === 'update').map(f => [f.name, f.fix?.op === 'update' && f.fix.props.text]))
  assert.deepEqual(texts, { Done: 'Done', Next: 'Next later\nSettings' })
  assert.deepEqual(await applyFixes(root, findings.filter(f => f.fix), 'missing-glyphs'), [id('Rating')])
})

test('default-name: frames, rects, images and HTML tag names, but not auto-named text', async () => {
  const { root, id } = build({ kind: 'frame', name: 'Sign in', layout: 'column', w: 320, height: 'fit', children: [
    { kind: 'frame', name: 'Frame', layout: 'row', height: 'fit', children: [text('Text', 'Continue')] },
    { kind: 'rect', name: 'Rectangle', width: 'fill', h: 1 },
    { kind: 'frame', name: 'div', layout: 'column', height: 'fit', children: [text('Forgot', 'Forgot password?')] },
    text('Text copy', 'Help'),
  ] })
  const findings = await check(root)
  assert.deepEqual(only(findings, 'default-name'), [id('Frame'), id('Rectangle'), id('div'), id('Text copy')].sort())
  const names = Object.fromEntries(findings.map(f => [f.name, f.fix?.op === 'update' && f.fix.props.name]))
  assert.deepEqual(names, { Frame: 'Continue group', Rectangle: 'Divider', div: 'Forgot password? group', 'Text copy': 'Help' })
  assert.deepEqual(await applyFixes(root, findings, 'default-name'), [])
})

test('a nested node reports only its own subtree but keeps the clipping context of its artboard', async () => {
  const { root, id } = build({ kind: 'frame', name: 'Page', layout: 'column', w: 300, h: 50, children: [
    { kind: 'frame', name: 'Header', layout: 'column', w: 300, height: 'fit', children: [
      { kind: 'frame', name: 'Frame', layout: 'row', width: 'fill', height: 'fit', children: [text('Title', 'Title')] },
    ] },
    { kind: 'frame', name: 'List', layout: 'column', w: 280, h: 40, children: [text('One', 'One'), text('Two', 'Two'), text('Three', 'Three')] },
  ] })
  assert.deepEqual((await check(root, id('List'))).map(f => [f.rule, f.layerId]), [['fixed-height-overflow', id('List')], ['clipped', id('List')]])
  assert.deepEqual((await check(root, id('Header'))).map(f => [f.rule, f.layerId]), [['default-name', id('Frame')]])
})
