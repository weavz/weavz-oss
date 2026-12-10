const STATEMENT_START_KEYWORDS = new Set([
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'do',
  'else',
  'export',
  'finally',
  'for',
  'function',
  'if',
  'import',
  'let',
  'return',
  'switch',
  'throw',
  'try',
  'var',
  'while',
  'with',
])

// Code Mode runs snippets inside an async function for top-level await. This
// conservatively rewrites a final expression statement into an explicit return
// so the sandbox can surface it as output.
function skipQuotedString(code: string, index: number, quote: '"' | "'"): number {
  let i = index + 1
  while (i < code.length) {
    const ch = code[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === quote) return i
    i += 1
  }
  return code.length - 1
}

function skipTemplateLiteral(code: string, index: number): number {
  let i = index + 1
  while (i < code.length) {
    const ch = code[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === '`') return i
    i += 1
  }
  return code.length - 1
}

function skipWhitespaceAndComments(code: string, index: number): number {
  let i = index
  while (i < code.length) {
    if (/\s/.test(code[i])) {
      i += 1
      continue
    }
    if (code[i] === '/' && code[i + 1] === '/') {
      i += 2
      while (i < code.length && code[i] !== '\n') i += 1
      continue
    }
    if (code[i] === '/' && code[i + 1] === '*') {
      i += 2
      while (i < code.length - 1 && !(code[i] === '*' && code[i + 1] === '/')) i += 1
      i = Math.min(i + 2, code.length)
      continue
    }
    break
  }
  return i
}

function skipIgnorableTopLevel(code: string, index: number): number {
  let i = index
  while (i < code.length) {
    const next = skipWhitespaceAndComments(code, i)
    if (next !== i) {
      i = next
      continue
    }
    if (code[i] === ';') {
      i += 1
      continue
    }
    return i
  }
  return i
}

function firstWord(value: string): string {
  const match = value.match(/^[A-Za-z_$][\w$]*/)
  return match?.[0] || ''
}

function previousNonWhitespaceIndex(code: string, index: number): number {
  let i = index
  while (i >= 0 && /\s/.test(code[i])) i -= 1
  return i
}

function nextNonWhitespaceIndex(code: string, index: number): number {
  let i = index
  while (i < code.length && /\s/.test(code[i])) i += 1
  return i
}

function canEndStatement(char: string): boolean {
  return /[\w$)\]}'"`]/.test(char)
}

function startsWithContinuation(code: string, index: number): boolean {
  const ch = code[index]
  if (!ch) return true
  return '.?:,+-*/%&|^=<>'.includes(ch)
}

function isIdentifierChar(char: string | undefined): boolean {
  return !!char && /[\w$]/.test(char)
}

function isReturnKeywordAt(code: string, index: number): boolean {
  return code.startsWith('return', index)
    && !isIdentifierChar(code[index - 1])
    && !isIdentifierChar(code[index + 'return'.length])
}

function isKeywordAt(code: string, index: number, keyword: string): boolean {
  return code.startsWith(keyword, index)
    && !isIdentifierChar(code[index - 1])
    && !isIdentifierChar(code[index + keyword.length])
}

function findMatchingParen(code: string, openIndex: number): number {
  let depth = 0

  for (let i = openIndex; i < code.length; i += 1) {
    const ch = code[i]
    const next = code[i + 1]

    if (ch === '"' || ch === "'") {
      i = skipQuotedString(code, i, ch)
      continue
    }
    if (ch === '`') {
      i = skipTemplateLiteral(code, i)
      continue
    }
    if (ch === '/' && next === '/') {
      i += 2
      while (i < code.length && code[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < code.length - 1 && !(code[i] === '*' && code[i + 1] === '/')) i += 1
      i += 1
      continue
    }

    if (ch === '(') depth += 1
    else if (ch === ')') {
      depth -= 1
      if (depth === 0) return i
    }
  }

  return -1
}

function findMatchingBrace(code: string, openIndex: number): number {
  let depth = 0

  for (let i = openIndex; i < code.length; i += 1) {
    const ch = code[i]
    const next = code[i + 1]

    if (ch === '"' || ch === "'") {
      i = skipQuotedString(code, i, ch)
      continue
    }
    if (ch === '`') {
      i = skipTemplateLiteral(code, i)
      continue
    }
    if (ch === '/' && next === '/') {
      i += 2
      while (i < code.length && code[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < code.length - 1 && !(code[i] === '*' && code[i + 1] === '/')) i += 1
      i += 1
      continue
    }

    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return i
    }
  }

  return -1
}

function findDeclarationBodyOpen(code: string, startIndex: number): number {
  let parenDepth = 0

  for (let i = startIndex; i < code.length; i += 1) {
    const ch = code[i]
    const next = code[i + 1]

    if (ch === '"' || ch === "'") {
      i = skipQuotedString(code, i, ch)
      continue
    }
    if (ch === '`') {
      i = skipTemplateLiteral(code, i)
      continue
    }
    if (ch === '/' && next === '/') {
      i += 2
      while (i < code.length && code[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < code.length - 1 && !(code[i] === '*' && code[i + 1] === '/')) i += 1
      i += 1
      continue
    }

    if (ch === '(') parenDepth += 1
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1)
    else if (ch === '{' && parenDepth === 0) return i
  }

  return -1
}

function parseAllowedTopLevelDeclarationEnd(code: string, index: number): number {
  if (isKeywordAt(code, index, 'async')) {
    const afterAsync = skipWhitespaceAndComments(code, index + 'async'.length)
    if (isKeywordAt(code, afterAsync, 'function')) {
      const open = findDeclarationBodyOpen(code, afterAsync)
      if (open === -1) return -1
      const close = findMatchingBrace(code, open)
      return close === -1 ? -1 : close + 1
    }
  }

  if (isKeywordAt(code, index, 'function') || isKeywordAt(code, index, 'class')) {
    const open = findDeclarationBodyOpen(code, index)
    if (open === -1) return -1
    const close = findMatchingBrace(code, open)
    return close === -1 ? -1 : close + 1
  }

  return -1
}

interface BareAsyncIifeMatch {
  start: number
  expressionEnd: number
  statementEnd: number
}

function parseBareAsyncIifeAt(code: string, index: number): BareAsyncIifeMatch | null {
  if (code[index] !== '(') return null

  const functionExpressionEnd = findMatchingParen(code, index)
  if (functionExpressionEnd === -1) return null

  const inner = code.slice(index + 1, functionExpressionEnd).trimStart()
  if (!inner.startsWith('async') || isIdentifierChar(inner['async'.length])) return null
  const afterAsync = skipWhitespaceAndComments(inner, 'async'.length)
  if (inner[afterAsync] !== '(' && !isKeywordAt(inner, afterAsync, 'function')) return null

  const callStart = skipWhitespaceAndComments(code, functionExpressionEnd + 1)
  if (code[callStart] !== '(') return null

  const callEnd = findMatchingParen(code, callStart)
  if (callEnd === -1) return null

  let statementEnd = skipWhitespaceAndComments(code, callEnd + 1)
  if (code[statementEnd] === ';') statementEnd += 1
  return {
    start: index,
    expressionEnd: callEnd + 1,
    statementEnd,
  }
}

function uniqueCaptureVariableName(code: string): string {
  let name = '__weavzCapturedAsyncIife'
  while (code.includes(name)) name += '_'
  return name
}

function captureBareAsyncIifeTask(code: string): string {
  let cursor = 0
  let match: BareAsyncIifeMatch | null = null

  while (cursor < code.length) {
    cursor = skipIgnorableTopLevel(code, cursor)
    if (cursor >= code.length) break

    const iife = parseBareAsyncIifeAt(code, cursor)
    if (iife) {
      if (match) return code
      match = iife
      cursor = iife.statementEnd
      continue
    }

    const declarationEnd = parseAllowedTopLevelDeclarationEnd(code, cursor)
    if (declarationEnd !== -1) {
      cursor = declarationEnd
      continue
    }

    return code
  }

  if (!match) return code

  const captureVar = uniqueCaptureVariableName(code)
  const iifeExpression = code.slice(match.start, match.expressionEnd)
  return [
    code.slice(0, match.start),
    `const ${captureVar} = ${iifeExpression};\n`,
    code.slice(match.statementEnd),
    `\nreturn await ${captureVar};`,
  ].join('')
}

function normalizeReturnNewlineObjectLiterals(code: string): string {
  let output = ''
  let cursor = 0

  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i]
    const next = code[i + 1]

    if (ch === '"' || ch === "'") {
      i = skipQuotedString(code, i, ch)
      continue
    }
    if (ch === '`') {
      i = skipTemplateLiteral(code, i)
      continue
    }
    if (ch === '/' && next === '/') {
      i += 2
      while (i < code.length && code[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < code.length - 1 && !(code[i] === '*' && code[i + 1] === '/')) i += 1
      i += 1
      continue
    }

    if (!isReturnKeywordAt(code, i)) continue

    const returnEnd = i + 'return'.length
    let j = returnEnd
    let sawNewline = false
    while (j < code.length && /\s/.test(code[j])) {
      if (code[j] === '\n' || code[j] === '\r') sawNewline = true
      j += 1
    }
    if (!sawNewline || code[j] !== '{') continue

    const closeIndex = findMatchingBrace(code, j)
    if (closeIndex === -1) continue

    output += code.slice(cursor, returnEnd)
    output += ` (${code.slice(j, closeIndex + 1)})`
    cursor = closeIndex + 1
    i = closeIndex
  }

  return output + code.slice(cursor)
}

function stripTrailingTopLevelSemicolons(value: string): string {
  let end = value.length
  while (end > 0) {
    while (end > 0 && /\s/.test(value[end - 1])) end -= 1
    if (value[end - 1] !== ';') break
    end -= 1
  }
  return value.slice(0, end).trim()
}

function executableEnd(code: string): number {
  let end = code.length
  while (end > 0) {
    while (end > 0 && /\s/.test(code[end - 1])) end -= 1
    if (code[end - 1] !== ';') break
    end -= 1
  }
  return end
}

function looksLikeCapturableExpression(value: string): boolean {
  const expression = value.trim()
  if (!expression) return false
  if (expression.startsWith('{')) return false

  const word = firstWord(expression)
  if (word && STATEMENT_START_KEYWORDS.has(word)) return false
  if (word === 'async' && /^\s*async\s+function\b/.test(expression)) return false

  return true
}

function findFinalStatementStart(code: string): number {
  let lastStart = 0
  let parenDepth = 0
  let bracketDepth = 0
  let braceDepth = 0

  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i]
    const next = code[i + 1]

    if (ch === '"' || ch === "'") {
      i = skipQuotedString(code, i, ch)
      continue
    }
    if (ch === '`') {
      i = skipTemplateLiteral(code, i)
      continue
    }
    if (ch === '/' && next === '/') {
      i += 2
      while (i < code.length && code[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < code.length - 1 && !(code[i] === '*' && code[i + 1] === '/')) i += 1
      i += 1
      continue
    }

    if (ch === '(') parenDepth += 1
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1)
    else if (ch === '[') bracketDepth += 1
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1)
    else if (ch === '{') braceDepth += 1
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1)
    else if (ch === ';' && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
      lastStart = i + 1
    } else if ((ch === '\n' || ch === '\r') && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
      const previousIndex = previousNonWhitespaceIndex(code, i - 1)
      const nextIndex = nextNonWhitespaceIndex(code, i + 1)
      if (
        previousIndex >= 0
        && nextIndex < code.length
        && canEndStatement(code[previousIndex])
        && !startsWithContinuation(code, nextIndex)
      ) {
        lastStart = nextIndex
      }
    }
  }

  return lastStart
}

export function captureLastExpressionReturn(code: string): string {
  const normalizedCode = captureBareAsyncIifeTask(normalizeReturnNewlineObjectLiterals(code))
  const end = executableEnd(normalizedCode)
  const finalStart = findFinalStatementStart(normalizedCode.slice(0, end))
  const prefix = normalizedCode.slice(0, finalStart)
  const rawCandidate = normalizedCode.slice(finalStart, end)
  const suffix = normalizedCode.slice(end)
  const candidate = stripTrailingTopLevelSemicolons(rawCandidate)

  if (!looksLikeCapturableExpression(candidate)) return normalizedCode

  return `${prefix}return (${candidate});${suffix}`
}
