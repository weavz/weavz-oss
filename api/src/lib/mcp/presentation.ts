import { WEAVZ_MCP_PRESENTATION_RESOURCE_URI } from './app-ui'

export type McpPresentationLinkKind =
  | 'approval'
  | 'dashboard_approval'
  | 'download'
  | 'connect'
  | 'dashboard'
  | 'external'

export type McpPresentationLink = {
  kind: McpPresentationLinkKind
  label: string
  url: string
  title?: string
  description?: string
  primary?: boolean
  path?: string
  expiresAt?: string
  expiresInSeconds?: number
}

type ApprovalPayload = {
  id: string
  policyId?: string
  policyName?: string
  approvalAccessMode?: string
  approvalUrl?: string | null
  hostedApprovalUrl?: string | null
  dashboardUrl?: string | null
  expiresAt: string
  retry?: { idempotencyKey?: string | null }
}

type ApprovalRequiredPayload = {
  status: 'approval_required'
  approval_url?: string | null
  continue_with?: Record<string, unknown>
  approval: ApprovalPayload
  approvals?: ApprovalPayload[]
  approvalGroup?: Record<string, unknown>
  message?: string
  continuation?: {
    tool: string
    arguments: Record<string, unknown>
  }
}

export type McpPresentation = Record<string, unknown> & {
  view: 'approval_required' | 'links'
  title: string
  description?: string
  links: McpPresentationLink[]
  fallbackUrl?: string
  fallbackText?: string
  data?: unknown
}

export function connectorPresentationMeta() {
  return {
    ui: { resourceUri: WEAVZ_MCP_PRESENTATION_RESOURCE_URI, visibility: ['model', 'app'] },
    'ui/resourceUri': WEAVZ_MCP_PRESENTATION_RESOURCE_URI,
    'openai/outputTemplate': WEAVZ_MCP_PRESENTATION_RESOURCE_URI,
    'openai/widgetAccessible': true,
    'openai/widgetDescription': 'Shows Weavz approval and generated-link actions for this tool result.',
    'openai/visibility': 'public',
  }
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return false
  try {
    new URL(value)
    return true
  } catch {
    return false
  }
}

function markdownUrl(url: string): string {
  return url.replace(/\s/g, '%20').replace(/\)/g, '%29')
}

function approvalLinks(approvals: ApprovalPayload[]): McpPresentationLink[] {
  const links: McpPresentationLink[] = []
  for (const approval of approvals) {
    if (isHttpUrl(approval.hostedApprovalUrl)) {
      links.push({
        kind: 'approval',
        label: 'Review approval',
        title: approval.policyName || 'Approval required',
        description: `Approval ${approval.id}`,
        url: approval.hostedApprovalUrl,
        expiresAt: approval.expiresAt,
        primary: links.length === 0,
      })
      continue
    }

    if (isHttpUrl(approval.dashboardUrl)) {
      links.push({
        kind: 'dashboard_approval',
        label: 'Open Weavz dashboard',
        title: approval.policyName || 'Dashboard approval required',
        description: `Approval ${approval.id}`,
        url: approval.dashboardUrl,
        expiresAt: approval.expiresAt,
        primary: links.length === 0,
      })
    }
  }
  return links
}

export function buildApprovalRequiredPresentation(payload: ApprovalRequiredPayload): McpPresentation {
  const approvals = payload.approvals?.length ? payload.approvals : [payload.approval]
  const links = approvalLinks(approvals)
  const hasHostedApproval = links.some(link => link.kind === 'approval')
  const primary = links.find(link => link.primary) || links[0]
  return {
    ...payload,
    view: 'approval_required',
    title: approvals.length > 1 ? `${approvals.length} approvals required` : 'Approval required',
    description: hasHostedApproval
      ? 'Review this request in Weavz, then continue the tool call.'
      : 'This request is waiting for a dashboard approval in Weavz.',
    links,
    ...(primary ? {
      fallbackUrl: primary.url,
      fallbackText: `If no Weavz card is visible, show this approval URL to the user: ${primary.url}`,
    } : {}),
  }
}

export function formatApprovalRequiredText(presentation: McpPresentation): string {
  const approvals = Array.isArray(presentation.approvals)
    ? presentation.approvals as ApprovalPayload[]
    : presentation.approval
      ? [presentation.approval as ApprovalPayload]
      : []
  const links = presentation.links || []
  const primary = links.find(link => link.primary) || links[0]
  const continuation = presentation.continuation as ApprovalRequiredPayload['continuation'] | undefined
  const continuationArgs = continuation?.arguments
  const isCodeModeContinuation = continuation?.tool === 'weavz_execute'
  const waitForApprovalSeconds = typeof continuationArgs?.waitForApprovalSeconds === 'number'
    ? continuationArgs.waitForApprovalSeconds
    : 0
  const lines = [
    `## ${presentation.title}`,
    presentation.description || 'This tool call needs approval before Weavz can finish it.',
  ]

  if (isCodeModeContinuation) {
    lines.push('This is a Human Gate, not a JavaScript runtime or syntax error. Weavz has not run the Code Mode sandbox yet; top-level `return` and top-level `await` are supported.')
  }

  if (primary) {
    lines.push('', `**${primary.label}:** [${primary.title || primary.label}](${markdownUrl(primary.url)})`)
    lines.push(`Direct approval URL: ${primary.url}`)
    lines.push('If no Weavz approval card is visible, show the direct approval URL above to the user.')
  } else {
    lines.push('', 'An approval is pending, but this policy does not expose an end-user approval link.')
  }

  for (const approval of approvals) {
    lines.push(`- Approval ID: \`${approval.id}\`${approval.expiresAt ? `, expires: \`${approval.expiresAt}\`` : ''}`)
  }

  if (continuation?.tool && continuation.arguments) {
    const call = `${continuation.tool}(${JSON.stringify(continuation.arguments)})`
    if (waitForApprovalSeconds > 0) {
      lines.push(
        '',
        `**Agent next action:** Do not end your turn and do not wait for the user to say done. Immediately call \`${call}\` now so Weavz polls for up to ${waitForApprovalSeconds} seconds while the user approves.`,
        'If that continuation returns `approval_pending`, call the returned continuation again up to 3 times before yielding. Polling clears the gate in the same turn and avoids an unnecessary user round-trip.',
      )
    } else {
      lines.push('', `After approval, continue with \`${call}\`.`)
    }
  } else {
    lines.push('', 'After approval, retry the same tool call with the same input.')
  }

  return lines.join('\n')
}

function linkLabel(kind: McpPresentationLinkKind): string {
  switch (kind) {
    case 'approval': return 'Review approval'
    case 'dashboard_approval': return 'Open Weavz dashboard'
    case 'download': return 'Download file'
    case 'connect': return 'Connect integration'
    case 'dashboard': return 'Open dashboard'
    default: return 'Open link'
  }
}

function linkKindFromKey(key: string, value: Record<string, unknown>): McpPresentationLinkKind | null {
  const lower = key.toLowerCase()
  if (lower.includes('approval')) return 'approval'
  if (lower.includes('download') || typeof value.path === 'string' || typeof value.expiresInSeconds === 'number') return 'download'
  if (lower.includes('connect')) return 'connect'
  if (lower.includes('dashboard')) return 'dashboard'
  if (lower === 'link' && (typeof value.title === 'string' || typeof value.label === 'string')) return 'external'
  return null
}

function collectLinks(value: unknown, links: McpPresentationLink[], seen: Set<string>) {
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) {
    value.forEach(item => collectLinks(item, links, seen))
    return
  }

  const record = value as Record<string, unknown>
  for (const [childKey, childValue] of Object.entries(record)) {
    if (isHttpUrl(childValue) && /(url|link)$/i.test(childKey)) {
      if (seen.has(childValue)) continue
      const kind = linkKindFromKey(childKey, record)
      if (!kind) continue
      seen.add(childValue)
      links.push({
        kind,
        label: linkLabel(kind),
        url: childValue,
        title: typeof record.path === 'string'
          ? record.path
          : typeof record.title === 'string'
            ? record.title
            : typeof record.label === 'string'
              ? record.label
              : undefined,
        path: typeof record.path === 'string' ? record.path : undefined,
        expiresInSeconds: typeof record.expiresInSeconds === 'number' ? record.expiresInSeconds : undefined,
        expiresAt: typeof record.expiresAt === 'string' ? record.expiresAt : undefined,
        primary: links.length === 0,
      })
    } else if (childValue && typeof childValue === 'object') {
      collectLinks(childValue, links, seen)
    }
  }
}

export function buildLinkPresentationFromOutput(output: unknown): McpPresentation | null {
  const links: McpPresentationLink[] = []
  collectLinks(output, links, new Set())
  if (links.length === 0) return null
  const downloadCount = links.filter(link => link.kind === 'download').length
  const allDownloads = downloadCount === links.length
  const primary = links.find(link => link.primary) || links[0]
  return {
    view: 'links',
    title: allDownloads
      ? (links.length > 1 ? 'Downloads ready' : 'Download ready')
      : (links.length > 1 ? 'Generated links' : 'Generated link'),
    description: allDownloads
      ? 'Open the short-lived download link from Weavz.'
      : 'Open the generated Weavz link below.',
    links,
    fallbackUrl: primary.url,
    fallbackText: `If no Weavz card is visible, show this link to the user: ${primary.url}`,
    data: output,
  }
}

export function formatLinksText(presentation: McpPresentation): string {
  const lines = [
    `## ${presentation.title}`,
    presentation.description || 'Open the link below.',
    '',
  ]
  for (const link of presentation.links) {
    const detail = link.expiresAt
      ? ` Expires: \`${link.expiresAt}\`.`
      : link.expiresInSeconds
        ? ` Expires in ${link.expiresInSeconds} seconds.`
        : ''
    lines.push(`- **${link.label}:** [${link.title || link.path || link.label}](${markdownUrl(link.url)}).${detail}`)
    lines.push(`  Direct URL: ${link.url}`)
  }
  return lines.join('\n')
}
