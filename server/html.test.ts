import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { formatVersion, maxDepth, parseDesign, type Layer } from '../src/model.ts'
import { importHtml } from './html.ts'

function editable(html: string) {
  const { layers, warnings } = importHtml(html)
  assert.deepEqual(warnings, [])
  assert.deepEqual(parseDesign({ version: formatVersion, layers }).layers, layers)
  return layers
}

test('a card imports as named, editable auto layout with styled children', () => {
  const [card] = editable(`
    <section layer-name="Plan" style="display:flex;flex-direction:column;width:360px;
      background:#fff;border:1px solid #abc;border-radius:16px;padding:20px 24px;
      gap:12px;font-family:'Lora',serif;color:rgb(12, 16, 32)">
      <h1 style="line-height:42px;font-size:28px;letter-spacing:-.5px">Design &amp; build</h1>
      <p style="text-align:right; text-decoration:underline">First line<br>Second line</p>
      <div style="display:flex;align-items:center;justify-content:space-between">
        <span style="font-weight:600;flex:1">Pro</span>
        <button style="padding:8px 12px;background-color:#123456;color:white">Buy</button>
      </div>
    </section>`)
  assert(card?.kind === 'frame')
  assert.partialDeepStrictEqual(card, {
    name: 'Plan', layout: 'column', w: 360, width: 'fixed', height: 'fit', gap: 12, padding: { top: 20, right: 24, bottom: 20, left: 24 },
    fill: '#ffffff', stroke: 1, border: '#aabbcc', radius: 16,
  })
  assert.equal(card.children.length, 3)
  const [heading, paragraph, row] = card.children
  assert.partialDeepStrictEqual(heading, {
    kind: 'text', text: 'Design & build', font: 'Lora', fontSize: 28, weight: 700,
    color: '#0c1020', lineHeight: 1.5, letterSpacing: -.5, width: 'fill',
  })
  assert.partialDeepStrictEqual(paragraph, {
    kind: 'text', text: 'First line\nSecond line', align: 'right', decoration: 'underline',
  })
  assert(row?.kind === 'frame')
  assert.partialDeepStrictEqual(row, {
    layout: 'row', transparent: true, align: 'center', justify: 'space-between', width: 'fill',
  })
  assert.partialDeepStrictEqual(row.children[0], { kind: 'text', text: 'Pro', weight: 600, width: 'fill' })
  const button = row.children[1]
  assert(button?.kind === 'frame')
  assert.partialDeepStrictEqual(button, { fill: '#123456', padding: { top: 8, right: 12, bottom: 8, left: 12 }, align: 'center' })
  assert.partialDeepStrictEqual(button.children[0], { kind: 'text', text: 'Buy', color: '#ffffff' })
})

test('shadow, gradient, opacity and image radius stay editable', () => {
  const digest = 'ab'.repeat(32)
  const [box, cover] = editable(`
    <div style="background:linear-gradient(135deg,#fff 0%,#fa0 100%);opacity:.8;
      box-shadow:0 6px 18px -2px rgba(24, 16, 12, .25)">
      <img alt="Photo" src="${digest}" width="96" height="96" style="border-radius:50%">
    </div>
    <img src="sunset" width="80" style="object-fit:contain;width:100%;height:150px">`)
  assert(box?.kind === 'frame')
  assert.partialDeepStrictEqual(box, {
    gradient: { angle: 135, from: '#ffffff', to: '#ffaa00' },
    shadow: { x: 0, y: 6, blur: 18, spread: -2, color: '#18100c', opacity: .25 }, opacity: .8,
  })
  assert.partialDeepStrictEqual(box.children[0], { kind: 'image', name: 'Photo', asset: digest, radius: 48, w: 96, h: 96 })
  assert.partialDeepStrictEqual(cover, { kind: 'image', asset: 'sunset', width: 'fill', h: 150, fit: 'contain' })
})

test('img border-radius, borders and object-position import onto the image, and a background or padding keeps a wrapper frame', () => {
  const [round, framed, padded, ...spots] = editable(`
    <img layer-name="Avatar" src="sunset" style="width:48px;height:48px;border-radius:50%;object-fit:cover;object-position:top">
    <img layer-name="Framed" src="sunset" style="width:120px;height:80px;border:2px dashed #e3e6ec;border-radius:8px 8px 0 0;object-position:right bottom">
    <img layer-name="Padded" src="sunset" style="width:80px;height:80px;padding:4px;background:#fff;border-radius:12px">
    <img src="sunset" style="width:40px;height:40px;object-position:0% 100%">
    <img src="sunset" style="width:40px;height:40px;object-position:center">`)
  assert.partialDeepStrictEqual(round, { kind: 'image', name: 'Avatar', radius: 24, objectPosition: 'top' })
  assert.equal(round?.kind === 'image' && round.stroke, undefined)
  assert.partialDeepStrictEqual(framed, { kind: 'image', stroke: 2, border: '#e3e6ec', borderStyle: 'dashed', radius: { tl: 8, tr: 8, br: 0, bl: 0 }, objectPosition: 'bottom-right' })
  assert(padded?.kind === 'frame')
  assert.partialDeepStrictEqual(padded, { name: 'Padded', radius: 12, padding: 4 })
  assert.deepEqual(spots.map(layer => layer.kind === 'image' && layer.objectPosition), ['bottom-left', undefined])
  const { warnings } = importHtml('<img src="sunset" style="width:40px;height:40px;object-position:10px 20px">')
  assert.deepEqual(warnings.map(w => [w.property, w.value]), [['object-position', '10px 20px']])
})

test('alpha colors import as #rrggbbaa for fills, borders, text, decorations and gradient stops', () => {
  const [overlay, glass, fade, solid] = editable(`
    <div layer-name="Overlay" style="background:rgba(15, 23, 42, .5);border:1px solid #0000001a">
      <p style="color:rgb(0 0 0 / 60%);text-decoration:underline hsla(220, 14%, 96%, .8)">Muted</p>
    </div>
    <div layer-name="Glass" style="background-color:hsl(220 14% 96% / 0.8);border-color:#fff8;border-width:1px;color:#0008">
      <span>Label</span>
    </div>
    <div layer-name="Fade" style="background:linear-gradient(180deg, transparent, rgba(0,0,0,.6))">Caption</div>
    <div layer-name="Solid" style="background:rgba(18, 52, 86, 1);border:2px solid hsl(0, 100%, 50%);color:#abcdef">Opaque</div>`)
  assert(overlay?.kind === 'frame' && glass?.kind === 'frame' && fade?.kind === 'frame' && solid?.kind === 'frame')
  assert.partialDeepStrictEqual(overlay, { fill: '#0f172a80', transparent: false, stroke: 1, border: '#0000001a' })
  assert.partialDeepStrictEqual(overlay.children[0], { kind: 'text', color: '#00000099', decorationColor: '#f3f4f6cc' })
  assert.partialDeepStrictEqual(glass, { fill: '#f3f4f6cc', border: '#ffffff88', stroke: 1 })
  assert.partialDeepStrictEqual(glass.children[0], { kind: 'text', color: '#00000088' })
  assert.partialDeepStrictEqual(fade, { transparent: false, gradient: { angle: 180, from: '#00000000', to: '#00000099' } })
  assert.partialDeepStrictEqual(solid, { fill: '#123456', border: '#ff0000', stroke: 2 })
  assert.partialDeepStrictEqual(solid.children[0], { kind: 'text', color: '#abcdef' })
})

test('fully transparent backgrounds skip the fill, and malformed alpha colors warn', () => {
  const [clear] = editable('<div layer-name="Clear" style="display:flex;background:rgba(0,0,0,0)"><span>Text</span></div>')
  assert.partialDeepStrictEqual(clear, { transparent: true, fill: '#ffffff' })
  const { layers, warnings } = importHtml('<p style="color:rgba(0,0,0,1.5);background:rgb(300 0 0);border-color:hsl(0 0% 0% / 1 / 2)">Text</p>')
  assert.partialDeepStrictEqual(layers[0], { color: '#202025' })
  assert.deepEqual(warnings.map(w => w.property).sort(), ['background', 'border-color', 'color'])
  assert(warnings.every(w => w.suggestion.includes('rgba()')))
})

test('padding imports one to four values, logical pairs and per-side longhands', () => {
  const frames = editable(`
    <div layer-name="One" style="display:flex;padding:12px"><span>A</span></div>
    <div layer-name="Two" style="display:flex;padding:8px 16px"><span>A</span></div>
    <div layer-name="Three" style="display:flex;padding:4px 8px 12px"><span>A</span></div>
    <div layer-name="Four" style="display:flex;padding:4px 8px 12px 16px"><span>A</span></div>
    <div layer-name="Logical" style="display:flex;padding-block:2px 6px;padding-inline:10px"><span>A</span></div>
    <div layer-name="Longhand" style="display:flex;padding:8px;padding-top:0;padding-left:24px"><span>A</span></div>`)
  assert.deepEqual(frames.map(layer => layer.kind === 'frame' && [layer.name, layer.padding]), [
    ['One', 12],
    ['Two', { top: 8, right: 16, bottom: 8, left: 16 }],
    ['Three', { top: 4, right: 8, bottom: 12, left: 8 }],
    ['Four', { top: 4, right: 8, bottom: 12, left: 16 }],
    ['Logical', { top: 2, right: 10, bottom: 6, left: 10 }],
    ['Longhand', { top: 0, right: 8, bottom: 8, left: 24 }],
  ])
})

test('borders import per side from shorthands, side shorthands and longhands, with one color and style', () => {
  const frames = editable(`
    <div layer-name="Divider" style="display:flex;border-bottom:1px solid #e3e6ec"><span>A</span></div>
    <div layer-name="Card" style="display:flex;border:1px solid rgba(0,0,0,.1);border-top:none"><span>A</span></div>
    <div layer-name="Widths" style="display:flex;border-style:dashed;border-color:#ccc;border-width:1px 2px 3px 4px"><span>A</span></div>
    <div layer-name="Longhand" style="display:flex;border:2px solid #333;border-left-width:6px;border-right-style:none"><span>A</span></div>
    <div layer-name="Tab" style="display:flex;border-top:thick dashed #2f5bea"><span>A</span></div>
    <div layer-name="Plain" style="display:flex;border:1px solid;color:#123456"><span>A</span></div>
    <div layer-name="None" style="display:flex;border:none"><span>A</span></div>`)
  const pick = (layer: Layer | undefined) => layer?.kind === 'frame' && { name: layer.name, stroke: layer.stroke, border: layer.border, borderStyle: layer.borderStyle }
  assert.deepEqual(frames.map(pick), [
    { name: 'Divider', stroke: { top: 0, right: 0, bottom: 1, left: 0 }, border: '#e3e6ec', borderStyle: undefined },
    { name: 'Card', stroke: { top: 0, right: 1, bottom: 1, left: 1 }, border: '#0000001a', borderStyle: undefined },
    { name: 'Widths', stroke: { top: 1, right: 2, bottom: 3, left: 4 }, border: '#cccccc', borderStyle: 'dashed' },
    { name: 'Longhand', stroke: { top: 2, right: 0, bottom: 2, left: 6 }, border: '#333333', borderStyle: undefined },
    { name: 'Tab', stroke: { top: 5, right: 0, bottom: 0, left: 0 }, border: '#2f5bea', borderStyle: 'dashed' },
    { name: 'Plain', stroke: 1, border: '#123456', borderStyle: undefined },
    { name: 'None', stroke: 0, border: '#c9cad3', borderStyle: undefined },
  ])
})

test('sides with different border colors or styles keep one with a warning, and dotted borders warn', () => {
  const { layers, warnings } = importHtml(`<div layer-name="Mixed" style="display:flex;border-top:1px solid #ff0000;border-bottom:2px dashed #0000ff"><span>A</span></div>
    <div layer-name="Dotted" style="display:flex;border:1px dotted #000"><span>A</span></div>`)
  assert.partialDeepStrictEqual(layers[0], { stroke: { top: 1, right: 0, bottom: 2, left: 0 }, border: '#ff0000' })
  assert.partialDeepStrictEqual(layers[1], { stroke: 0 })
  assert.deepEqual(warnings.map(w => [w.property, w.value]), [
    ['border-color', '#ff0000 #0000ff'], ['border-style', 'solid dashed'], ['border', '1px dotted #000'],
  ])
  assert.match(warnings[2]?.suggestion ?? '', /solid\|dashed/)
})

test('border-radius imports one to four values, 50% and per-corner longhands', () => {
  const frames = editable(`
    <div layer-name="One" style="display:flex;border-radius:8px"><span>A</span></div>
    <div layer-name="Two" style="display:flex;border-radius:8px 0"><span>A</span></div>
    <div layer-name="Three" style="display:flex;border-radius:12px 4px 0"><span>A</span></div>
    <div layer-name="Four" style="display:flex;border-radius:1px 2px 3px 4px"><span>A</span></div>
    <div layer-name="Tab" style="display:flex;border-top-left-radius:8px;border-top-right-radius:8px"><span>A</span></div>
    <div layer-name="Pill" style="display:flex;width:80px;height:32px;border-radius:50% 50% 0 0"><span>A</span></div>`)
  assert.deepEqual(frames.map(layer => layer.kind === 'frame' && [layer.name, layer.radius]), [
    ['One', 8],
    ['Two', { tl: 8, tr: 0, br: 8, bl: 0 }],
    ['Three', { tl: 12, tr: 4, br: 0, bl: 4 }],
    ['Four', { tl: 1, tr: 2, br: 3, bl: 4 }],
    ['Tab', { tl: 8, tr: 8, br: 0, bl: 0 }],
    ['Pill', { tl: 16, tr: 16, br: 0, bl: 0 }],
  ])
  assert.equal(importHtml('<div style="border-radius:8px / 4px">A</div>').warnings[0]?.property, 'border-radius')
})

test('min and max sizes, flex-wrap and two-value gaps import onto frames, text and images', () => {
  const { layers, warnings } = importHtml(`
    <div layer-name="Tags" style="display:flex;flex-wrap:wrap;gap:8px 12px;max-width:320px">
      <p style="min-width:40px;max-width:120px">Design</p>
      <img src="sunset" style="width:100%;min-height:48px;max-height:none">
    </div>
    <div layer-name="Grid" style="display:flex;flex-wrap:wrap;row-gap:4px;column-gap:4px"><span>A</span></div>
    <div layer-name="Stack" style="display:flex;flex-direction:column;flex-wrap:wrap;gap:6px 10px;min-height:200px"><span>A</span></div>
    <div layer-name="Bad" style="display:flex;flex-wrap:wrap-reverse;max-width:50%;min-height:auto"><span>A</span></div>`)
  const pick = (layer: Layer | undefined) => layer && Object.fromEntries(Object.entries(layer)
    .filter(([key]) => ['name', 'kind', 'gap', 'wrap', 'rowGap', 'minW', 'maxW', 'minH', 'maxH'].includes(key)))
  const [tags, grid, stack, bad] = layers
  assert(tags?.kind === 'frame')
  assert.deepEqual([tags, ...tags.children, grid, stack, bad].map(pick), [
    { kind: 'frame', name: 'Tags', gap: 12, wrap: true, rowGap: 8, maxW: 320 },
    { kind: 'text', name: 'Design', minW: 40, maxW: 120 },
    { kind: 'image', name: 'Image', minH: 48 },
    { kind: 'frame', name: 'Grid', gap: 4, wrap: true },
    { kind: 'frame', name: 'Stack', gap: 6, minH: 200 },
    { kind: 'frame', name: 'Bad', gap: 0 },
  ])
  assert.deepEqual(warnings.map(w => [w.property, w.value]), [['flex-wrap', 'wrap'], ['flex-wrap', 'wrap-reverse'], ['max-width', '50%']])
  assert.deepEqual(parseDesign({ version: formatVersion, layers }).layers, layers)
})

test('position:absolute imports with top/left as x/y and right/bottom as anchors, and overflow:visible turns clip off', () => {
  const { layers, warnings } = importHtml(`
    <div layer-name="Avatar" style="display:flex;position:relative;width:40px;height:40px;overflow:visible">
      <img src="sunset" style="width:40px;height:40px">
      <span layer-name="Badge" style="position:absolute;top:-4px;right:-4px;width:12px;height:12px;background:#e5484d;border-radius:50%"></span>
      <p layer-name="Count" style="position:absolute;left:2px;bottom:0">3</p>
      <div layer-name="Stretch" style="display:flex;position:absolute;left:0;right:0;top:0;width:100%"><span>A</span></div>
    </div>
    <div layer-name="Sticky" style="display:flex;position:sticky;top:0;overflow:scroll"><span>A</span></div>`)
  const [avatar, sticky] = layers
  assert(avatar?.kind === 'frame')
  const pick = (layer: Layer | undefined) => layer && Object.fromEntries(Object.entries(layer)
    .filter(([key]) => ['kind', 'name', 'position', 'x', 'y', 'right', 'bottom', 'clip', 'width'].includes(key)))
  assert.deepEqual([avatar, ...avatar.children].map(pick), [
    { kind: 'frame', name: 'Avatar', x: 0, y: 0, width: 'fixed', clip: false },
    { kind: 'image', name: 'Image', x: 0, y: 0, width: 'fixed' },
    { kind: 'frame', name: 'Badge', position: 'absolute', x: 0, y: -4, right: -4, width: 'fixed' },
    { kind: 'text', name: 'Count', position: 'absolute', x: 2, y: 0, bottom: 0, width: 'fit' },
    { kind: 'frame', name: 'Stretch', position: 'absolute', x: 0, y: 0, width: 'fit' },
  ])
  assert.equal(sticky?.kind === 'frame' && sticky.clip, undefined)
  assert.deepEqual(warnings.map(w => [w.property, w.value]), [['right', undefined], ['position', 'sticky'], ['overflow', 'scroll'], ['top', '0']])
  assert.deepEqual(parseDesign({ version: formatVersion, layers }).layers, layers)
})

test('Lucide svg, data-icon and data-lucide import as icon layers with color, size and stroke width', () => {
  const [button, bell, edit, link] = editable(`
    <button layer-name="Next" style="display:flex;gap:8px;align-items:center;color:#2f5bea"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-arrow-right" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>Next</button>
    <svg layer-name="Alerts" data-icon="bell" style="color:rgb(0 0 0 / 50%);opacity:.8"></svg>
    <i data-lucide="edit" stroke="#e5484d"></i>
    <p>Read more <svg data-icon="chevron-right" width="12" height="12"></svg></p>`)
  assert(button?.kind === 'frame' && link?.kind === 'frame')
  assert.partialDeepStrictEqual(button.children[0], { kind: 'icon', icon: 'ArrowRight', name: 'ArrowRight icon', color: '#2f5bea', strokeWidth: 1.5, w: 16, h: 16, width: 'fixed', height: 'fixed' })
  assert.partialDeepStrictEqual(bell, { kind: 'icon', icon: 'Bell', name: 'Alerts', color: '#00000080', strokeWidth: 2, w: 24, h: 24, opacity: .8 })
  assert.partialDeepStrictEqual(edit, { kind: 'icon', icon: 'SquarePen', color: '#e5484d' })
  assert.equal(link.layout, 'row')
  assert.partialDeepStrictEqual(link.children[1], { kind: 'icon', icon: 'ChevronRight', w: 12, h: 12 })
})

test('unknown icons and plain inline svg warn instead of failing the import', () => {
  const { layers, warnings } = importHtml('<div style="display:flex"><svg data-icon="not-an-icon"></svg><svg viewBox="0 0 10 10"><path d="M0 0h10"/></svg><span>Label</span></div>')
  assert(layers[0]?.kind === 'frame')
  assert.deepEqual(layers[0].children.map(layer => layer.kind), ['text'])
  assert.deepEqual(warnings.map(w => w.message), ['Skipped unknown icon not-an-icon.', 'Skipped unsupported element <svg> and its content.'])
  assert.match(warnings[1]?.suggestion ?? '', /data-icon/)
  assert.partialDeepStrictEqual(importHtml('<svg data-icon="house"></svg>').layers[0], { kind: 'icon', icon: 'House' })
})

test('inline text runs retain spacing, inheritance, and literal markup', () => {
  const [line, rule, text] = editable('<p style="font-size:18px">Hello <strong>world</strong>!</p><hr>&lt;script&gt;')
  assert(line?.kind === 'text')
  assert.partialDeepStrictEqual(line, { text: 'Hello world!', fontSize: 18, weight: 400 })
  assert.deepEqual(line.runs, [{ text: 'Hello ' }, { text: 'world', weight: 700 }, { text: '!' }])
  assert.partialDeepStrictEqual(rule, { kind: 'rect', h: 1 })
  assert.partialDeepStrictEqual(text, { kind: 'text', text: '<script>' })
})

test('unsupported markup and style values are reported and cannot leak into layers', () => {
  const { layers, warnings } = importHtml(`
    <style>p { color: red }</style><custom-element>Ignore me</custom-element>
    <p class="ignored" style="position:fixed;color:var(--bad);font-size:5000px">Visible</p>`)
  assert.equal(layers.length, 1)
  assert.partialDeepStrictEqual(layers[0], { text: 'Visible', fontSize: 16, color: '#202025' })
  for (const key of ['style', 'custom-element', 'class', 'position', 'color', 'font-size']) {
    assert(warnings.some(({ attribute, property, message }) => [attribute, property, message].join(' ').includes(key)), key)
  }
  assert.deepEqual(parseDesign({ version: formatVersion, layers }).layers, layers)
})

test('active content and untrusted resources are rejected', () => {
  for (const html of [
    '<script>alert(1)</script>', '<div onclick="run()">A</div>', '<iframe src="x"></iframe>',
    '<p>Hello</p><template><script>run()</script></template>',
    '<svg onload="run()"></svg><div>Other content</div>',
    '<img src="https://example.test/photo">', '<img src="data:image/png;base64,AA">',
    '<img src="sunset" srcset="/x">', '<img src="../private">', '<img src="abc">',
    '<div style="background: url(https://example.test/image)"></div>',
  ]) assert.throws(() => importHtml(html), /resource|handlers|Image src/i)
})

test('empty, deep and oversized fragments fail before producing a partial edit', () => {
  assert.throws(() => importHtml(' <!-- empty --> '), /^Error: HTML contains no supported content\.$/)
  assert.throws(() => importHtml('<svg width="16" height="16"><path d="M0 0h16v16z"/></svg>'),
    /^Error: HTML contains no supported content\. svg: Skipped unsupported element <svg> and its content\. .*find_icons.*create_icon/)
  assert.throws(() => importHtml('<svg data-icon="not-an-icon"></svg>'), /svg: Skipped unknown icon not-an-icon\. Use a Lucide name from find_icons/)
  assert.deepEqual(importHtml('<svg class="lucide lucide-arrow-right" width="16" height="16"><path d="M5 12h14"/></svg>').layers.map(layer => layer.kind), ['icon'])
  assert.throws(() => importHtml('<div>'.repeat(maxDepth + 1)), /nested/)
  assert.throws(() => importHtml('x'.repeat(50001)), /text layer/)
  assert.throws(() => importHtml('<img src="sunset">'.repeat(1001)), /1000 elements/)
  assert.throws(() => importHtml(' '.repeat(100001)), /too large/)
})

test('font-family picks the first bundled family and maps system stacks with a warning', () => {
  const pick = (stack: string) => {
    const { layers, warnings } = importHtml(`<p style="font-family:${stack}">Aa</p>`)
    const [layer] = layers
    assert(layer?.kind === 'text')
    return [layer.font, warnings.map(warning => warning.message)]
  }
  assert.deepEqual(pick(`-apple-system, 'Source Serif 4', serif`), ['Source Serif 4', []])
  assert.deepEqual(pick("'plus jakarta sans'"), ['Plus Jakarta Sans', []])
  assert.deepEqual(pick('system-ui, sans-serif'), ['Inter', ['Font system-ui is not bundled; using Inter.']])
  assert.deepEqual(pick('Georgia, serif'), ['Source Serif 4', ['Font georgia is not bundled; using Source Serif 4.']])
  assert.deepEqual(pick('ui-monospace, Menlo, monospace'), ['JetBrains Mono', ['Font ui-monospace is not bundled; using JetBrains Mono.']])
  assert.deepEqual(pick('Comic Sans MS'), ['Inter', ['Unsupported font-family value; used the default.']])
})

test('text-decoration shorthand and longhands import every decoration field', () => {
  const decoration = (style: string, inner = 'Link') => {
    const [layer] = editable(`<p style="${style}">${inner}</p>`)
    assert(layer?.kind === 'text')
    const { decoration, decorationStyle, decorationColor, decorationThickness, underlineOffset } = layer
    return { decoration, decorationStyle, decorationColor, decorationThickness, underlineOffset }
  }
  const none = { decorationStyle: undefined, decorationColor: undefined, decorationThickness: undefined, underlineOffset: undefined }
  assert.deepEqual(decoration('text-decoration:underline wavy #f00 2px'),
    { ...none, decoration: 'underline', decorationStyle: 'wavy', decorationColor: '#ff0000', decorationThickness: 2 })
  assert.deepEqual(decoration('text-decoration:rgb(0, 128, 255) dotted line-through underline'),
    { ...none, decoration: 'underline line-through', decorationStyle: 'dotted', decorationColor: '#0080ff' })
  assert.deepEqual(decoration('text-decoration:underline'), { ...none, decoration: 'underline' })
  assert.deepEqual(decoration('text-decoration:none'), { ...none, decoration: 'none' })
  assert.deepEqual(decoration(
    'text-decoration-line:underline;text-decoration-style:dashed;text-decoration-color:#123456;' +
    'text-decoration-thickness:1.5px;text-underline-offset:4px'),
  { decoration: 'underline', decorationStyle: 'dashed', decorationColor: '#123456', decorationThickness: 1.5, underlineOffset: 4 })
  assert.deepEqual(decoration('text-decoration:underline double red 3px;text-decoration-color:currentColor;' +
    'text-decoration-thickness:auto;text-underline-offset:auto'), { ...none, decoration: 'underline', decorationStyle: 'double' })
  assert.deepEqual(decoration('text-decoration-line:line-through underline;text-underline-offset:-2px'),
    { ...none, decoration: 'underline line-through', underlineOffset: -2 })
})

test('nested u and s combine, and unsupported decoration values warn', () => {
  const [line] = editable('<p><s>Old <u>price</u></s></p>')
  const strike = line?.kind === 'frame' ? line.children[0] : undefined
  assert(strike?.kind === 'text')
  assert.partialDeepStrictEqual(strike, { text: 'Old price', decoration: 'line-through' })
  assert.deepEqual(strike.runs, [{ text: 'Old ' }, { text: 'price', decoration: 'underline line-through' }])
  for (const style of ['text-decoration:overline', 'text-decoration:underline blink', 'text-decoration-style:groovy',
    'text-decoration-color:var(--x)', 'text-decoration-thickness:500px', 'text-underline-offset:1em']) {
    const { warnings } = importHtml(`<p style="${style}">A</p>`)
    assert(warnings.some(warning => warning.property === style.split(':')[0]), style)
  }
})

test('em, i and font-style import as italic, and text-transform as typed', () => {
  const text = (html: string) => {
    const [layer] = editable(html)
    const found = layer?.kind === 'frame' ? layer.children[0] : layer
    assert(found?.kind === 'text')
    return found
  }
  assert.equal(text('<em>Quote</em>').italic, true)
  assert.equal(text('<i>Quote</i>').italic, true)
  assert.equal(text('<p style="font-style:italic">Quote</p>').italic, true)
  assert.equal(text('<p style="font-style:oblique 10deg">Quote</p>').italic, true)
  assert.equal(text('<em style="font-style:normal">Upright</em>').italic, false)
  assert.equal(text('<p>Plain</p>').italic, undefined)
  for (const value of ['uppercase', 'lowercase', 'capitalize', 'none'] as const) {
    assert.equal(text(`<span style="text-transform:${value}">Label</span>`).textTransform, value)
  }
  const { layers, warnings } = importHtml('<p style="font-family:Manrope;font-style:italic">Upright</p><p style="text-transform:full-width">X</p>')
  assert.partialDeepStrictEqual(layers[0], { font: 'Manrope', italic: true })
  assert.deepEqual(warnings.map(warning => warning.message), ['Manrope has no italic; the text stays upright.', 'Unsupported text-transform value; used the default.'])
})

test('line clamps and one-line ellipsis import as maxLines on that element only', () => {
  const [clamped] = editable('<p style="display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden">Long text</p>')
  assert.partialDeepStrictEqual(clamped, { kind: 'text', maxLines: 2 })
  assert.partialDeepStrictEqual(editable('<p style="line-clamp:3">Long text</p>')[0], { kind: 'text', maxLines: 3 })
  assert.partialDeepStrictEqual(editable('<p style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">One line</p>')[0], { kind: 'text', maxLines: 1 })
  assert.partialDeepStrictEqual(editable('<div style="-webkit-line-clamp:2">Card intro</div>')[0], { kind: 'frame', children: [{ kind: 'text', maxLines: 2 }] })
  const [card] = editable('<div style="-webkit-line-clamp:2">Intro <strong>bold</strong></div>')
  assert(card?.kind === 'frame')
  assert.partialDeepStrictEqual(card.children, [{ kind: 'text', text: 'Intro bold', maxLines: 2 }])
  const mixed = importHtml('<div style="-webkit-line-clamp:2">Intro <span style="background:#eeeeee">badge</span></div>')
  const [boxed] = mixed.layers
  assert(boxed?.kind === 'frame')
  assert.deepEqual(boxed.children.map(layer => layer.kind === 'text' ? layer.maxLines : layer.kind), [undefined, 'frame'])
  assert.deepEqual(mixed.warnings.map(warning => [warning.message, warning.layerId]), [['Line clamp applies only to an element with plain text; ignored on mixed inline content.', boxed.id]])
  assert(importHtml('<p style="-webkit-line-clamp:500">X</p>').warnings.some(warning => warning.property === '-webkit-line-clamp'))
})

test('every warning names its element, what was dropped or ignored, a suggestion and the layer it landed on', () => {
  const { layers, warnings } = importHtml(`
    <section layer-name="Pricing" class="card" data-x="1" style="display:flex;flex-direction:column;max-width:50%;cursor:pointer;padding:1px 2px 3px 4px 5px">
      <div style="margin:8px;font-family:Georgia">A</div>
      <div><em style="font-family:Manrope">B</em></div>
      <svg></svg>
      <p style="color:var(--ink);bad">Price</p>
    </section>`)
  const [card] = layers
  assert(card?.kind === 'frame')
  const [first, second, price] = card.children
  assert(first?.kind === 'frame' && second?.kind === 'frame' && price?.kind === 'text')
  const root = 'section[layer-name="Pricing"]'
  const pick = ({ severity, element, attribute, property, value, layerId }: typeof warnings[number]) =>
    ({ severity, element, ...(attribute && { attribute }), ...(property && { property }), ...(value && { value }), layerId })
  assert.deepEqual(warnings.map(pick), [
    { severity: 'dropped', element: root, attribute: 'class', layerId: card.id },
    { severity: 'ignored', element: root, attribute: 'data-x', layerId: card.id },
    { severity: 'dropped', element: root, property: 'max-width', value: '50%', layerId: card.id },
    { severity: 'dropped', element: root, property: 'padding', value: '1px 2px 3px 4px 5px', layerId: card.id },
    { severity: 'ignored', element: root, property: 'cursor', value: 'pointer', layerId: card.id },
    { severity: 'dropped', element: `${root} > div:nth-of-type(1)`, property: 'font-family', value: 'georgia', layerId: first.id },
    { severity: 'dropped', element: `${root} > div:nth-of-type(1)`, property: 'margin', value: '8px', layerId: first.id },
    { severity: 'dropped', element: `${root} > div:nth-of-type(2) > em`, property: 'font-style', value: 'italic', layerId: second.children[0]?.id },
    { severity: 'dropped', element: `${root} > svg`, layerId: card.id },
    { severity: 'dropped', element: `${root} > p`, value: 'bad', layerId: price.id },
    { severity: 'dropped', element: `${root} > p`, property: 'color', value: 'var(--ink)', layerId: price.id },
  ])
  for (const warning of warnings) {
    assert(warning.message && warning.suggestion, JSON.stringify(warning))
  }
  assert.match(warnings[2]?.suggestion ?? '', /Percentages other than 100%/)
  assert.match(warnings[8]?.suggestion ?? '', /create_icon/)
})

test('characters outside the bundled Latin subset warn with the font and the characters', () => {
  const { layers: [done], warnings } = importHtml('<p style="font-family:Lora">✓ Done → next ✓</p>')
  assert.deepEqual(warnings.map(({ severity, element, value, layerId, suggestion }) => ({ severity, element, value, layerId, suggestion })), [
    { severity: 'dropped', element: 'p', value: '✓→', layerId: done?.id, suggestion: 'Use an icon (create_icon) or a character the font covers.' },
  ])
  assert.match(warnings[0]?.message ?? '', /^Lora does not bundle "✓" \(U\+2713\), "→" \(U\+2192\)/)
  editable('<p>Café — “quoted” • 5×3 ½ €10 ↑</p>')
})

test('the production fixtures import with zero warnings', () => {
  const dir = resolve(import.meta.dirname, 'fixtures/html')
  const files = readdirSync(dir).filter(name => name.endsWith('.html'))
  assert.equal(files.length, 10)
  for (const file of files) assert.deepEqual(importHtml(readFileSync(resolve(dir, file), 'utf8')).warnings, [], file)
})

test('links, buttons and labels keep their semantic attributes and resets without warnings', () => {
  const [nav] = editable(`<nav role="navigation" aria-label="Main" style="display:flex;margin:0;margin-top:0;margin-block:0 0">
    <a href="/pricing" target="_blank" rel="noopener" title="Pricing" tabindex="0" style="margin:0">Pricing</a>
    <button type="button" disabled aria-pressed="false">Save</button>
    <label for="email">Email</label></nav>`)
  assert.equal(nav?.name, 'Main')
  const { warnings } = importHtml('<p data-x="1" style="margin-top:8px">Hi</p>')
  assert.deepEqual(warnings.map(w => w.attribute ?? w.property), ['data-x', 'margin-top'])
  assert.match(warnings[1]?.suggestion ?? '', /gap and padding/)
})

test('lists draw disc or decimal markers unless list-style is none', () => {
  const [plain] = editable('<ul style="list-style:none;padding:0"><li>One</li></ul>')
  assert(plain?.kind === 'frame' && plain.children[0]?.kind === 'frame')
  assert.deepEqual(plain.children[0].children.map(child => child.kind === 'text' && child.text), ['One'])
  const [bullets, steps] = editable('<ul><li>One</li><li>Two</li></ul><ol style="list-style-type:decimal"><li>First</li><li><span>Second</span> <b>step</b></li></ol>')
  assert(bullets?.kind === 'frame' && steps?.kind === 'frame')
  const marks = (list: Layer) => list.kind === 'frame' ? list.children.map(item => item.kind === 'frame' && item.layout === 'row' && item.align === 'baseline' && item.children[0]?.kind === 'text' && item.children[0].text) : []
  assert.deepEqual(marks(bullets), ['\u2022', '\u2022'])
  assert.deepEqual(marks(steps), ['1.', '2.'])
  assert.equal(importHtml('<ul style="list-style:square"><li>A</li></ul>').warnings[0]?.suggestion, 'Use none, disc or decimal.')
})

test('inputs and textareas become frames with value or placeholder text', () => {
  const [form] = editable(`<form style="display:flex;flex-direction:column;width:300px">
    <input type="email" placeholder="you@example.com" style="padding:8px 12px;border:1px solid #cccccc;font-size:14px;line-height:20px">
    <input type="password" value="hunter2" style="padding:8px">
    <input style="padding:8px;line-height:20px;border:1px solid #cccccc">
    <textarea rows="3" placeholder="Notes" style="padding:10px;font-size:14px;line-height:20px">
</textarea></form>`)
  assert(form?.kind === 'frame')
  const [email, password, empty, notes] = form.children
  assert(email?.kind === 'frame' && password?.kind === 'frame' && empty?.kind === 'frame' && notes?.kind === 'frame')
  assert.partialDeepStrictEqual(email, { width: 'fill', height: 'fit', justify: 'center', children: [{ kind: 'text', name: 'Placeholder', text: 'you@example.com', color: '#757575', width: 'fill', maxLines: 1 }] })
  assert.partialDeepStrictEqual(password.children, [{ kind: 'text', name: 'Value', text: '\u2022'.repeat(7) }])
  assert.partialDeepStrictEqual(empty, { height: 'fixed', h: 38, children: [] })
  assert.partialDeepStrictEqual(notes, { height: 'fixed', h: 80, justify: 'start', children: [{ kind: 'text', text: 'Notes' }] })
  const { warnings } = importHtml('<p>Remember me</p><input type="checkbox">')
  assert.equal(warnings[0]?.attribute, 'type')
})

test('tables become rows of cells that share the first row column widths', () => {
  const [table] = editable(`<table style="width:600px;border-collapse:collapse;table-layout:fixed">
    <thead><tr><th style="width:200px">Name</th><th>Total</th></tr></thead>
    <tbody><tr><td style="vertical-align:top">Ada</td><td style="text-align:right">USD 10</td></tr></tbody></table>`)
  assert(table?.kind === 'frame' && table.layout === 'column' && table.gap === 0)
  const [head, body] = table.children
  assert(head?.kind === 'frame' && body?.kind === 'frame')
  const [headRow] = head.children
  const [row] = body.children
  assert(headRow?.kind === 'frame' && row?.kind === 'frame' && row.layout === 'row')
  assert.partialDeepStrictEqual(headRow.children, [
    { width: 'fixed', w: 200, height: 'fill', justify: 'center', children: [{ kind: 'text', weight: 700, align: 'center', width: 'fill' }] },
    { width: 'fill', children: [{ kind: 'text', weight: 700 }] },
  ])
  assert.partialDeepStrictEqual(row.children, [
    { width: 'fixed', w: 200, justify: 'start', children: [{ kind: 'text', weight: 400 }] },
    { width: 'fill', justify: 'center', children: [{ kind: 'text', align: 'right', width: 'fill' }] },
  ])
  const spaced = editable('<table style="width:300px;table-layout:fixed;border-spacing:4px"><tr><td>A</td></tr></table>')[0]
  assert.partialDeepStrictEqual(spaced, { gap: 4, padding: 4, children: [{ gap: 4 }] })
  const auto = importHtml('<table style="width:300px"><tr><td>A</td><td colspan="2">B</td></tr></table>').warnings
  assert.deepEqual(auto.map(w => w.attribute ?? w.property), ['colspan', 'table-layout'])
})

test('inline text of another size makes a baseline row that keeps boundary spaces and follows text-align', () => {
  const [price, centered] = editable(`<p style="font-size:16px">USD 24<span style="font-size:14px"> / month</span></p>
    <p style="text-align:center;width:300px">Have an account? <a href="https://example.com/login" style="font-weight:600">Sign in</a></p>`)
  assert.partialDeepStrictEqual(price, { kind: 'frame', layout: 'row', align: 'baseline', children: [{ text: 'USD 24' }, { text: ' / month' }] })
  assert.partialDeepStrictEqual(centered, { kind: 'text', align: 'center', width: 'fixed', text: 'Have an account? Sign in' })
  const [centeredRow] = editable('<p style="text-align:center;width:300px">Have an account? <a style="font-size:18px">Sign in</a></p>')
  assert.partialDeepStrictEqual(centeredRow, { kind: 'frame', justify: 'center', children: [{ text: 'Have an account? ' }, { text: 'Sign in' }] })
  assert.partialDeepStrictEqual(editable('<div style="display:flex;align-items:baseline"><b>A</b><small>b</small></div>')[0], { align: 'baseline' })
})

test('a smaller inline element in a block keeps the parent line height, as the CSS strut does', () => {
  const [item, row] = editable('<li style="list-style:none;font-size:16px;line-height:1.5"><a style="font-size:12px">Docs</a></li><div style="display:flex;font-size:16px"><a style="font-size:12px">Docs</a></div>')
  assert(item?.kind === 'frame' && row?.kind === 'frame')
  assert.partialDeepStrictEqual(item.children, [{ kind: 'text', fontSize: 12, lineHeight: 2 }])
  assert.partialDeepStrictEqual(row.children, [{ kind: 'text', fontSize: 12, lineHeight: 1.3 }])
})

test('warnings are capped at 100 with a count of the rest', () => {
  const { warnings } = importHtml('<div class="x">a</div>'.repeat(150))
  assert.equal(warnings.length, 101)
  assert.equal(warnings[99]?.element, 'div:nth-of-type(100)')
  assert.equal(warnings[100]?.message, '50 more warnings were omitted.')
})

test('font-weight outside the family range clamps with a warning', () => {
  const weight = (style: string) => {
    const { layers, warnings } = importHtml(`<p style="${style}">Aa</p>`)
    const [layer] = layers
    assert(layer?.kind === 'text')
    return [layer.weight, warnings.map(warning => warning.message)] as const
  }
  assert.deepEqual(weight('font-family:Lora;font-weight:900'), [700, ["Weight 900 is outside Lora's 400-700 range; using 700."]])
  assert.deepEqual(weight('font-family:Playfair Display;font-weight:300'), [400, ["Weight 300 is outside Playfair Display's 400-900 range; using 400."]])
  assert.deepEqual(weight('font-family:DM Sans;font-weight:1000'), [1000, []])
  assert.deepEqual(weight('font-family:Space Grotesk;font-weight:bold'), [700, []])
  assert.equal(weight('font-weight:1100')[0], 400)
  assert.equal(weight('font-weight:1100')[1]?.length, 1)
})

test('a paragraph with inline u, a, strong, em and span imports as one wrapping text layer with runs', () => {
  const [terms] = editable('<p style="width:300px">By continuing you agree to our <u>Terms of Service</u> and <a>Privacy Policy</a>, which explain how we use data.</p>')
  assert(terms?.kind === 'text')
  assert.partialDeepStrictEqual(terms, { width: 'fixed', w: 300, height: 'fit', decoration: undefined })
  assert.deepEqual(terms.runs, [
    { text: 'By continuing you agree to our ' }, { text: 'Terms of Service', decoration: 'underline' },
    { text: ' and Privacy Policy, which explain how we use data.' },
  ])
  const [mixed] = editable('<p style="color:#202025">Read <a href="https://example.com/terms" style="color:#1f4fd1;text-decoration:underline">the <strong>terms</strong></a>, <em>now</em> or <span style="font-family:Lora;color:#8a2be2">later</span> with <code>npm i</code>.</p>')
  assert(mixed?.kind === 'text')
  assert.equal(mixed.text, 'Read the terms, now or later with npm i.')
  assert.deepEqual(mixed.runs, [
    { text: 'Read ' },
    { text: 'the ', color: '#1f4fd1', decoration: 'underline', href: 'https://example.com/terms' },
    { text: 'terms', weight: 700, color: '#1f4fd1', decoration: 'underline', href: 'https://example.com/terms' },
    { text: ', ' }, { text: 'now', italic: true }, { text: ' or ' },
    { text: 'later', font: 'Lora', color: '#8a2be2' }, { text: ' with ' }, { text: 'npm i', font: 'JetBrains Mono' }, { text: '.' },
  ])
})

test('range styles a run cannot hold, unsafe links and boxed inline children are reported or keep the row', () => {
  const [sized] = editable('<p>Price <small>per month</small></p>')
  assert.partialDeepStrictEqual(sized, { kind: 'frame', layout: 'row', align: 'baseline', children: [{ kind: 'text', text: 'Price ', fontSize: 16 }, { kind: 'text', text: 'per month', fontSize: 12.8 }] })
  const unsafe = importHtml('<p>Go <a href="javascript:alert(1)">here</a></p>')
  const [link] = unsafe.layers
  assert(link?.kind === 'text')
  assert.equal(link.runs, undefined)
  assert.deepEqual(unsafe.warnings.map(warning => warning.attribute), ['href'])
  const [row] = editable('<p>Status <span style="padding:2px 8px;background:#fdf0d9">Overdue</span></p>')
  assert(row?.kind === 'frame')
  assert.equal(row.layout, 'row')
})
