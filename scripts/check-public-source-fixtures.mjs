// Release-time check for manually embedded adapter examples and inlined branding.
// Do not print matched literals: an offending value may itself be private.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = fileURLToPath(new URL('../', import.meta.url))
const adapters = path.join(root, 'packages/core/src/integrations')
const findings = []
const sensitive = /phone|^mobile$|^fax$|street|addressline|postalcode|postcode|zipcode|billingaddress|shippingaddress|address1|address2|^(firstname|lastname|fullname|password|authtoken|accesstoken|securitytoken|sessionid|token|clientsecret|apikey|creditcard|cardnumber|accountnumber)$/
const email = /\b[A-Z0-9._%+-]+@([A-Z0-9.-]+\.[A-Z]{2,})\b/gi
const reserved = /(?:^|\.)example\.(?:com|org|net|invalid)$|\.invalid$|\.test$/i
const binaryImage = /data:image\/[a-z0-9+.-]+;base64,[a-z0-9+/]{24}/i
function nested(node, fn) {
  fn(node)
  ts.forEachChild(node, child => nested(child, fn))
}
function isSensitiveExample(node, src) {
  let reject = false
  nested(node, p => {
    if (ts.isPropertyAssignment(p) && ((ts.isStringLiteralLike(p.initializer) && p.initializer.text.trim()) || ts.isNumericLiteral(p.initializer))) {
      if (sensitive.test(p.name.getText(src).toLowerCase().replace(/[^a-z0-9]/g, ''))) reject = true
    }
    if (ts.isStringLiteralLike(p) && [...p.text.matchAll(email)].some(m => !reserved.test(m[1]))) reject = true
  })
  return reject
}
let scanned = 0
for (const item of fs.readdirSync(adapters, { withFileTypes: true })) {
  if (!item.isDirectory()) continue
  const file = path.join(adapters, item.name, 'index.ts')
  if (!fs.existsSync(file)) continue
  scanned++
  const source = fs.readFileSync(file, 'utf8')
  if (binaryImage.test(source)) findings.push(path.relative(root, file) + ': embedded image')
  if (!source.includes('sampleData')) continue
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  nested(ast, node => {
    if (ts.isPropertyAssignment(node) && node.name.getText(ast).replace(/^['"]|['"]$/g, '') === 'sampleData' && isSensitiveExample(node.initializer, ast))
      findings.push(path.relative(root, file) + ':' + (ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1) + ': unreviewed example')
  })
}
// Legacy generated artwork files must not silently return to the published tree.
for (const f of ['api/src/lib/engine/integration-logos.ts', 'packages/core/src/integrations/integration-logos.ts', 'packages/core/src/integrations/integration-metadata-cache.json']) {
  if (fs.existsSync(path.join(root, f)) && binaryImage.test(fs.readFileSync(path.join(root, f), 'utf8'))) findings.push(f + ': embedded images')
}
if (findings.length) throw new Error('Public source guard rejected:\n' + findings.join('\n'))
console.log(`Verified public adapter fixture/embedded-image checks for ${scanned} source adapters.`)
