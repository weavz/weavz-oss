/**
 * Patches node_modules dependencies that crash CF Workers at import time.
 *
 * Run via: node scripts/patch-deps.mjs
 * Called automatically by `postinstall` in root package.json.
 *
 * Patched modules:
 * - airtable/lib/abort-controller.js: The original does `new Request('')` to detect
 *   browser AbortController support. CF Workers has Request but rejects empty string URLs.
 *   The patch exports native AbortController directly (available in CF Workers and Node 16+).
 * - airtable/lib/airtable.umd.js: Same abort-controller detection code is inlined in the
 *   browserified UMD bundle. Wrangler uses the UMD via the package.json `browser` field,
 *   so this must also be patched.
 */

import { writeFileSync, readFileSync, existsSync } from 'fs'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import { patchNextStaticExportFallback } from './lib/next-static-export-patch.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '..')

// Full-file replacement patches
const replacePatches = [
  {
    file: 'node_modules/airtable/lib/abort-controller.js',
    content: `"use strict";
// Patched by scripts/patch-deps.mjs — avoids \`new Request('')\` crash in CF Workers
var AbortController;
if (typeof globalThis.AbortController !== 'undefined') {
    AbortController = globalThis.AbortController;
} else {
    AbortController = require('abort-controller');
}
module.exports = AbortController;
`,
  },
]

// Find-and-replace patches (for large bundled files)
const findReplacePatches = [
  {
    file: 'node_modules/airtable/lib/airtable.umd.js',
    find: `var AbortController;
var browserGlobal = typeof window !== 'undefined' ? window : typeof self !== 'undefined' ? self : null; // self is the global in web workers
if (!browserGlobal) {
    AbortController = require('abort-controller');
}
else if ('signal' in new Request('')) {
    AbortController = browserGlobal.AbortController;
}
else {
    /* eslint-disable @typescript-eslint/no-var-requires */
    var polyfill = require('abortcontroller-polyfill/dist/cjs-ponyfill');
    /* eslint-enable @typescript-eslint/no-var-requires */
    AbortController = polyfill.AbortController;
}`,
    replace: `var AbortController;
// Patched by scripts/patch-deps.mjs — avoids \`new Request('')\` crash in CF Workers
if (typeof globalThis.AbortController !== 'undefined') {
    AbortController = globalThis.AbortController;
} else {
    AbortController = require('abort-controller');
}`,
  },
]

let patched = 0
const total = replacePatches.length + findReplacePatches.length

for (const { file, content } of replacePatches) {
  const target = resolve(root, file)
  if (!existsSync(target)) {
    console.log(`[patch-deps] skip: ${file} (not found)`)
    continue
  }
  writeFileSync(target, content, 'utf-8')
  console.log(`[patch-deps] patched: ${file}`)
  patched++
}

for (const { file, find, replace } of findReplacePatches) {
  const target = resolve(root, file)
  if (!existsSync(target)) {
    console.log(`[patch-deps] skip: ${file} (not found)`)
    continue
  }
  const content = readFileSync(target, 'utf-8')
  if (!content.includes(find)) {
    console.log(`[patch-deps] skip: ${file} (pattern not found — already patched?)`)
    continue
  }
  writeFileSync(target, content.replace(find, replace), 'utf-8')
  console.log(`[patch-deps] patched: ${file}`)
  patched++
}

console.log(`[patch-deps] done (${patched}/${total} patches applied)`)

if (existsSync(resolve(root, 'website/package.json'))) {
  const nextPatch = patchNextStaticExportFallback(root)
  if (nextPatch.skipped) {
    console.log(`[patch-deps] skip: Next static-export fallback (${nextPatch.reason})`)
  } else {
    console.log(`[patch-deps] Next ${nextPatch.version} static-export fallback: ${nextPatch.patchedFiles} file(s) patched`)
  }
}
