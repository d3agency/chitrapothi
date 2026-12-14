import { buildLayers } from '../server/operations'
import { fontLibrary } from '../src/fonts'
import type { Frame } from '../src/model'

const pangram = 'The quick brown fox jumps over the lazy dog, 0123456789.'
const text = (name: string, value: string, extra: object = {}) => ({ kind: 'text', name, ...value && { text: value }, fontSize: 15, lineHeight: 1.4, width: 'fill', ...extra })
const column = (name: string, children: unknown[], extra: object = {}) => ({ kind: 'frame', name, layout: 'column', width: 'fill', height: 'fit', gap: 8, transparent: true, children, ...extra })
const row = (name: string, children: unknown[], extra: object = {}) => ({ kind: 'frame', name, layout: 'row', width: 'fill', height: 'fit', gap: 12, align: 'center', transparent: true, children, ...extra })

export function fidelityArtboard(width: number): Frame {
  const [artboard] = buildLayers([column(`Fidelity ${width}`, [
    column('Fonts', fontLibrary.map(({ family, italic }, i) =>
      text(family, `${family}: ${pangram}`, { font: family, weight: i % 2 ? 600 : 400, italic: italic && i % 3 === 0 }))),
    column('Decorations', [
      text('Underline', 'Solid underline that wraps onto a second line when the column is narrow.', { decoration: 'underline' }),
      text('Strike', 'Struck through text with a custom alpha color.', { decoration: 'line-through', decorationColor: '#e5484d99' }),
      text('Both wavy', 'Underline and strike, wavy and thick.', { decoration: 'underline line-through', decorationStyle: 'wavy', decorationThickness: 2 }),
      text('Dotted offset', 'Dotted underline pushed down by an offset.', { decoration: 'underline', decorationStyle: 'dotted', underlineOffset: 4 }),
      text('Dashed', 'Dashed underline in the brand color.', { decoration: 'underline', decorationStyle: 'dashed', decorationColor: '#2f5bea' }),
      text('Double', 'Double underline.', { decoration: 'underline', decorationStyle: 'double' }),
      text('Label', 'Uppercase tracked label', { textTransform: 'uppercase', letterSpacing: 1, fontSize: 12, weight: 600 }),
      text('Clamp', `Clamped to two lines with an ellipsis. ${pangram} ${pangram} ${pangram}`, { maxLines: 2 }),
    ]),
    column('Rich text', [
      text('Paragraph', '', { fontSize: 16, lineHeight: 1.5, runs: [
        { text: 'Rich text keeps one paragraph: ' }, { text: 'bold words', weight: 700 }, { text: ', ' },
        { text: 'italic asides', italic: true }, { text: ', ' }, { text: 'translucent color', color: '#1f4fd1b3' }, { text: ', ' },
        { text: 'an underlined link', decoration: 'underline', color: '#1f4fd1', href: 'https://example.com/terms' }, { text: ', ' },
        { text: 'Lora italic', font: 'Lora', italic: true }, { text: ', ' }, { text: 'mono code', font: 'JetBrains Mono' }, { text: ' and ' },
        { text: 'struck text', decoration: 'line-through' }, { text: ' all wrap as one block across lines.' },
      ] }),
      text('Centered', '', { align: 'center', runs: [{ text: 'Centered ' }, { text: 'rich', weight: 800, font: 'Fraunces' }, { text: ' text with a ' }, { text: 'Space Grotesk', font: 'Space Grotesk' }, { text: ' run.' }] }),
    ]),
    row('Alpha', [
      column('Tinted card', [text('On tint', 'Text at 60% black on a 20% blue fill.', { color: '#00000099' })], { transparent: false, fill: '#2f5bea33', padding: 12, radius: 8 }),
      { kind: 'rect', name: 'Fade', w: 64, h: 48, gradient: { angle: 90, from: '#e5484dcc', to: '#2f5bea00' }, radius: 8,
        shadow: { x: 0, y: 4, blur: 12, spread: 0, color: '#00000040', opacity: 1 } },
    ]),
    row('Per side', [
      column('Sides', [text('Inside', 'Padding, radius and borders per side.')], {
        transparent: false, fill: '#ffffff', padding: { top: 8, right: 24, bottom: 16, left: 12 }, radius: { tl: 0, tr: 16, br: 4, bl: 24 },
        stroke: { top: 1, right: 2, bottom: 4, left: 0 }, border: '#20202580',
      }),
      column('Dashed', [text('Dashed label', 'Dashed border')], { width: 'fit', transparent: false, fill: '#fdf0d9', padding: 8, radius: 6, stroke: 1, border: '#8a4b00', borderStyle: 'dashed' }),
    ]),
    row('Icons', [
      { kind: 'icon', name: 'Star', icon: 'star', color: '#f5a524' },
      { kind: 'icon', name: 'Bell', icon: 'bell', color: '#2f5beacc', strokeWidth: 1.5 },
      { kind: 'icon', name: 'Arrow', icon: 'arrow-right', w: 16, h: 16 },
      text('Icon label', 'Icons sit in a row with a wrapping label.'),
    ]),
  ], { width: 'fixed', w: width, padding: 24, gap: 20, transparent: false, fill: '#ffffff' })])
  if (artboard?.kind !== 'frame') throw new Error('The fidelity fixture must be a frame')
  return artboard
}
