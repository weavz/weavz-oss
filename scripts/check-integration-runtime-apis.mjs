#!/usr/bin/env node

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
const DEFAULT_REGISTRY = resolve(ROOT, 'packages/core/src/integrations/integration-registry.json')
const DEFAULT_LOCAL_DIR = resolve(ROOT, 'packages/core/src/integrations')

const FORBIDDEN = [
  { name: 'createWaitpoint', pattern: /\bcreateWaitpoint\b/g },
  { name: 'waitForWaitpoint', pattern: /\bwaitForWaitpoint\b/g },
  { name: 'run.pause', pattern: /\brun\s*\.\s*pause\b/g },
  { name: 'generateResumeUrl', pattern: /\bgenerateResumeUrl\b/g },
  { name: 'executionType', pattern: /\bexecutionType\b/g },
  { name: 'resumePayload', pattern: /\bresumePayload\b/g },
  { name: 'PauseType', pattern: /\bPauseType\b/g },
]

function parseArgs(argv) {
  const args = {
    root: ROOT,
    registry: DEFAULT_REGISTRY,
    localDir: DEFAULT_LOCAL_DIR,
    scanDir: [],
    noRegistry: false,
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--root') args.root = resolve(argv[++i])
    else if (arg === '--registry') args.registry = resolve(argv[++i])
    else if (arg === '--local-dir') args.localDir = resolve(argv[++i])
    else if (arg === '--scan-dir') args.scanDir.push(resolve(argv[++i]))
    else if (arg === '--no-registry') args.noRegistry = true
    else {
      console.error(`Unknown argument: ${arg}`)
      process.exit(2)
    }
  }

  return args
}

function isSourceFile(path) {
  if (path.endsWith('.d.ts')) return false
  if (!/\.(ts|js|mjs|cjs)$/.test(path)) return false
  const normalized = path.replaceAll('\\', '/')
  return !/(\btests?\b|__tests__|\.test\.|\.spec\.)/.test(normalized)
}

function listSourceFiles(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && !entry.name.startsWith('.')) listSourceFiles(full, out)
      continue
    }
    if (entry.isFile() && isSourceFile(full)) out.push(full)
  }
  return out
}

function registryPackageDirs(registryPath, root) {
  if (!existsSync(registryPath)) return []
  const registry = JSON.parse(readFileSync(registryPath, 'utf-8'))
  const dirs = new Set()
  for (const entry of Object.values(registry)) {
    const packageName = entry?.packageName
    if (typeof packageName !== 'string' || !packageName.startsWith('@activepieces/piece-')) continue
    const packageDir = resolve(root, 'node_modules', packageName)
    if (existsSync(packageDir) && statSync(packageDir).isDirectory()) dirs.add(packageDir)
  }
  return [...dirs].sort()
}

function lineAndColumn(content, index) {
  const before = content.slice(0, index)
  const lines = before.split('\n')
  return { line: lines.length, column: lines[lines.length - 1].length + 1 }
}

function scanFile(file, root) {
  const content = readFileSync(file, 'utf-8')
  const violations = []
  for (const forbidden of FORBIDDEN) {
    forbidden.pattern.lastIndex = 0
    for (const match of content.matchAll(forbidden.pattern)) {
      const position = lineAndColumn(content, match.index || 0)
      violations.push({
        file: relative(root, file),
        line: position.line,
        column: position.column,
        api: forbidden.name,
      })
    }
  }
  return violations
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const scanRoots = args.scanDir.length > 0
    ? args.scanDir
    : [
        args.localDir,
        ...(args.noRegistry ? [] : registryPackageDirs(args.registry, args.root)),
      ]

  const files = [...new Set(scanRoots.flatMap(dir => listSourceFiles(dir)))].sort()
  const violations = files.flatMap(file => scanFile(file, args.root))

  if (violations.length > 0) {
    console.error('Unsupported ActivePieces runtime APIs found in exposed integrations:')
    for (const violation of violations) {
      console.error(`  - ${violation.file}:${violation.line}:${violation.column} uses ${violation.api}`)
    }
    process.exit(1)
  }

  console.log(`Integration runtime API check passed (${files.length} files scanned).`)
}

main()
