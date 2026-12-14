import { test, expect, type Page } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import { InvalidGrantError } from '@modelcontextprotocol/sdk/server/auth/errors.js'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { once } from 'node:events'
import { mkdtempDisposable, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import sharp from 'sharp'
import { unzipSync } from 'fflate'
import { createApp } from '../server/app'
import { assetIds, examples } from '../src/examples'
import { formatVersion, indexDesign, newFrame, parseDesign } from '../src/model'

const design = `<div layer-name="Report" style="width:640px;background:linear-gradient(120deg,#141f3b,#233560);padding:36px;display:flex;flex-direction:column;gap:16px;color:#ffffff;border-radius:20px">
  <span style="font-size:14px;letter-spacing:1px;color:#9ddace">MARCH   /   STUDIO REPORT</span>
  <h1 style="font-size:38px;letter-spacing:-1px">Design review</h1>
  <div style="display:flex;gap:12px">
    <div style="flex:1;background:#ffffff;border-radius:16px;display:flex;flex-direction:column;padding:20px;gap:8px">
      <span style="font-size:14px;color:#66758d">Files reviewed</span><strong style="font-size:32px;color:#1f2d44">128</strong>
    </div>
    <div style="flex:1;background:#c7f5dd;border-radius:16px;display:flex;flex-direction:column;padding:20px;gap:8px">
      <span style="font-size:14px;color:#356551">Ready to ship</span><strong style="font-size:32px;color:#133027">96</strong>
    </div>
  </div>
</div>`

const id = z.uuid()
const callback = 'http://127.0.0.1:47291/callback'

class Provider implements OAuthClientProvider {
  info?: OAuthClientInformationMixed
  saved?: OAuthTokens
  verifier = ''
  target?: URL
  readonly redirectUrl = callback
  readonly clientMetadata = {
    client_name: 'Studio agent', redirect_uris: [callback], token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
  }
  clientInformation() { return this.info }
  saveClientInformation(info: OAuthClientInformationMixed) { this.info = info }
  tokens() { return this.saved }
  saveTokens(tokens: OAuthTokens) { this.saved = tokens }
  redirectToAuthorization(url: URL) { this.target = url }
  saveCodeVerifier(verifier: string) { this.verifier = verifier }
  codeVerifier() { return this.verifier }
}

async function authorize(page: Page, endpoint: URL, access: 'edit' | 'read', password?: string) {
  const provider = new Provider()
  const first = new StreamableHTTPClientTransport(endpoint, { authProvider: provider })
  await expect(new Client({ name: 'studio-test', version: '1.0' }).connect(first)).rejects.toThrow(UnauthorizedError)
  if (!provider.target) throw new Error('No authorization URL')
  expect(provider.target.pathname).toBe('/oauth/authorize')
  await page.route(`${callback}**`, route => route.fulfill({ body: 'Connected' }))
  await page.goto(provider.target.href)
  if (password) {
    await page.getByPlaceholder('New password').fill(password)
    await page.getByText('Create password').click()
  }
  await expect(page.getByText('Allow Studio agent', { exact: false })).toBeVisible()
  await page.getByLabel('Access').selectOption(access)
  await page.getByText('Allow access').click()
  await page.waitForURL(url => url.href.startsWith(callback))
  const result = new URL(page.url())
  expect(result.searchParams.get('iss')).toBe(endpoint.origin)
  await first.finishAuth(result.searchParams.get('code') ?? '')
  const client = new Client({ name: 'studio-test', version: '1.0' })
  await client.connect(new StreamableHTTPClientTransport(endpoint, { authProvider: provider }))
  return { client, provider }
}
const item = z.object({ id, name: z.string() })
const revision = z.object({ revision: z.number() })

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  return CallToolResultSchema.parse(await client.callTool({ name, arguments: args }))
}

async function read(client: Client, name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const res = await call(client, name, args)
  const first = res.content[0]
  if (first?.type !== 'text' || res.isError) throw new Error(`${name}: ${first?.type === 'text' ? first.text : 'Missing result'}`)
  return JSON.parse(first.text)
}

test('connect over OAuth from the server URL, build and revise real layers, undo, export and disconnect', async ({ page }, info) => {
  test.setTimeout(65_000)
  await using home = await mkdtempDisposable(join(tmpdir(), 'chitra-connector-'))
  const server = createApp({ dataDir: home.path, distDir: resolve('dist') })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No server')
  const url = `http://127.0.0.1:${address.port}`
  let client = new Client({ name: 'unused', version: '1.0' })
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  try {
    const connected = await authorize(page, new URL('/mcp', url), 'edit', randomUUID())
    client = connected.client
    await page.goto(url)
    const { tools } = await client.listTools()
    expect(tools.map(t => t.name)).toEqual(expect.arrayContaining(['get_selection', 'write_html', 'batch_edit', 'get_screenshot', 'export_layer', 'restore_revision']))
    const found = z.string().array().parse(await read(client, 'find_icons', { query: 'house' }))
    expect(found).toContain('House')
    const icon = z.array(z.object({ asset: z.string().length(64), layer: z.object({ kind: z.literal('icon'), icon: z.literal('House') }).loose() })).parse(await read(client, 'create_icon', {
      icons: [{ name: 'house', color: '#123456' }],
    }))[0]
    const art = z.object({ fileId: id }).parse(await read(client, 'create_file', { name: 'Artboard check' }))
    const artboard = z.object({ created: item.array() }).parse(await read(client, 'create_artboard', {
      fileId: art.fileId, revision: 1, name: 'Desktop', w: 480, h: 260,
      children: [{ kind: 'image', name: 'Icon', asset: icon?.asset, w: 48, h: 48 }, { ...icon?.layer, x: 64, w: 48, h: 48 }],
    }))
    const artRef = { fileId: art.fileId, nodeId: artboard.created[0]?.id }
    const code = (await call(client, 'get_html', artRef)).content[1]
    expect(code?.type === 'text' && code.text).toContain(`/api/assets/${icon?.asset}`)
    expect(code?.type === 'text' && code.text).toMatch(/data-icon="House"[^>]*>\s*<svg[^>]*stroke="#123456"/)
    const images = z.object({ images: z.array(z.object({ id: z.string() })) }).parse(await read(client, 'list_images'))
    expect(images.images[0]?.id).toBe(icon?.asset)
    await read(client, 'manage_file', { fileId: art.fileId, action: 'trash' })
    const file = z.object({ fileId: id, layers: item.array(), url: z.url() }).parse(await read(client, 'create_file', { name: 'Studio report', html: design }))
    const fileId = file.fileId
    const nodeId = file.layers[0]?.id
    await page.getByRole('link', { name: 'Studio report' }).click({ timeout: 8000 })
    const canvas = page.locator('.plane')
    await canvas.getByText('Design review').click()
    const tree = z.object({ matches: item.array() }).parse(await read(client, 'find_layers', { fileId, query: 'Design review', kind: 'text' }))
    const heading = tree.matches[0]?.id
    await expect.poll(async () => z.object({ selection: item.array().optional() }).parse(await read(client, 'get_selection')).selection?.[0]?.id).toBe(heading)
    const change = { fileId, revision: 1, operations: [{ op: 'update', id: heading, props: { text: 'Monthly overview', color: '#ffffff' } }] }
    expect(revision.parse(await read(client, 'batch_edit', change)).revision).toBe(2)
    expect((await call(client, 'batch_edit', change)).isError).toBe(true)
    await expect(canvas.getByText('Monthly overview')).toBeVisible()
    const nested = (await call(client, 'get_screenshot', { fileId, nodeId: heading })).content[1]
    if (nested?.type !== 'image') throw new Error('Missing nested selection screenshot')
    const nestedMeta = await sharp(Buffer.from(nested.data, 'base64')).metadata()
    expect(nestedMeta.width).toEqual(568)
    await page.keyboard.press('Meta+z')
    await expect(canvas.getByText('Design review')).toBeVisible()
    await expect(page.getByRole('status')).toHaveText('Saved')
    expect(revision.parse(await read(client, 'get_tree', { fileId })).revision).toBe(3)
    await expect.poll(async () => z.object({ busy: z.boolean().optional() }).parse(await read(client, 'get_selection', { fileId })).busy).toBe(false)
    const restored = await read(client, 'restore_revision', { fileId, revision: 3, targetRevision: 2 })
    expect(revision.parse(restored).revision).toBe(4)
    await expect(canvas.getByText('Monthly overview')).toBeVisible()
    const result = await read(client, 'write_html', { fileId, revision: 4, parentId: nodeId, html: '<button class="cta" style="background:#628af0;padding:12px;color:#fff;border-radius:10px;cursor:pointer;margin-top:8px">Open report</button>' })
    const written = z.object({ revision: z.number(), created: item.array(), warnings: z.array(z.strictObject({
      severity: z.enum(['dropped', 'ignored']), element: z.string().min(1), attribute: z.string().optional(), property: z.string().optional(),
      value: z.string().optional(), message: z.string().min(1), suggestion: z.string().min(1), layerId: id,
    })) }).parse(result)
    expect(written.revision).toBe(5)
    const button = written.created[0]
    if (!button) throw new Error('Missing button')
    expect(written.warnings.map(({ severity, element, attribute, property, layerId }) => ({ severity, element, attribute, property, layerId }))).toEqual([
      { severity: 'dropped', element: 'button', attribute: 'class', property: undefined, layerId: button.id },
      { severity: 'ignored', element: 'button', attribute: undefined, property: 'cursor', layerId: button.id },
      { severity: 'dropped', element: 'button', attribute: undefined, property: 'margin-top', layerId: button.id },
    ])
    await expect(canvas.getByText('Open report')).toBeVisible()
    await read(client, 'set_selection', { fileId, ids: [nodeId] })
    await expect(page.locator('.chosen .layer-name')).toHaveText('Report')
    await page.mouse.move(15, 700)
    await expect(page.locator('.toast')).not.toBeVisible({ timeout: 6500 })
    await page.screenshot({ path: info.outputPath('agent-editor.png') })
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: url })
    for (const [target, layerName] of [[button.id, button.name], [nodeId, 'Report']] as const) {
      await read(client, 'set_selection', { fileId, ids: [target] })
      await expect(page.locator('.tree .chosen .layer-name')).toHaveText(layerName)
      const html = (await call(client, 'get_html', { fileId, nodeId: target })).content[1]
      if (html?.type !== 'text') throw new Error('Missing HTML')
      await page.keyboard.press('Meta+Alt+c')
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(html.text)
    }
    for (const scale of [1, 2]) {
      const shot = await call(client, 'get_screenshot', { fileId, nodeId, scale })
      const image = shot.content[1]
      if (image?.type !== 'image') throw new Error('Missing PNG')
      const png = sharp(Buffer.from(image.data, 'base64'))
      expect((await png.metadata()).width).toBe(640 * scale)
      if (scale === 2) await png.toFile(info.outputPath('agent-output.png'))
    }
    const exported = z.object({ exports: z.object({ nodeId: id, name: z.string(), file: z.string() }).array() })
    const bundle = await call(client, 'export_layer', { fileId, nodeIds: [button.id, nodeId] })
    const summary = exported.parse(JSON.parse(bundle.content[0]?.type === 'text' ? bundle.content[0].text : '{}'))
    expect(summary.exports.map(e => e.file)).toEqual([`${button.name}.zip`, 'Report.zip'])
    const pages = bundle.content.slice(1).map(zip => {
      if (zip.type !== 'resource' || !('blob' in zip.resource)) throw new Error('Missing ZIP')
      return new TextDecoder().decode(unzipSync(Buffer.from(zip.resource.blob, 'base64'))['index.html'])
    })
    expect(bundle.content[1]?.type === 'resource' && bundle.content[1].resource.uri).toMatch(new RegExp(`/layers/${button.id}/`))
    expect(pages[0]).toContain('Open report')
    expect(pages[0]).toContain(`<title>${button.name}</title>`)
    expect(pages[0]).not.toContain('Monthly overview')
    expect(pages[1]).toContain('Monthly overview')
    const buttonBounds = (await call(client, 'inspect_layout', { fileId, nodeId: button.id })).content[1]
    const buttonWidth = z.object({ bounds: z.record(z.string(), z.object({ w: z.number() })) })
      .parse(JSON.parse(buttonBounds?.type === 'text' ? buttonBounds.text : '{}')).bounds[button.id]?.w ?? 0
    const png = await call(client, 'export_layer', { fileId, nodeIds: [button.id], format: 'png', scale: 2 })
    expect(exported.parse(JSON.parse(png.content[0]?.type === 'text' ? png.content[0].text : '{}')).exports[0]?.file).toBe(`${button.name}@2x.png`)
    if (png.content[1]?.type !== 'image') throw new Error('Missing button PNG')
    const buttonPng = sharp(Buffer.from(png.content[1].data, 'base64'))
    expect((await buttonPng.metadata()).width).toBe(Math.ceil(buttonWidth - .01) * 2)
    const corner = await buttonPng.ensureAlpha().raw().toBuffer()
    expect(corner[3]).toBe(0)
    const html = (await call(client, 'export_layer', { fileId, nodeIds: [button.id], format: 'html' })).content[1]
    expect(html?.type === 'resource' && 'text' in html.resource && html.resource.text).toContain('Open report')
    const legacy = (await call(client, 'export_frame', { fileId, nodeId })).content[1]
    expect(legacy?.type === 'resource' && legacy.resource.uri).toMatch(/\/Report\.zip$/)
    const bounds = (await call(client, 'inspect_layout', { fileId, nodeId })).content[1]
    expect(bounds?.type === 'text' && bounds.text).toContain('"w":640')
    const review = z.object({ passed: z.boolean(), findings: z.array(z.object({ rule: z.string(), layerId: id, fix: z.unknown() })) })
    const first = review.parse(await read(client, 'check_design', { fileId, nodeId }))
    expect(first.passed).toBe(false)
    expect(first.findings.map(f => f.rule)).toContain('default-name')
    const fixes = { fileId, revision: 5, operations: first.findings.map(f => f.fix) }
    await expect.poll(async () => {
      const res = await call(client, 'batch_edit', fixes)
      const text = res.content[0]?.type === 'text' ? res.content[0].text : ''
      return res.isError && text.includes('unsaved changes') ? 'busy' : res.isError ? text : 'applied'
    }).toBe('applied')
    expect(review.parse(await read(client, 'check_design', { fileId, nodeId }))).toEqual({ passed: true, findings: [] })
    await page.getByTitle('MCP connections').click()
    await expect(page.getByRole('dialog').getByText(`${url}/mcp`, { exact: true })).toBeVisible()
    await expect(page.getByText('Studio agent', { exact: false })).toBeVisible()
    await page.screenshot({ path: info.outputPath('agent-panel.png') })
    page.once('dialog', d => d.accept())
    await page.getByText('Disconnect').click()
    await expect(page.getByText('No apps connected yet.')).toBeVisible()
    const Authorization = `Bearer ${connected.provider.saved?.access_token}`
    expect((await fetch(`${url}/mcp`, { method: 'POST', headers: { Authorization, 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(401)
    await expect(client.listTools()).rejects.toThrow(InvalidGrantError)
    expect(errors).toEqual([])
  } finally {
    await client.close()
    server.closeAllConnections()
    server.close()
  }
})

test('agents list every example, create a file from each one with its images, and copy a section into another file', async ({ page }) => {
  test.setTimeout(40_000)
  await using home = await mkdtempDisposable(join(tmpdir(), 'chitra-examples-'))
  const server = createApp({ dataDir: home.path, distDir: resolve('dist') })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No server')
  const url = `http://127.0.0.1:${address.port}`
  let client = new Client({ name: 'unused', version: '1.0' })
  try {
    client = (await authorize(page, new URL('/mcp', url), 'edit', randomUUID())).client
    const size = z.object({ id, name: z.string(), w: z.number(), h: z.number() })
    const listed = z.array(z.object({ id: z.string(), name: z.string(), description: z.string(), artboards: z.array(size.extend({ sections: size.array() })) }))
      .parse(await read(client, 'list_examples'))
    expect(listed.map(({ id, name, artboards }) => ({ id, name, artboards: artboards.map(({ name, w, h }) => ({ name, w, h })) })))
      .toEqual(examples.map(({ id, name, document }) => ({ id, name, artboards: document.layers.map(({ name, w, h }) => ({ name, w, h })) })))
    const images = async () => z.object({ images: z.array(z.object({ id: z.string() })) }).parse(await read(client, 'list_images')).images.map(image => image.id)

    for (const example of examples) {
      const file = z.object({ fileId: id, layers: item.array(), warnings: z.array(z.unknown()) })
        .parse(await read(client, 'create_file', { name: example.name, example: example.id }))
      expect(file.warnings).toEqual([])
      expect(file.layers.map(layer => layer.name)).toEqual(example.document.layers.map(layer => layer.name))
      expect(file.layers.map(layer => layer.id)).not.toEqual(example.document.layers.map(layer => layer.id))
      expect(await images()).toEqual(expect.arrayContaining(assetIds(example.document)))
      const shot = await call(client, 'get_screenshot', { fileId: file.fileId, nodeId: file.layers[0]?.id })
      expect(shot.isError).toBeFalsy()
    }

    const [uploaded] = z.array(z.object({ asset: z.string() })).parse(await read(client, 'create_icon', { icons: [{ name: 'House' }] }))
    const withIcon = await call(client, 'create_file', { name: 'Uploaded icon', html: `<div layer-name="Card" style="display:flex;padding:16px"><img layer-name="Icon" src="${uploaded?.asset}" style="width:24px;height:24px"></div>` })
    expect(withIcon.isError).toBeFalsy()

    const target = z.object({ fileId: id }).parse(await read(client, 'create_file', { name: 'Billing settings' }))
    const [board] = z.object({ created: item.array() }).parse(await read(client, 'create_artboard', {
      fileId: target.fileId, revision: 1, name: 'Billing / Desktop 1440', w: 1440, h: 900,
    })).created
    const toast = listed.find(entry => entry.id === 'design-system')?.artboards[0]?.sections.find(section => section.name === 'Toast')
    const inserted = z.object({ revision: z.number(), created: item.array() }).parse(await read(client, 'insert_example', {
      fileId: target.fileId, revision: 2, example: 'design-system', sectionId: toast?.id, parentId: board?.id,
    }))
    expect(inserted.created[0]?.name).toBe('Toast')
    expect(inserted.created.map(layer => layer.name)).toEqual(expect.arrayContaining(['Toast / Panel', 'Message', 'Undo']))
    expect(inserted.created[0]?.id).not.toBe(toast?.id)
    const node = z.object({ parentId: id, layer: z.object({ children: z.array(z.unknown()) }) })
      .parse(await read(client, 'get_node', { fileId: target.fileId, nodeId: inserted.created[0]?.id }))
    expect(node.parentId).toBe(board?.id)
    expect(node.layer.children.length).toBeGreaterThan(0)
    const html = (await call(client, 'get_html', { fileId: target.fileId, nodeId: inserted.created[0]?.id })).content[1]
    expect(html?.type === 'text' && html.text).toContain('Reminder sent to Lumen Health')

    const card = z.object({ created: item.array() }).parse(await read(client, 'insert_example', { fileId: target.fileId, revision: 3, example: 'pricing-card' })).created[0]
    const placed = z.object({ parentId: z.string(), layer: z.object({ x: z.number(), y: z.number() }) })
      .parse(await read(client, 'get_node', { fileId: target.fileId, nodeId: card?.id }))
    expect(placed).toMatchObject({ parentId: 'root', layer: { x: 1440 + 64, y: 0 } })

    const unknown = await call(client, 'insert_example', { fileId: target.fileId, revision: 4, example: 'design-system', sectionId: randomUUID() })
    expect(unknown.isError).toBe(true)
    expect(unknown.content[0]?.type === 'text' && unknown.content[0].text).toContain('Unknown section')
    expect((await call(client, 'create_file', { name: 'Both', example: 'pricing-card', html: '<p>Hi</p>' })).isError).toBe(true)
  } finally {
    await client.close()
    server.closeAllConnections()
    server.close()
  }
})

test('OAuth discovery, read-only grants, refresh, untrusted origins and invalid codes', async ({ page }) => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'chitra-http-'))
  const server = createApp({ dataDir: dir.path, distDir: resolve('dist') })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error('Missing HTTP server')
  const origin = `http://127.0.0.1:${addr.port}`
  const endpoint = new URL('/mcp', origin)
  let client = new Client({ name: 'unused', version: '1' })
  try {
    const challenge = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    expect(challenge.status).toBe(401)
    expect(challenge.headers.get('www-authenticate')).toContain(`resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`)
    const resource = await (await fetch(`${origin}/.well-known/oauth-protected-resource/mcp`)).json()
    expect(resource).toMatchObject({ resource: `${origin}/mcp`, authorization_servers: [origin] })
    const metadata = await (await fetch(`${origin}/.well-known/oauth-authorization-server`)).json()
    expect(metadata).toMatchObject({ issuer: origin, code_challenge_methods_supported: ['S256'], registration_endpoint: `${origin}/oauth/register` })
    const bad = await fetch(`${origin}/oauth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['http://evil.example/cb'] }),
    })
    expect(await bad.json()).toEqual({ error: 'invalid_redirect_uri' })

    const connected = await authorize(page, endpoint, 'read', randomUUID())
    client = connected.client
    const tools = (await client.listTools()).tools
    expect(tools.every(tool => tool.annotations?.readOnlyHint)).toBe(true)
    expect(await read(client, 'list_files')).toEqual([])
    expect((await call(client, 'create_file', { name: 'Not permitted' })).isError).toBe(true)

    const tokens = connected.provider.saved
    if (!tokens?.refresh_token) throw new Error('Missing refresh token')
    const Authorization = `Bearer ${tokens.access_token}`
    expect((await fetch(endpoint, { headers: { Authorization, origin: 'https://unexpected.example' }, method: 'POST', body: '{}' })).status).toBe(403)
    expect((await fetch(`${origin}/api/files`, { headers: { Authorization } })).status).toBe(401)
    const clientId = connected.provider.info?.client_id ?? ''
    const form = (fields: Record<string, string>) => fetch(`${origin}/oauth/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: clientId, ...fields }),
    })
    const reuse = await form({ grant_type: 'authorization_code', code: 'x'.repeat(43), code_verifier: 'y'.repeat(43), redirect_uri: callback })
    expect(await reuse.json()).toEqual({ error: 'invalid_grant' })
    const wrongResource = await form({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, resource: 'https://other.example/mcp' })
    expect(await wrongResource.json()).toEqual({ error: 'invalid_target' })

    connected.provider.saved = { ...tokens, access_token: `chitra_at_${'A'.repeat(43)}` }
    expect(await read(client, 'list_files')).toEqual([])
    expect(connected.provider.saved.refresh_token).not.toBe(tokens.refresh_token)
    const stale = await form({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token })
    expect(await stale.json()).toEqual({ error: 'invalid_grant' })
  } finally {
    await client.close()
    server.closeAllConnections()
    server.close()
  }
})

test('MCP reads stored v1 files at the current format, and a newer file is read-only for agents and the editor', async ({ page }, info) => {
  await using home = await mkdtempDisposable(join(tmpdir(), 'chitra-format-'))
  const server = createApp({ dataDir: home.path, distDir: resolve('dist') })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No server')
  const url = `http://127.0.0.1:${address.port}`
  const db = new DatabaseSync(join(home.path, 'chitra.sqlite'))
  const store = (name: string, document: unknown) => {
    const fileId = randomUUID()
    db.prepare('INSERT INTO files(id, name, updated, document) VALUES (?, ?, ?, ?)').run(fileId, name, Date.now(), JSON.stringify(document))
    return fileId
  }
  const storedVersion = (fileId: string) => JSON.parse(String(db.prepare('SELECT document FROM files WHERE id = ?').get(fileId)?.document)).version
  let client = new Client({ name: 'unused', version: '1.0' })
  try {
    client = (await authorize(page, new URL('/mcp', url), 'edit', randomUUID())).client
    for (const name of ['pricing-card', 'mcp-report']) {
      const original: unknown = JSON.parse(await readFile(resolve('server/fixtures/format-v1', `${name}.json`), 'utf8'))
      const fileId = store(name, original)
      const tree = z.object({ revision: z.number(), layers: z.record(z.string(), z.unknown()).array() })
        .parse(await read(client, 'get_tree', { fileId, detail: 'full', limit: 500 }))
      const expected = [...indexDesign(parseDesign(original)).values()].map(({ layer }) => ({ ...layer, children: undefined }))
      expect(tree.layers.map(({ depth, parentId, children, ...layer }) => ({ ...layer, children: undefined }))).toEqual(expected)
      const first = expected.find(layer => layer.kind === 'text')
      await read(client, 'batch_edit', { fileId, revision: tree.revision, operations: [{ op: 'update', id: first?.id, props: { name: 'Edited' } }] })
      expect(storedVersion(fileId)).toBe(formatVersion)
    }

    const readable = store('Readable newer file', { version: formatVersion + 1, layers: [{ ...newFrame('Future card'), future: { ok: true } }] })
    const unreadable = store('Unreadable newer file', { version: formatVersion + 1, layers: [{ kind: 'future' }] })
    const refusal = `format ${formatVersion + 1}, which is newer than this version of Chitrapothi (format ${formatVersion})`
    for (const [name, args] of [['get_tree', {}], ['batch_edit', { revision: 1, operations: [{ op: 'update', id: randomUUID(), props: { name: 'Edited' } }] }], ['write_html', { revision: 1, html: '<p>Hi</p>' }]] as const) {
      const res = await call(client, name, { fileId: readable, ...args })
      expect(res.isError).toBe(true)
      expect(res.content[0]?.type === 'text' && res.content[0].text).toContain(refusal)
    }
    expect(storedVersion(readable)).toBe(formatVersion + 1)

    let saves = 0
    page.on('request', request => { if (request.method() === 'PUT') saves++ })
    await page.goto(`${url}/#file/${readable}`)
    await expect(page.getByRole('status')).toHaveText('Read only: newer format')
    await expect(page.getByRole('status')).toHaveAttribute('title', new RegExp(refusal.replace(/[()]/g, '\\$&')))
    await expect(page.getByRole('status').getByRole('button')).toHaveCount(0)
    await expect(page.locator('.layer-name', { hasText: 'Future card' })).toBeVisible()
    await page.screenshot({ path: info.outputPath('newer-format.png') })
    await page.goto(`${url}/#file/${unreadable}`)
    await expect(page.getByText(refusal)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Back to files' })).toBeVisible()
    expect(saves).toBe(0)
    expect(storedVersion(readable)).toBe(formatVersion + 1)
  } finally {
    db.close()
    await client.close()
    server.closeAllConnections()
    server.close()
  }
})
