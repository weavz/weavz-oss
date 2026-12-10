import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const req = createRequire(path.join(root, 'package.json'))

// Resolve the dependency from the consumer that actually uses it. A patched
// top-level copy cannot establish that an older nested copy was not selected.
function packageAt(parent, name) {
  let dir = path.dirname(parent.resolve(name))
  while (dir !== path.dirname(dir)) {
    const file = path.join(dir, 'package.json')
    if (fs.existsSync(file)) {
      const manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (manifest.name === name) return { dir, version: manifest.version, req: createRequire(file) }
    }
    dir = path.dirname(dir)
  }
  throw new Error('Could not resolve ' + name + ' package')
}

const sharepoint = packageAt(req, '@activepieces/piece-microsoft-sharepoint')
const common = packageAt(sharepoint.req, '@activepieces/pieces-common')
const guard = packageAt(common.req, 'request-filtering-agent')
assert.equal(guard.version, '3.3.1')
const { getSsrfAgents } = common.req('./src/lib/http/axios/ssrf.js')
const { httpSsrfAgent, httpsSsrfAgent } = getSsrfAgents()
assert.equal(typeof httpSsrfAgent.createConnection, 'function')
assert.equal(typeof httpsSsrfAgent.createConnection, 'function')
httpSsrfAgent.destroy()
httpsSsrfAgent.destroy()

const api = createRequire(path.join(root, 'api/package.json'))
const framework = packageAt(api, '@activepieces/pieces-framework')
const shared = packageAt(framework.req, '@activepieces/shared')
const merge = packageAt(shared.req, 'deepmerge-ts')
assert.equal(merge.version, '8.0.2')
const { deepMergeAndCast } = shared.req('./src/lib/common/utils/utils.js')
assert.deepEqual(deepMergeAndCast({ sample: { left: 1 }, list: [1] },
  { sample: { right: 2 }, list: [2] }), { sample: { left: 1, right: 2 }, list: [1, 2] })
const nanoid = packageAt(shared.req, 'nanoid')
assert.ok(['3.3.18', '3.3.20'].includes(nanoid.version))
assert.equal(shared.req('nanoid').nanoid(12).length, 12)

const formData = packageAt(common.req, 'form-data')
assert.equal(formData.version, '4.0.7')
const FormData = common.req('form-data')
const form = new FormData()
form.append('test-field', 'sample')
assert.match(form.getHeaders()['content-type'], /^multipart\/form-data; boundary=/)
assert.ok(form.getLengthSync() > 0)

// Use a synthetic in-memory image. This validates the installed native binary
// for this host only; it makes no network or provider connection.
const miniflare = packageAt(req, 'miniflare')
const sharp = packageAt(miniflare.req, 'sharp')
assert.equal(sharp.version, '0.35.5')
const png = await miniflare.req('sharp')({ create: {
  width: 2, height: 2, channels: 3, background: { r: 20, g: 40, b: 60 },
} }).png().toBuffer()
assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
console.log('Verified release dependency compatibility: SharePoint HTTP agents, Activepieces shared merge and IDs, multipart forms, and native PNG encoding.')
