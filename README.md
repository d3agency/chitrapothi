# Chitrapothi

Chitrapothi is a private, single-user design editor that you host yourself. Designs are real HTML and CSS layout: frames, flex rows and columns, text, rectangles, and images. You export any layer as a PNG or as an offline HTML and CSS bundle, or copy it as HTML. AI agents read and edit designs through a remote MCP server. The [product spec](SPEC.md) describes the approved scope, what changed since, and the next goal, the agent-ready release.

## Run it

Use Node.js 24.9 or later and desktop Chrome.

```sh
npm ci
npm run build
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000) and set a workspace password of at least 12 characters. Data goes to `./data` unless you set `DATA_DIR`. For Docker Compose, remote access, backup, and restore, follow [DEPLOY.md](DEPLOY.md).

To work on the client with hot reload, run `npm start` in one terminal and `npm run dev` in another. Then open [http://127.0.0.1:5173](http://127.0.0.1:5173). Vite forwards `/api` to port 3000.

## What the editor does

- **Files.** Create a blank file or start from an example in the New file gallery. Each example shows a preview and its artboard sizes; see [examples/README.md](examples/README.md) for the quality bar they meet. Rename, duplicate, move to trash, and restore. Files and uploaded images stay in SQLite on the server.
- **Canvas.** Draw frames (`F`), rectangles (`R`), text (`T`), and icons (`I`). An icon is a vector layer from the bundled Lucide set: search for it in the inspector, then set its color and stroke width. It stays sharp at any zoom and exports as inline SVG. Select (`V`), pan with Space or `H`, and zoom with Ctrl or Cmd and the scroll wheel. `Shift+1` fits everything and `Shift+2` fits the selection.
- **Layers.** Select nested layers on the canvas or in the tree, and Shift-click siblings. Move, resize, nudge, duplicate (`Cmd+D`), delete, align, and snap to sibling edges. Rename, hide, lock, reorder, and drag layers into or out of frames.
- **Layout.** A frame is free, row, or column. Set gap, padding (linked as X and Y, or per side), alignment, and justification. Each child is fixed, fits its content, or fills the space, with optional min and max widths and heights that also bound resizing. A row can wrap its children onto new lines, with its own row gap. A child can also be absolute: it leaves the flow and sits at x and y, or pinned to its parent's right or bottom edge, so badges and close buttons keep their corner as the layout reflows. Frames clip their children unless Overflow is set to visible. Edits to text reflow the layout.
- **Styles.** Set fill, border, radius, and opacity. Radius can differ per corner and border width per side, with a solid or dashed style. Images take the same radius and border, so a round avatar needs no wrapper frame, and a nine-point focus picks which part of a cropped image stays in view. Every color (fill, border, text, gradient stops, shadow) takes an alpha percentage next to its hex code and is stored as `#rrggbbaa`; the swatch shows transparency over a checkerboard. Text uses one style per layer and one of 13 bundled fonts, chosen from a searchable picker that shows each name in its own face and previews it on the selection: Inter, Geist, DM Sans, Manrope, Plus Jakarta Sans, IBM Plex Sans, Space Grotesk, Lora, Source Serif 4, Fraunces, Playfair Display, Geist Mono and JetBrains Mono. Fonts work offline. The weight field and its named presets (Regular 400, Bold 700 and so on) cover only the weights each family ships, and switching fonts clamps the weight. Underline and strikethrough each have a toggle, with line style (solid, dotted, dashed, wavy, double), color, thickness and underline offset. Text can be italic (in fonts that ship an italic), uppercase, lowercase or capitalized, and clamped to a maximum number of lines with an ellipsis. With text selected or while typing in it, `Cmd+B` toggles bold, `Cmd+I` italic, `Cmd+U` underline and `Cmd+Shift+X` strikethrough. `Cmd+Shift+>` and `Cmd+Shift+<` change the size, and `Cmd+Alt+L`, `T` and `R` align left, center and right. On Windows and Linux, use Ctrl instead of Cmd. Upload a PNG, JPEG, or WebP image and set it to cover or contain.
- **History and saving.** Undo and redo cover each completed action, including a whole drag. The file saves automatically. The header shows **Saved**, **Saving…**, or **Save failed** with **Retry** and **Save as copy**.
- **One writer per file.** A second tab opens the file read-only. The server rejects stale saves. A file saved by a newer version of Chitrapothi also opens read-only, and neither the editor nor an agent can change it. If this version cannot display it, the editor says to update Chitrapothi.
- **Export.** Export the selected layer of any kind (a whole frame, or one button, card, text or image inside it) as PNG at 1x or 2x, or as a ZIP with `index.html`, fonts and their licenses, and images. The header button names what it exports, and right-clicking a layer on the canvas or in the layer list opens the same menu. Fit and fill sizes export at their rendered size. A PNG has no parent background, and the menu can also drop a frame's own fill for a transparent PNG. The ZIP opens without a network connection. With several layers selected, or with "All artboards in this file" checked, one ZIP holds a PNG per layer, or a folder with `index.html` and its fonts and images per layer. Each file or folder is named after its layer, and repeated names get a number (`Card`, `Card 2`).
- **Copy as HTML.** Press Cmd+Alt+C, or choose Copy as HTML in the export menu, to copy the selected layers as paste-ready HTML with inline styles. The output matches the MCP `get_html` tool for the same layer. The menu has two options: CSS classes (one class per layer, named after it, in a `<style>` block) and images as data URLs instead of the editor's image paths. Pasted into a blank page that loads the exported `fonts/fonts.css`, the copy looks the same as the canvas.
- **Agents.** Claude Code, Capy, or another MCP client can read and edit every design through the connector. An open tab shows agent edits as they land, and you can undo them.
- **Share with a client.** Click **Share** in the editor, add an optional label such as "Acme, Priya", and click **Create link**. Send the `/share/…` link. The client opens it without an account and sees every visible artboard of the file, read-only and live: your saves reach them within a few seconds. Hidden layers and the images they use never leave the server. The link is shown once, and only the browser that created it can copy it again, because the database stores only a SHA-256 digest of it. Per link, turn **Allow comments** off or click **Revoke**. A revoked link, or a file in the trash, stops working on the client's next request. Links only reach clients at your HTTPS `APP_ORIGIN`.
- **Comments.** The client clicks anywhere on the design to drop a pin, types a name (and an optional email) once, and posts. Press `C` or click the **Comment** tool in the editor to see the pins and the list of threads; the tool shows the number of open threads at all times, and the file list shows it per file. Reply, resolve, reopen, or delete from either side; the client can delete only their own comments. Both sides see new comments within about 3 seconds. A pin sticks to the layer it was dropped on and follows it through moves, resizes, reflow, and zoom. When that layer is deleted, the pin stays where it was dropped with a warning style, and it reattaches if you undo. Comments are plain text, live outside the document, and are not visible to agents.

The release leaves out live collaboration between people, HTML paste in the editor, components, vector pen tools, and Figma import. See [SPEC.md](SPEC.md) for the estimates.

## Connect an AI agent over MCP

Chitrapothi is a remote MCP server over Streamable HTTP. Add its URL to your AI app, and the app opens Chitrapothi to sign you in:

- On your server: `https://chitrapothi.d3tech.agency/mcp`, or whatever HTTPS origin you set as `APP_ORIGIN`.
- On this computer: `http://127.0.0.1:3000/mcp`. This only works for apps running on the same computer.

After you sign in, Chitrapothi names the app and asks for **View and edit designs** or **View designs only**. Choose one and click **Allow access**. Open **MCP** in the file list to copy the URL, see connected apps, and disconnect one.

- **Claude Code:** run `claude mcp add --transport http chitrapothi <url>`. In Claude Code, type `/mcp`, choose **chitrapothi**, and choose **Authenticate**.
- **Capy:** open Settings → MCP & plugins → Add server. Paste the URL, keep **Streamable HTTP** and **Sign in**, then click **Connect**. Capy connects from the internet, so use the HTTPS URL.
- **Claude app:** open Settings → Connectors → Add custom connector and paste the HTTPS URL.

The server uses OAuth 2.1 with dynamic client registration, S256 PKCE, and resource-bound tokens. Access tokens last one hour. Refresh tokens rotate on each use and expire after 30 days without use. The database stores only SHA-256 digests of codes, tokens, and client secrets. Backups drop all connections, so connect again after a restore.

The server has 23 tools:

| Group | Tools |
| --- | --- |
| Read | `get_design_guide`, `get_recipe` (one tested component recipe by name), `list_examples` (bundled examples with their artboards and sections), `list_files`, `get_selection`, `get_tree`, `find_layers`, `get_node`, `list_versions`, `list_images`, `find_icons` |
| Look | `get_screenshot` (PNG of a layer or artboard), `inspect_layout` (rendered bounds and overflowing content), `check_design` (layout mistakes with suggested fixes), `get_html`, `export_layer` (one or more layers of any kind as offline ZIP, PNG at 1x or 2x, or HTML, named after each layer) |
| Edit | `create_file` (empty, from HTML, from layers, or from an example), `insert_example` (copy an example artboard or section into a file), `manage_file` (rename, duplicate, trash, restore), `create_artboard`, `write_html` (HTML and inline CSS to layers), `batch_edit` (insert, update, move, delete, align, and distribute in one undoable step), `create_icon` (a Lucide icon layer, plus a PNG asset), `upload_image`, `restore_revision`, `set_selection` |

`check_design` renders the artboard and reports text that overflows or is cut off, children clipped by their frame, fixed heights shorter than their content, zero-size and hidden layers, text below WCAG AA contrast (4.5:1, or 3:1 for large text), characters outside the font's bundled Latin subset (such as ✓ or →, which each machine would draw with its own fallback font), overlapping siblings in free layout, fractional pixels, and default names such as Frame or div. Each finding names the layer and rule and suggests a `batch_edit` operation. Agents should run it on each artboard before reporting done.

`write_html` and `create_file` report every part of the HTML they could not import, up to 100 warnings. Each warning gives the element as a CSS selector path (for example `section[layer-name="Plan"] > div:nth-of-type(2)`), the attribute or CSS property and its value, and a severity: `dropped` means the look changed, and `ignored` means it did not. It also says what to use instead and gives the `layerId` of the layer the element became, or of its nearest imported ancestor, so `batch_edit` can fix it. Text with characters outside its font's bundled Latin subset also warns, naming the font and each character with its code point. If nothing in the HTML imports, the error repeats the first three warnings, so a fragment that is only path SVG says to use `find_icons` and `create_icon`.

The importer reads the HTML that agents and design tools write, not only a strict subset. `href`, `type`, `role`, `for` and `aria-*` attributes and resets such as `margin:0` and `list-style:none` need no warning. Lists get disc or decimal markers unless `list-style` is `none`. Inputs and textareas become frames with their value or placeholder text. Tables become rows of cells that keep the first row's column widths, as with `table-layout:fixed`. Inline text with a different font size, such as a price and its `/ month`, becomes a row aligned on the baseline instead of one text layer with runs. The thirteen snippets in `server/fixtures/html/` (nav bar, pricing table, form, data table, card grid, footer, hero, modal, toast, tag list, and three for the layout primitives: a product tile with absolute badges, `overflow:visible`, `max-height` and a styled image, filter chips with `flex-wrap`, row and column gaps and min and max widths, and a team list with round bordered avatars, `object-position` and `min-height`) must import with zero warnings and look the same as the HTML drawn by Chrome with the reset in `baseline.css`.

`get_design_guide` is generated from the model in `server/guide.ts`. It gives each layer field's type and default from the zod schemas, with a note, plus the bundled fonts from the registry, the workflow, the quality bar, the supported HTML and CSS, the name and use of each of seven recipes (buttons, input with label, nav bar, card, table row, modal, avatar with badge), and every example by ID. `get_recipe` returns one recipe's markup, so the guide stays well under its 16,000-character budget. Tests check that every recipe imports with zero warnings and passes `check_design`.

A read-only client sees only the read and look tools. A failed batch changes nothing. Screenshots and exports use headless Chrome on the server. The Docker image includes Chromium.

## Agent evals

`evals/` measures whether an agent can build production-grade screens through the MCP connector on the first try. It has 10 scripted design tasks in `evals/tasks.ts`: login screen, settings page, pricing table, dashboard, mobile onboarding, landing hero, email, data table, modal and empty state.

```sh
npm run eval                                       # all tasks with Claude Code's latest Opus
npm run eval -- --only login-screen,email          # some tasks
npm run eval -- --model sonnet --judge opus        # another agent model
npm run eval -- --record                           # also add a row to evals/results.md
```

It needs the `claude` CLI signed in and desktop Chrome. Each task starts a temporary server with its own data directory and gets a token through the real OAuth flow. It then runs `claude --print` with only the chitrapothi MCP tools: no shell, file or web tools and no user settings, with a limit of $5, 80 turns and 20 minutes. After the agent finishes, the harness saves the document, a screenshot of every artboard, every import warning and the `check_design` findings. A second Claude Code call then grades the screenshots against the quality bar in [examples/README.md](examples/README.md). A task passes when the agent made one file with zero import warnings and zero findings, and the rubric average is at least 3.5 out of 5. Details for each run are in `evals/runs/<time>/`, which git ignores. The results table is [evals/results.md](evals/results.md).

## Tests

While you work, run `npm run test:changed`. It compares your branch with its merge-base on `origin/main`, including uncommitted and untracked files, and runs only the checks those files can affect:

- **Typecheck:** whenever a `.ts` or `.tsx` file changed.
- **Server tests:** a server test runs under [Bun](https://bun.com) (`bun test`) when it imports a changed file, directly or through other imports. Bun's import scanner reads the import graph.
- **Chrome suites:** the Chrome tests in `checks/`, and any test that renders through `server/render.ts`, also run when the client bundle changed (`src/`, `examples/`, `index.html`, `render.html`). They get a fresh `vite build` first.
- **Lab suite:** runs when `lab/` changed.
- **Docs:** Markdown and other doc-only changes run nothing.
- **Config:** a change to `package.json`, the lockfile, `tsconfig.json` or a `*.config.ts` runs everything. So does any other file the rules don't recognize.

The command prints which changed file triggered each test. Pass `--dry-run` to see the plan without running it, `--base=<ref>` to compare against another ref, or `--all` to run everything. `npm run test:unit` runs every server test under Bun.

`npm test` is the full suite. CI runs it on every push, and server tests there use Node, because production runs on Node. Playwright runs 4 workers locally and 2 in CI. `npm run measure` stays at 1 worker so its timing is meaningful.

`npm test` builds the app and runs three suites, 211 tests in all:

- `node --test server/*.test.ts` runs 127 Node tests. `api.test.ts` covers authentication, Host and Origin checks, edit leases and stale saves, trash and copy, image validation, backup and restore, and files from older and newer document formats. `share.test.ts` covers share links and comments: tokens stored only as digests, guest scoping, hidden layers and images filtered on the server, authorship, resolve and reopen, the comments switch, validation and sanitizing, rate limits and caps, foreign origins, feed etags, and backup and restore. `format.test.ts` covers format migrations and the v1 fixtures in `server/fixtures/format-v1/`. `html.test.ts` covers HTML import and checks that every fixture in `server/fixtures/html/` imports with zero warnings, `operations.test.ts` covers batch edits and rollback, `check.test.ts` renders one fixture per `check_design` rule plus the pricing sample, and `examples.test.ts` checks that every text layer uses only characters its bundled font covers (read from each family's `@fontsource-variable` Latin `unicode-range` by `server/coverage.ts`), and that every example is registered, parses, stays within its size budget, and ships its assets, that `examples/assets` holds only files an example references, and that the analytics dashboard's 1280 artboard is its 1440 artboard with only the width changed. `render.test.ts` checks that server PNG renders antialias text in grayscale, with no LCD colour fringes, and that the shared headless Chrome caps renders at two and relaunches after it closes.
- `npm run test:studio` runs 78 Chrome tests in `checks/`, each against its own temporary server:
  - `examples.spec.ts` runs 3 tests per example. One renders the example and compares it with its stored preview: the sizes must match exactly, and after both are reduced to 160 px wide and blurred, under 0.1% of pixels may differ. That ignores how each platform rasterizes glyphs but catches changes to color, weight, radius or text. One runs the `check_design` rules on every artboard and expects zero findings. One opens the example on the canvas, exports every artboard as a ZIP, and checks that every layer has the same bounds offline, to within half a pixel.
  - `fidelity.spec.ts` runs 2 tests, at 360 and 720 px, on the fixture in `checks/fidelity-fixture.ts`. It uses every bundled font, each decoration style, rich text runs, alpha colors, per-side padding, radius and borders, baseline alignment, and icons. Each test checks that every text layer has the same line count and every layer the same bounds (to half a pixel) on the canvas and in the exported ZIP opened offline. It then compares the server PNG with `checks/fidelity/fidelity-<width>.png`: sizes must match, and after both are reduced to a third of their width and blurred, under 0.2% of pixels may differ, which ignores how Linux and macOS rasterize glyphs. After an intended visual change, run `UPDATE_FIDELITY=1 npx playwright test -c studio.config.ts checks/fidelity.spec.ts` to rewrite the baselines, and look at them before committing.
  - `html.spec.ts` runs 1 test per fixture in `server/fixtures/html/`. It imports the snippet, renders it with `server/render.ts`, and draws the same HTML in Chrome with the bundled fonts and the reset in `baseline.css`. The sizes must match exactly, and under 0.05% of pixels may differ by more than 12 levels from every pixel within 1 px in the other image.
  - `studio.spec.ts` runs 30 tests: drawing and undo, creating a file from an example, creating one whose images ship as bundled assets, text reflow and zoom, a second tab and failed saves, duplicate and trash with images, flex layout, PNG and offline ZIP export, exporting a single nested layer, bundled fonts offline, exporting several layers or all artboards, copying as HTML, underline and strikethrough styles, alpha colors, per-side padding, radius and borders, baseline alignment, icon layers, min and max sizes with wrapping rows, absolute children and overflow, image radius, borders and focus, italic, uppercase and line clamps, weight ranges that follow the font, the font picker, text shortcuts, inspector live preview, auto layout drag, rich text runs that wrap the same on canvas and in exports, bolding one selected word, panning and zooming a file with 80 artboards and 16,000 layers with little script work per frame, and a layer tree that unfolds to the selection and dims and locks descendants.
  - `share.spec.ts` runs 5 tests, each with the client in a separate browser context without cookies: the read-only guest view and live edits, images and hidden layers on a shared file, the full comment loop between client and owner, pins that follow their layer through reflow and zoom and detach and reattach, and turning comments off and revoking a link.
  - `connector.spec.ts` runs 4 tests. The first connects through OAuth, builds and revises layers in an open file, then covers undo, export, copying as HTML, and disconnecting. The second covers OAuth discovery, read-only access, token refresh, invalid codes, and untrusted origins. The third lists the examples, creates a file from each one with its images, and copies an example section and artboard into another file. The fourth reads the stored v1 fixtures over MCP at the current format, and checks that agents and the editor cannot change a file from a newer format.
- `playwright test --grep-invert @measure` runs the 6 Chrome tests in `tests/layout.spec.ts` against the step 1 layout experiment in `lab/`.

To recount, run `node --test server/*.test.ts`, `npx playwright test -c studio.config.ts --list`, and `npx playwright test --grep-invert @measure --list`.

On 14 December 2026, all 192 tests passed on macOS 26.6.2 (Apple M5, Chrome 159.0.8154.58).

The tests use desktop Chrome. To run them, and the server's screenshots, with another Chrome or Chromium binary, set `CHROME_PATH` to its executable. GitHub Actions runs `npm test` on every push and pull request with Playwright's Chromium, and uploads `test-results/` with traces when a test fails. A second job builds the Docker image and runs `scripts/docker-smoke.sh` against it. [DEPLOY.md](DEPLOY.md) explains that check.

## Contribute

Work is tracked in Spool, in workspace `d3-workspace` and team Chitrapothi (CPT). Start with the "Chitrapothi handbook" doc in the Platform project. It links the roadmap, which gives the ticket order, and the decision log, which gives the reasons behind the current design. [AGENTS.md](AGENTS.md) has the same rules in short form for AI agents.

1. Pick a Todo ticket in roadmap order that no other ticket blocks. Move it to In Progress.
2. Branch from `main` and name the branch after the ticket, such as `cpt-67-ci`. Keep one ticket per branch and per pull request.
3. Make the change. A new layer style field touches six files, listed in [AGENTS.md](AGENTS.md), and all six change in the same pull request. To change the shape of an existing document field, add a migration as described in [AGENTS.md](AGENTS.md). A new optional field needs no migration.
4. Update this README when behavior that people see, or the MCP tool list, changes.
5. Before you push, merge `origin/main` and run `npm run test:changed`.
6. Open a pull request against `main` with the ticket key at the end of the title, such as `(CPT-67)`. Move the ticket to In Review and link the pull request in a comment.
7. Merge with a merge commit (`gh pr merge --merge`) once CI is green. Then move the ticket to Done.

Record each decision as a comment on the ticket it affects, with the reason. If you stop partway, leave a comment with what is done, the branch name, and the next step.

## Step 1 layout experiment

`lab/` holds the step 1 prototype. Run it with `npm run lab` at [http://127.0.0.1:4173](http://127.0.0.1:4173). In the experiment, the canvas, the preview, and the offline download had the same line breaks and layer bounds in all 18 combinations of width, zoom, and sample size. Letting Chrome skip offscreen frames in a 20-frame, 1,000-layer sample made no measurable difference to drag event spacing: a median 95th-percentile gap of 17.4 ms with all frames and 16.9 ms with deferral, over five alternating runs each. The editor renders frames directly in the browser.

To repeat the drag comparison, free port 4173 and run `npm run measure`.

## License

Chitrapothi is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). It is not an OSI open source license.

- **Free:** personal use, hobby projects, study, research, and use by charities, schools, public research bodies, and government institutions.
- **Not allowed without a commercial license:** any use by or for a business. That includes hosting it for clients, using it in paid work, or selling it as part of a product or service.

For a commercial license, email [contact@d3tech.agency](mailto:contact@d3tech.agency).

Fonts and icons in exports keep their own licenses: every bundled font under the SIL Open Font License, and Lucide under the ISC License. Exported ZIP files include the fonts the frame uses and their license files.
