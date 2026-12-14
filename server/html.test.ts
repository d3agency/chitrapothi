import assert from 'node:assert/strict'
import { test } from 'node:test'
import { maxDepth, parseDesign } from '../src/model.ts'
import { importHtml } from './html.ts'

function editable(html: string) {
  const { layers, warnings } = importHtml(html)
  assert.deepEqual(warnings, [])
  assert.deepEqual(parseDesign({ version: 1, layers }).layers, layers)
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
    name: 'Plan', layout: 'column', w: 360, width: 'fixed', height: 'fit', gap: 12, padX: 24, padY: 20,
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
  assert.partialDeepStrictEqual(button, { fill: '#123456', padX: 12, padY: 8, align: 'center' })
  assert.partialDeepStrictEqual(button.children[0], { kind: 'text', text: 'Buy', color: '#ffffff' })
})

test('shadow, gradient, opacity and image clipping stay editable', () => {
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
  const clip = box.children[0]
  assert(clip?.kind === 'frame')
  assert.partialDeepStrictEqual(clip, { name: 'Photo', radius: 48, w: 96, h: 96 })
  assert.partialDeepStrictEqual(clip.children[0], { kind: 'image', asset: digest, width: 'fill', height: 'fill' })
  assert.partialDeepStrictEqual(cover, { kind: 'image', asset: 'sunset', width: 'fill', h: 150, fit: 'contain' })
})

test('inline text runs retain spacing, inheritance, and literal markup', () => {
  const [line, rule, text] = editable('<p style="font-size:18px">Hello <strong>world</strong>!</p><hr>&lt;script&gt;')
  assert(line?.kind === 'frame')
  assert.equal(line.layout, 'row')
  assert.deepEqual(line.children.map(layer => layer.kind === 'text' && [layer.text, layer.fontSize, layer.weight]), [
    ['Hello ', 18, 400], ['world', 18, 700], ['!', 18, 400],
  ])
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
    assert(warnings.some(value => value.includes(key)), key)
  }
  assert.deepEqual(parseDesign({ version: 1, layers }).layers, layers)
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
  assert.throws(() => importHtml(' <!-- empty --> '), /no supported content/)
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
    return [layer.font, warnings]
  }
  assert.deepEqual(pick(`-apple-system, 'Source Serif 4', serif`), ['Source Serif 4', []])
  assert.deepEqual(pick("'plus jakarta sans'"), ['Plus Jakarta Sans', []])
  assert.deepEqual(pick('system-ui, sans-serif'), ['Inter', ['Font system-ui is not bundled; using Inter.']])
  assert.deepEqual(pick('Georgia, serif'), ['Source Serif 4', ['Font georgia is not bundled; using Source Serif 4.']])
  assert.deepEqual(pick('ui-monospace, Menlo, monospace'), ['JetBrains Mono', ['Font ui-monospace is not bundled; using JetBrains Mono.']])
  assert.deepEqual(pick('Comic Sans MS'), ['Inter', ['Unsupported font-family value.']])
})
