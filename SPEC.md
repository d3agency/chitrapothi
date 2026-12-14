# Chitrapothi, a design tool you host

Dhruv approved this scope on 14 December 2026. After reviewing step 1, he authorized steps 2 through 6 without further routine approval. The single-user release has shipped, with agent access added to it. [Scope changes since approval](#scope-changes-since-approval) lists what moved, and [The agent-ready release](#the-agent-ready-release) describes the next goal.

Budget **10 to 18 weeks** for one experienced full-time engineer to build the single-user release. Spend the first 1 to 2 weeks testing whether a design still looks right outside the editor.

## What the first release must prove

Design a pricing card on your own server. Duplicate it for a narrower screen, change the text, and export both versions as editable HTML and CSS. Reopen the file tomorrow and keep working. Neither the editor nor the exported page needs a vendor account or an internet connection to run.

The key test is a longer plan name. When it wraps, the price and button below it must move down together. The exported page must do the same. A screenshot of a card or a collection of absolutely positioned text boxes would fail this test.

## Which product are we building?

The proposal borrows Figma's selection, layers, and inspector workflow and Paper's use of browser layout. It targets people who design web interfaces and want to own the files and the code they export.

- If private team design is the priority, try self-hosted Penpot with a real team file first. Check its export against the pricing card before building a new editor.
- If we need control over the design format and generated markup, build Chitrapothi around HTML and CSS. We control layout and export behavior, but have to build the editing tools.
- If the goal is broad Figma compatibility, plan for a multi-year team project. That includes vector path editing, text fidelity, file conversion, and collaboration.

Paper also lets agents edit files through the Model Context Protocol (MCP). If the main goal is to refine an agent's first draft by hand, move agent access into the first experiment. That changes how the editor authorizes, validates, and undoes edits. Refining agent drafts did turn out to be the main use, so agent access shipped in the first release.

## How the editor behaves

The first release supports one owner, one private workspace, and one active writer per file. It targets desktop Chrome on macOS with a mouse or trackpad. Each file has one canvas with multiple named frames.

### Open a file

The file list supports create, rename, duplicate, reopen, and move to trash. Restoring a file also restores its images. A duplicate has independent layers. Editing or trashing the original must not break the copy.

### Work on the canvas

The left panel shows nested layers. The center shows the canvas. The right panel edits the selection. The toolbar offers select, frame, rectangle, text, and image tools. The file header shows save status and export actions.

- Pan with Space and drag. Zoom around the pointer. Fit the selection or all frames in view.
- Select on the canvas or in the layer tree. Double-click to enter a frame or edit text. Escape moves out one level.
- Shift-click to select multiple siblings. Move, resize, nudge, duplicate, delete, and align them. Snap to sibling edges and centers.
- Rename, hide, lock, reorder, and nest layers. A locked layer cannot move by accident. Changing a parent cannot create a cycle.
- Undo a complete drag in one step. Redo restores it. Text shortcuts apply to the text while typing. Undo history lasts for the current session.

### Lay out a screen

Free layout keeps explicit positions. In a flex row or column, dragging a child changes its order. The inspector controls gap, padding, alignment, and whether a child has a fixed size, fits its content, or fills available space. Resizing a parent recalculates its children's positions.

Frames and rectangles support solid fills, borders, corner radius, and opacity. Text supports one style per layer, including font, weight, size, line height, color, and alignment. Use bundled fonts and local PNG, JPEG, or WebP images. Images can fit inside a frame or crop to fill it.

### Hand off a design

Export a selected frame as a PNG at 1× or 2×, or download a ZIP with HTML, CSS, fonts, and images. Opening the extracted page must not require the editor, a build tool, or an external URL. Preserve flex layout and editable text. Exclude hidden layers and editor controls.

The output is static markup. A button drawn on the canvas has no application logic. Two frame widths do not automatically become media queries. Editing the exported files does not update the design.

## How self-hosting works

The proposed deployment runs on one host with Docker Compose. The owner sets a password at first launch through local access. The service binds to localhost by default. Remote use requires a private network or an HTTPS reverse proxy. There is no public signup.

- Require an authenticated session for documents, assets, and exports. Reject unsupported uploads and oversized images. Treat text as text, never executable markup.
- Keep the database, image files, and any uploaded data on a persistent volume. Bundle runtime dependencies and fonts. No hosted login, telemetry, or third-party storage is required.
- Show **Saving**, **Saved**, or **Save failed**. Only report success after the server commits the revision. Keep unsaved changes in the open tab, offer retry, and warn before closing it.
- Open a second tab read-only while another tab edits. Reject stale saves on the server even if the first tab reconnects later. Offer to save conflicting work as a separate file.
- Document how to stop writes, back up the volume, and restore it on a fresh host. Verify file contents and images after restore. Back up before upgrades and refuse to open a newer, unsupported file format for writing.

## How to test the rendering approach

Start with a TypeScript web client and a small Node.js service. Use SQLite for file metadata and versioned JSON documents. Store images separately and refer to them by stable asset IDs. This proposal assumes one server process. A shared service for many teams would need a different capacity plan.

The document records each layer's stable ID, type, ordered children, layout, style, and content. Selection, viewport, and drag previews stay local to the browser. Each completed edit changes the document once. Saving checks the last known revision so an older copy cannot overwrite a newer one.

Use browser elements for the design and a separate overlay for selection handles and guides. Generate the canvas and export from the same layout rules. Browser text and flex layout are the reason to favor this approach over drawing every glyph ourselves.

The first experiment compares direct browser rendering with rendering only visible frames. Test nested selection and text editing at different zoom levels. Compare both with a sample file of 20 frames and 1,000 layers. These are proposed test sizes, not measured limits.

Record the machine and browser, drag responsiveness, export differences, and any lost selections. At 50%, 100%, and 200% zoom, clicking the same word must select the same layer. At matching frame widths, the canvas and export must break lines in the same places. Resolve differences before adding tools, then revisit the estimate.

## Six steps to a private release

Each row includes implementation, tests, and a demo. Review the result before moving to the next row. The first experiment uses a sample document. It is not a usable editor.

| Step | Review check | Weeks |
| --- | --- | ---: |
| 1. Test layout | Resize a sample card, edit its title, and compare its exported page at the same width. Check selection at different zoom levels. | 1 to 2 |
| 2. Edit layers | Start blank, draw two frames, move nested layers, and undo a drag without changing the selection. | 2 to 3 |
| 3. Build layouts | Build the pricing card by hand. Duplicate it at 360 and 720 pixels wide. Change the title and verify wrapping, spacing, and image cropping. | 2 to 3 |
| 4. Keep files safe | Sign in, save, restart, and reopen a file. Interrupt a save, retry it, and prove another tab cannot overwrite the result. | 2 to 4 |
| 5. Export designs | Export both sizes. Compare text breaks and bounds in a clean browser with networking disabled. Check PNG dimensions and appearance. | 2 to 3 |
| 6. Ship privately | Install on a clean host, deny anonymous file access, restore a backup, and repeat the full workflow without internet access. | 1 to 3 |

The first three steps total **5 to 8 weeks** for a hands-on editor without durable files. All six total **10 to 18 engineer-weeks**. The low end assumes the browser handles text and export consistently. The high end allows for fixes to zoom, font loading, image export, and save recovery. Time waiting for reviews is separate.

## What changes the estimate?

The following estimates are additional work for the same engineer. They are rough planning ranges, not commitments. Re-estimate after the first experiment, especially if multiple people or agents must edit together.

| Addition | Work beyond the first release | Weeks |
| --- | --- | ---: |
| Agent access (shipped in release 1) | Let an authorized agent inspect a selection and propose a bounded edit through MCP. Preview, apply, and undo the edit as one action. | 2 to 4 |
| Paste HTML (shipped for agents as `write_html`) | Convert a limited set of tags and inline styles into editable layers. Report unsupported content and block scripts and remote loads. | 2 to 4 |
| Shared UI | Add reusable components, shared styles, local overrides, and updates to all instances within a file. | 4 to 8 |
| Live teamwork | Add accounts, invitations, file permissions, presence, simultaneous edits, reconnection, and per-user undo. | 10 to 18 |

Live editing changes the document and undo model. If it is essential at launch, test two writers in step 1 instead of adding sync at the end. The first release also excludes vector pens and boolean operations, Figma file import, prototypes, comments, plugins, shaders, native apps, and offline sync.

## Approved scope

As approved, one designer edits manually and exports static HTML and CSS. Live collaboration, agent access, and framework-specific code generation were outside the first release. Verify the working result at each milestone.

### Scope changes since approval

The decision log in Spool records each change with its reason. It is the "Decision log" doc in the Platform project of team Chitrapothi (CPT).

- **Agent access moved into release 1.** A remote MCP server lets an authorized agent read and edit every design. It signs in with OAuth 2.1, dynamic client registration, S256 PKCE, and hashed tokens. Each agent edit is one revision. An open tab shows it as it lands, and you can undo it there.
- **HTML import shipped as an agent tool, not as paste.** The MCP tools `write_html` and `create_file` turn a limited set of tags and inline CSS into native layers. They block scripts, event handlers, and remote URLs, and report every part they could not import. The editor itself still has no HTML paste.
- **Export covers any layer, not just frames.** Export means the selected layers, of any kind, as PNG at 1× or 2×, as an offline ZIP, or copied as HTML. It does not depend on reusable components.
- **Text has a wider style set.** Text has 13 bundled offline fonts, weights limited to the ones each font ships, italic, case transforms, line clamps, and underline and strikethrough styles. Each text layer still has one style.
- **Live collaboration stays deferred** until after the agent-ready release. It changes the document and undo model.
- **Client share links and comments moved into scope (14 December 2026).** The first release listed comments as excluded. Dhruv asked for links that a client opens without an account, with Figma-style comments pinned to the canvas. A link shares one whole file live, read-only, minus hidden layers. Comments and links live in their own tables, not in the document, so the format version does not change. Client accounts, email notifications, mobile tuning, published snapshots, and per-artboard links stay out of this version.
- **Document format versions.** An optional field that is new does not change the format version. A change to the shape of an existing field raises the version and migrates older files. An older build opens a newer file read-only.

## The agent-ready release

Goal: an agent or a person builds a production-grade screen in Chitrapothi on the first try. That needs real typography, the CSS primitives that real interfaces use, and export of exactly the piece you want. Examples prove the quality bar, and an evaluation measures it. The roadmap doc in the Spool Platform project orders the tickets.

Dhruv set the priorities on 14 December 2026. Agent reliability work runs alongside all three:

1. **Text editing.** Underlines, fonts, weights, italic, and the font picker need no format change and come first. Rich text, with several styles in one text layer, comes after the format version bump.
2. **Production-level examples.** Example files are built through MCP and stored as JSON in the repo. Each one sets the quality bar for the editor and the export. The New file gallery offers them to people, and the tests use them as render and export fixtures.
3. **Export a specific component.** Export the selected layer or layers, export several at once, and copy them as HTML and CSS.

Agent reliability covers importing the CSS that real markup uses, a design guide generated from the model, `check_design` findings with fixes, warnings that say how to fix an import, and an evaluation harness. CSS primitives that examples need, such as colors with alpha, per-side padding and borders, vector icons, min and max sizes, wrapping, absolute children, and clipping, come after the examples. An example that needs one sooner pulls it forward.

## Sources and assumptions

[Paper's product overview](https://paper.design/) and [editor shortcuts](https://paper.design/docs/support) describe its canvas, frames, and export tools. Its guides cover [HTML paste limits](https://paper.design/docs/paste/html), [design tokens](https://paper.design/docs/tokens), and [agent access through MCP](https://paper.design/docs/mcp).

[Penpot's product overview](https://penpot.app/) and [self-hosting guide](https://help.penpot.app/technical-guide/getting-started/) describe the existing alternative. The estimates above come from the proposed work breakdown, not either vendor's development history.
