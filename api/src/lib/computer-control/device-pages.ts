import { connectThemeHead, connectThemeToggleScript, connectTopBar, connectTrustFooter } from '../connect/theme'

export interface ComputerWorkspaceChoice {
  workspaceId: string
  workspaceName: string
  workspaceSlug: string
  orgId: string
  orgName: string
  orgSlug: string | null
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function pageStyles(): string {
  return `<style>
.computer-card { max-width: 520px; }
.computer-card-wide { max-width: 660px; }
.computer-hero { display: grid; gap: 10px; padding: 22px 0 18px; }
.computer-icon { width: 44px; height: 44px; border-radius: 12px; display: grid; place-items: center; color: var(--primary); background: var(--primary-soft); }
.computer-icon svg { width: 24px; height: 24px; }
.computer-eyebrow { color: var(--muted-foreground); font-size: 12px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
.computer-title { color: var(--foreground); font-size: 28px; line-height: 1.08; letter-spacing: -.02em; }
.computer-desc { color: var(--muted-foreground); font-size: 14px; line-height: 1.55; max-width: 56ch; }
.computer-panel { display: grid; gap: 12px; padding: 14px; border: 1px solid var(--border); border-radius: 14px; background: var(--card-muted); }
.computer-detail-row { display: grid; grid-template-columns: 120px minmax(0, 1fr); gap: 12px; font-size: 13px; }
.computer-detail-row span:first-child { color: var(--muted-foreground); }
.computer-detail-row span:last-child { color: var(--foreground); font-weight: 650; min-width: 0; overflow-wrap: anywhere; }
.computer-device-code { width: max-content; max-width: 100%; padding: 9px 12px; border-radius: 10px; border: 1px solid var(--border); background: var(--muted); color: var(--foreground); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 15px; font-weight: 700; letter-spacing: .08em; }
.computer-form { display: flex; gap: 10px; }
.computer-input { flex: 1; min-width: 0; height: 42px; border: 1px solid var(--input); border-radius: 10px; background: var(--card); color: var(--foreground); padding: 0 12px; font: inherit; font-weight: 650; }
.computer-input:focus { outline: 2px solid var(--ring); outline-offset: 2px; }
.computer-actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; padding-top: 18px; }
.workspace-choice-list { display: grid; gap: 10px; }
.workspace-choice { display: grid; gap: 3px; padding: 12px; border: 1px solid var(--border); border-radius: 12px; color: var(--foreground); text-decoration: none; background: var(--card); }
.workspace-choice:hover { border-color: var(--primary); }
.workspace-choice span { color: var(--muted-foreground); font-size: 12px; }
.computer-error-detail { margin-top: 12px; padding: 12px; border-radius: 12px; background: var(--destructive-soft); color: var(--foreground); font-size: 13px; line-height: 1.45; }
@media (max-width: 560px) {
  .computer-form, .computer-actions { align-items: stretch; flex-direction: column; }
  .computer-actions .btn, .computer-actions .secondary-action, .computer-actions form { width: 100%; }
  .computer-detail-row { grid-template-columns: 1fr; gap: 3px; }
}
</style>`
}

function computerIcon(): string {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="5" width="16" height="11" rx="2"/><path d="M8 20h8"/><path d="M10 16v4"/><path d="M14 16v4"/></svg>`
}

export function localComputerDeviceEntryHtml(params: { actionUrl: string }): string {
  return `<!doctype html>
<html lang="en">
<head>
${connectThemeHead('Authorize Weavz Local Computer Control — Weavz')}
${pageStyles()}
</head>
<body>
  <main class="card computer-card">
    ${connectTopBar()}
    <section class="computer-hero">
      <div class="computer-icon">${computerIcon()}</div>
      <span class="computer-eyebrow">Local computer</span>
      <h1 class="computer-title">Enter your device code</h1>
      <p class="computer-desc">Use the code shown in the Mac app to sign in Weavz Local Computer Control.</p>
    </section>
    <section class="computer-panel">
      <form class="computer-form" method="get" action="${escapeHtml(params.actionUrl)}">
        <input class="computer-input" name="user_code" placeholder="WVZ-MAC-ABCD" autocomplete="one-time-code" spellcheck="false" />
        <button class="btn" type="submit">Continue</button>
      </form>
    </section>
    ${connectTrustFooter()}
  </main>
  ${connectThemeToggleScript()}
</body>
</html>`
}

export function localComputerWorkspaceSelectHtml(params: {
  choices: ComputerWorkspaceChoice[]
  continueUrl: string
  userLabel: string
}): string {
  const rows = params.choices.map((choice) => {
    const url = new URL(params.continueUrl)
    url.searchParams.set('workspace_id', choice.workspaceId)
    const orgLabel = choice.orgSlug ? `${choice.orgName} / ${choice.orgSlug}` : choice.orgName
    return `<a class="workspace-choice" href="${escapeHtml(url.toString())}">
      <strong>${escapeHtml(choice.workspaceName)}</strong>
      <span>${escapeHtml(orgLabel)}</span>
    </a>`
  }).join('')

  return `<!doctype html>
<html lang="en">
<head>
${connectThemeHead('Choose workspace — Weavz')}
${pageStyles()}
</head>
<body>
  <main class="card computer-card-wide">
    ${connectTopBar()}
    <section class="computer-hero">
      <div class="computer-icon">${computerIcon()}</div>
      <span class="computer-eyebrow">Local computer</span>
      <h1 class="computer-title">Choose a workspace</h1>
      <p class="computer-desc">This Mac will be available only to the workspace you select. Agents still need a local computer session before they can act.</p>
    </section>
    <section class="computer-panel">
      <div class="workspace-choice-list">${rows}</div>
    </section>
    <div class="computer-actions">
      <span class="secondary-action">Signed in as ${escapeHtml(params.userLabel)}</span>
      <a class="secondary-action" href="javascript:window.close()">Cancel</a>
    </div>
    ${connectTrustFooter()}
  </main>
  ${connectThemeToggleScript()}
</body>
</html>`
}

export function localComputerDeviceConsentHtml(params: {
  userCode: string
  workspaceName: string
  deviceName: string
  actionUrl: string
  returnUrl: string
  consentToken: string
  userLabel: string
}): string {
  return `<!doctype html>
<html lang="en">
<head>
${connectThemeHead('Authorize local computer — Weavz')}
${pageStyles()}
</head>
<body>
  <main class="card computer-card-wide">
    ${connectTopBar()}
    <section class="computer-hero">
      <div class="computer-icon">${computerIcon()}</div>
      <span class="computer-eyebrow">Local computer</span>
      <h1 class="computer-title">Authorize this Mac</h1>
      <p class="computer-desc">Approve only if this code matches the Mac app. You can turn control off from the app at any time.</p>
      <div class="computer-device-code">${escapeHtml(params.userCode)}</div>
    </section>
    <section class="computer-panel">
      <div class="computer-detail-row"><span>Device</span><span>${escapeHtml(params.deviceName)}</span></div>
      <div class="computer-detail-row"><span>Workspace</span><span>${escapeHtml(params.workspaceName)}</span></div>
      <div class="computer-detail-row"><span>Account</span><span>${escapeHtml(params.userLabel)}</span></div>
    </section>
    <div class="computer-actions">
      <form method="post" action="${escapeHtml(params.actionUrl)}">
        <input type="hidden" name="return_url" value="${escapeHtml(params.returnUrl)}" />
        <input type="hidden" name="consent_token" value="${escapeHtml(params.consentToken)}" />
        <button class="btn" type="submit" name="decision" value="approve">Authorize Mac</button>
      </form>
      <form method="post" action="${escapeHtml(params.actionUrl)}">
        <input type="hidden" name="return_url" value="${escapeHtml(params.returnUrl)}" />
        <input type="hidden" name="consent_token" value="${escapeHtml(params.consentToken)}" />
        <button class="secondary-action" type="submit" name="decision" value="deny">Deny request</button>
      </form>
    </div>
    ${connectTrustFooter()}
  </main>
  ${connectThemeToggleScript()}
</body>
</html>`
}

export function localComputerDeviceResultHtml(params: { title: string; message: string; userCode?: string }): string {
  return `<!doctype html>
<html lang="en">
<head>
${connectThemeHead(`${params.title} — Weavz`)}
${pageStyles()}
</head>
<body>
  <main class="card computer-card">
    ${connectTopBar()}
    <section class="computer-hero">
      <div class="computer-icon">${computerIcon()}</div>
      <h1 class="computer-title">${escapeHtml(params.title)}</h1>
      <p class="computer-desc">${escapeHtml(params.message)}</p>
      ${params.userCode ? `<div class="computer-device-code">${escapeHtml(params.userCode)}</div>` : ''}
    </section>
    <div class="computer-actions">
      <a class="btn" href="javascript:window.close()">Close window</a>
    </div>
    ${connectTrustFooter()}
  </main>
  ${connectThemeToggleScript()}
</body>
</html>`
}

export function localComputerDeviceErrorHtml(params: {
  title: string
  message: string
  detail?: string
}): string {
  return `<!doctype html>
<html lang="en">
<head>
${connectThemeHead(`${params.title} — Weavz`)}
${pageStyles()}
</head>
<body>
  <main class="card computer-card">
    ${connectTopBar()}
    <section class="computer-hero">
      <div class="computer-icon">${computerIcon()}</div>
      <h1 class="computer-title">${escapeHtml(params.title)}</h1>
      <p class="computer-desc">${escapeHtml(params.message)}</p>
    </section>
    ${params.detail ? `<div class="computer-error-detail">${escapeHtml(params.detail)}</div>` : ''}
    <div class="computer-actions">
      <a class="btn" href="javascript:window.close()">Close window</a>
    </div>
    ${connectTrustFooter()}
  </main>
  ${connectThemeToggleScript()}
</body>
</html>`
}
