# Examples

Examples are production-grade design files that ship with Chitrapothi. People start from them in the New file gallery, agents read them over MCP, and the tests use them as render and export fixtures. Each one should pass for a screenshot of a real product, judged against the polish of Linear, Stripe or Vercel.

This page is the quality bar and the file conventions. Every example meets all of it. To change a rule, change this file and the description of CPT-52 in Spool in the same pull request.

## Files

```
examples/
  README.md               this page
  <id>.json               the design document
  <id>.png                preview of the first artboard
  assets/<sha256>.<ext>   bytes of every image and icon the document references
```

- **ID.** Lowercase kebab-case that names the screen, not the fictional brand: `pricing-card`, `analytics-dashboard`, `design-system`. An ID never changes after it ships, because files and agents refer to it.
- **Document.** `<id>.json` is a plain Chitrapothi document at the current format (`formatVersion`), `{ "version": <formatVersion>, "layers": [...] }`, that passes `parseDesign` in [src/model.ts](../src/model.ts). `npm run examples` rewrites every example at the current format when the format changes. Store it as JSON with 2-space indentation so diffs stay readable. It holds no metadata; that lives in the registry.
- **Layer IDs.** The stored IDs are stable so tests can refer to layers. Creating a file from an example gives every layer a fresh ID.
- **Icons.** Icons are icon layers (`<svg data-icon="name">` in `write_html`, or `kind: "icon"`), so their color and stroke stay editable. No example ships an icon as a PNG; `assets/` is for photos and illustrations.
- **Images.** An image layer uses `sunset` or an asset hash. The bytes of each hash are in `assets/<sha256>.png`, `.jpg` or `.webp`, and the file name is the SHA-256 of the bytes. No remote URLs.
- **Preview.** `<id>.png` is the first artboard rendered at 2x by headless Chrome through [server/render.ts](../server/render.ts), then resized to 640 px wide. Keep it under 250 KB. Never edit it by hand.
- **Generated sizes.** Run `npm run examples` whenever a document changes. It renders every example, writes the rendered width and height into each layer that fits or fills, and regenerates the previews. The stored sizes are what the gallery lists and what agents read in `get_tree`.
- **Size.** Keep `<id>.json` under 1 MiB. The previews are bundled into the editor so the gallery works offline.
- **Registry.** One module, [src/examples.ts](../src/examples.ts), lists every example with its ID, name, a one-sentence description and its document. Artboard names and sizes come from the document. The New file gallery and the MCP `list_examples` tool both read it, so an example exists in both places or neither.

## Artboards

- Top-level frames are artboards with a fixed width of **1440** (marketing pages and roomy apps), **1280** (dense app screens) or **390** (mobile). A component example, such as the pricing card, is one frame at the component's own width, a multiple of 4.
- Height is either `fit` for a scrolling page, or a fixed viewport: 900 at 1440, 800 at 1280, 844 at 390.
- Place artboards left to right, top-aligned, 64 px apart. This is what `create_artboard` does by default.
- Name artboards `<Screen> / <Device> <width>`, for example `Dashboard / Desktop 1440` or `Sign in / Mobile 390`.

## Layout

- Build everything with row and column frames, and size children with `fill` and `fit`. Use free layout only for decorative art, chart plots, and overlaps that auto layout cannot express, such as an avatar stack or a badge pinned to a corner.
- Text height is always `fit`. Text that wraps is `width: fill`; short labels are `width: fit`.
- Frames that hold content are `height: fit`. Fixed sizes are for artboards, images, icons, dividers, and controls with a set height.
- Positions and sizes are whole pixels.
- Nothing is clipped or overflows its frame by accident. Check with `get_screenshot` and `inspect_layout`.
- No empty wrapper frames: a frame with one child and no fill, border, padding, radius or fixed size of its own is removed. A table cell that sets its column's width is not a wrapper.

## Spacing

- Every gap, padding and free-layout offset comes from the 4/8 scale: **4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96, 128**. Use 2 only inside small controls such as badges and tags.
- Rhythm grows with the level: 4 to 12 inside a component, 16 to 32 between components, 48 to 128 between page sections.
- Control heights: 28, 32, 36, 40, 44 or 48. Pick two or three per example and use them consistently.
- Radius: 4, 6, 8, 12, 16, 20 or 24, or half the height for a pill. Nested corners shrink by the padding between them: an 8 px radius inside 4 px of padding sits in a 12 px radius.
- Strokes are 1 px. Use 2 px only for focus rings and selected states.

## Type

- At most **2 font families** per example. A monospace face counts as one. Choose them from the bundled families in [src/fonts.ts](../src/fonts.ts), and use only weights the family ships.
- Use only characters the bundled fonts cover (the Latin subset). A symbol such as ✓ falls back to a system font, which looks different on every platform and in every export. Use an icon instead.
- Each example uses **one type scale of at most 7 sizes**, from display to caption. Body text is 14 to 16 px in apps and 16 to 18 px on marketing pages. Nothing is smaller than 12 px, except uppercase labels at 11 px.
- At most 3 weights per example: 400 for body, 500 for UI labels, and 600 or 700 for headings and buttons.
- Line height is 1.4 to 1.6 for body text and 1.1 to 1.3 for headings of 24 px and up.
- Letter spacing is about -0.02 × the font size for text of 30 px and up (-1 at 48 px), 0 for body text, and +0.5 to +1 for uppercase labels.
- Use sentence case for headings, buttons and labels.

## Color

- **One neutral ramp** of about 10 steps (a slight warm or cool hue is fine) for backgrounds, borders and text, plus **one brand color** with its own tints and shades for hover, subtle backgrounds and focus.
- Green, amber and red appear only where they mean success, warning or danger.
- Contrast against the actual background:
  - Body and UI text, including placeholders: at least **4.5:1**.
  - Text of 24 px and up, or 18.66 px and up at weight 700 or more: at least 3:1.
  - Input borders, focus rings and icons that carry meaning: at least 3:1.
  - Disabled controls are exempt.
- Colors are `#rrggbb`. Use `#rrggbbaa` only where a surface must show what is behind it, such as a button or scrim over a photo. Text stays opaque so its contrast can be measured.
- Shadows are subtle: y offset 1 to 8 px, blur 2 to 24 px, opacity at most 0.12. Use at most two elevations per example, for example card and popover.
- Gradients are decorative only and never sit behind body text.

## Copy and data

- Real, specific copy in the voice of one fictional product per example. No lorem ipsum and no placeholders such as "Title", "Button", "Item 1", "John Doe" or "Acme".
- Buttons say what they do: "Create project", not "Submit" or "OK".
- Data is consistent. Totals add up, percentages match their parts, dates fall in one plausible range, and charts plot the same numbers the tables show.
- Format numbers one way per example: `$12,480.00`, `1,204`, `4.8%`, `14 Dec 2026`. Right-align numbers in table columns.
- People's names are diverse and plausible. No real companies, products or people. Email addresses and domains use `example.com`.

## Layer names

- Every layer has a name that says its role: `Sidebar`, `Nav item / Projects`, `Revenue card`, `Primary button`, `Email input`, `Price`.
- No default names: `Frame`, `Rectangle`, `Text`, `Image`, `HTML fragment`, or any name that ends in ` copy`.
- Sections are frames grouped by meaning, not by looks. Repeated items share a base name and differ after a slash: `Row / Northwind order`, `Row / Halcyon refund`.

## How to build one

Build each example through the MCP connector against a local server (`npm start`, then `http://127.0.0.1:3000/mcp`), the same way an agent would. This is the decision on CPT-51: every workaround is a missing primitive or an agent bug.

1. Create the file with `create_file` and `html`, then refine with `write_html` and `batch_edit`.
2. Review every artboard with `get_screenshot`, and use `inspect_layout` to find overflow and fractional bounds.
3. Rebuild any section whose final import reports warnings until it reports none.
4. Confirm the export with `export_layer`.
5. Save the document as `examples/<id>.json`, add its assets, add it to the registry, and run `npm run examples`.
6. Record every workaround as a comment on the example's ticket and on CPT-51.

## Done means

- [ ] The document passes `parseDesign`, and the final `write_html` calls reported zero warnings.
- [ ] It meets every rule on this page.
- [ ] PNG and ZIP exports match the canvas, and the preview is regenerated from the current document. `server/examples.test.ts` and `checks/examples.spec.ts` check both, and run in `npm test`.
- [ ] The registry lists it with its artboard sizes.
- [ ] Every workaround is recorded on CPT-51.
