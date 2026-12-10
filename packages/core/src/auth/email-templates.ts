function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

const BRAND = {
  logoUrl: 'https://weavz.io/icon-512.png',
  siteUrl: 'https://weavz.io',
  docsUrl: 'https://weavz.io/docs',
  background: '#0B0A08',
  panel: '#12100D',
  card: '#1C100A',
  elevated: '#24150D',
  ink: '#F8F1EA',
  muted: '#D7D0C8',
  subtle: '#A99889',
  border: '#3A281D',
  primary: '#D0804F',
  primaryDark: '#EAAC7A',
  primaryText: '#1C100A',
  primarySoft: '#2A1A12',
  cyan: '#55D6C2',
  blue: '#76A9FF',
}

const fontFamily = "'Plus Jakarta Sans', Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif"
const paragraphStyle = `margin:0 0 18px;font-size:15px;color:${BRAND.muted};line-height:1.65`
const finePrintStyle = `margin:22px 0 0;font-size:12px;color:${BRAND.subtle};line-height:1.55`

function layout(content: string, preheader: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="dark">
  <meta name="supported-color-schemes" content="dark">
  <title>Weavz</title>
  <style>@media(max-width:480px){.email-shell{padding:24px 12px!important}.email-content{padding:28px 22px!important}}p,td{overflow-wrap:anywhere}</style>
</head>
<body style="margin:0;padding:0;background:${BRAND.background};font-family:${fontFamily};-webkit-font-smoothing:antialiased">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;line-height:1px">
  ${escapeHtml(preheader)}
</div>
<table width="100%" cellpadding="0" cellspacing="0" role="presentation" class="email-shell" style="background:${BRAND.background};padding:40px 16px">
<tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="max-width:560px">
  <tr><td style="padding:0 0 20px">
    <table cellpadding="0" cellspacing="0" role="presentation">
      <tr>
        <td style="width:46px;height:46px;border-radius:10px;background:${BRAND.panel};border:1px solid ${BRAND.border}" align="center" valign="middle">
          <img src="${BRAND.logoUrl}" width="34" height="34" alt="" style="display:block;border:0;outline:none;text-decoration:none">
        </td>
        <td style="padding-left:12px">
          <div style="font-size:21px;font-weight:800;color:${BRAND.ink};letter-spacing:0">Weavz</div>
          <div style="font-size:12px;color:${BRAND.subtle};line-height:1.4">Governed app access for AI agents</div>
        </td>
      </tr>
    </table>
  </td></tr>
  <tr><td class="email-content" style="background:${BRAND.card};border:1px solid ${BRAND.border};border-radius:8px;padding:34px 34px 32px">
    ${content}
  </td></tr>
  <tr><td style="padding:24px 8px 0;text-align:left">
    <p style="margin:0 0 8px;font-size:13px;color:${BRAND.ink};font-weight:650">Weavz</p>
    <p style="margin:0 0 12px;font-size:12px;color:${BRAND.subtle};line-height:1.55">
      Governed app access for SaaS teams and AI agents. Connect apps, manage credentials, run triggers, and expose approved MCP tools from one platform.
    </p>
    <p style="margin:0;font-size:12px;color:${BRAND.subtle};line-height:1.55">
      <a href="${BRAND.siteUrl}" style="color:${BRAND.primaryDark};text-decoration:none">weavz.io</a>
      <span style="color:${BRAND.border};padding:0 8px">|</span>
      <a href="${BRAND.docsUrl}/getting-started/quick-start" style="color:${BRAND.primaryDark};text-decoration:none">Getting started</a>
      <span style="color:${BRAND.border};padding:0 8px">|</span>
      <a href="mailto:hello@weavz.io" style="color:${BRAND.primaryDark};text-decoration:none">Talk to our team</a>
      <span style="color:${BRAND.border};padding:0 8px">|</span>
      <a href="${BRAND.siteUrl}/book-demo" style="color:${BRAND.primaryDark};text-decoration:none">Book a demo</a><br>
      A product of Fnctn Inc.
    </p>
  </td></tr>
</table>
</td></tr>
</table>
</body>
</html>`
}

function eyebrow(text: string): string {
  return `<p style="margin:0 0 12px;font-size:12px;font-weight:800;letter-spacing:0;text-transform:uppercase;color:${BRAND.primaryDark}">${escapeHtml(text)}</p>`
}

function heading(text: string): string {
  return `<h1 style="margin:0 0 12px;font-size:24px;line-height:1.22;font-weight:760;color:${BRAND.ink};letter-spacing:0">${escapeHtml(text)}</h1>`
}

function paragraph(html: string): string {
  return `<p style="${paragraphStyle}">${html}</p>`
}

function note(html: string): string {
  return `<p style="${finePrintStyle}">${html}</p>`
}

function primaryButton(url: string, label: string): string {
  const safeUrl = escapeHtml(url)
  return `<table cellpadding="0" cellspacing="0" role="presentation" style="margin:26px 0 0">
  <tr><td style="border-radius:8px;background:${BRAND.primary}">
    <a href="${safeUrl}" style="display:inline-block;padding:13px 24px;color:${BRAND.primaryText};text-decoration:none;border-radius:8px;font-size:14px;font-weight:800;line-height:1.2">
      ${escapeHtml(label)}
    </a>
  </td></tr>
</table>`
}

function fallbackLink(url: string): string {
  const safeUrl = escapeHtml(url)
  return note(`If the button does not work, copy this link:<br><a href="${safeUrl}" style="color:${BRAND.primaryDark};word-break:break-all;text-decoration:underline">${safeUrl}</a>`)
}

function detailTable(rows: Array<[string, string]>): string {
  return `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:4px 0 24px;border:1px solid ${BRAND.border};border-radius:8px;background:${BRAND.primarySoft};font-size:13px;line-height:1.55">
    ${rows.map(([label, value], index) => `<tr>
      <td style="padding:${index === 0 ? '14px' : '10px'} 14px 10px;color:${BRAND.subtle};width:34%;border-bottom:${index === rows.length - 1 ? '0' : `1px solid ${BRAND.border}`}">${escapeHtml(label)}</td>
      <td style="padding:${index === 0 ? '14px' : '10px'} 14px 10px;color:${BRAND.ink};font-weight:600;border-bottom:${index === rows.length - 1 ? '0' : `1px solid ${BRAND.border}`}">${escapeHtml(value)}</td>
    </tr>`).join('')}
  </table>`
}

function planLabel(planName?: string | null): string {
  if (!planName) return 'Current plan'
  return planName.charAt(0).toUpperCase() + planName.slice(1)
}

function orgLabel(orgName?: string | null): string {
  return orgName ? `${orgName} on Weavz` : 'your Weavz workspace'
}

function billingIntervalLabel(interval?: string | null): string {
  if (!interval) return 'Monthly'
  if (interval === 'month') return 'Monthly'
  if (interval === 'year') return 'Annual'
  return interval.charAt(0).toUpperCase() + interval.slice(1)
}

function formatDate(value?: Date | string | number | null): string {
  if (!value) return 'Not available'
  const date = typeof value === 'number' ? new Date(value * (value < 10_000_000_000 ? 1000 : 1)) : new Date(value)
  if (Number.isNaN(date.getTime())) return 'Not available'
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date)
}

function formatMonthlyPrice(amount: number): string {
  return `$${amount.toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  })}/mo`
}

export function verificationEmail(url: string): { subject: string; html: string } {
  return {
    subject: 'Verify your email — Weavz',
    html: layout(`
      ${eyebrow('Account verification')}
      ${heading('Verify your email')}
      ${paragraph('Click the button below to verify your email address and finish creating your Weavz account.')}
      ${primaryButton(url, 'Verify Email')}
      ${fallbackLink(url)}
    `, 'Verify your email address to finish creating your Weavz account.'),
  }
}

export function invitationEmail(params: {
  inviterName: string
  orgName: string
  role: string
  acceptUrl: string
}): { subject: string; html: string } {
  return {
    subject: `${params.inviterName} invited you to ${params.orgName} on Weavz`,
    html: layout(`
      ${eyebrow('Workspace invitation')}
      ${heading("You've been invited")}
      ${paragraph(`
        ${escapeHtml(params.inviterName)} invited you to join
        <strong style="color:${BRAND.ink}">${escapeHtml(params.orgName)}</strong> as a
        <strong style="color:${BRAND.ink}">${escapeHtml(params.role)}</strong> on Weavz.
      `)}
      ${paragraph('Use Weavz to connect APIs, manage OAuth, test actions and triggers, and serve MCP tools to agents from your team workspace.')}
      ${primaryButton(params.acceptUrl, 'Accept Invitation')}
      ${note("This invitation expires in 7 days. If you did not expect this, you can safely ignore it.")}
    `, `${params.inviterName} invited you to join ${params.orgName} on Weavz.`),
  }
}

export function endUserInviteEmail(params: {
  connectUrl: string
  integrationName?: string
  workspaceName?: string
  expiresInDays?: number
}): { subject: string; html: string } {
  const integrationLabel = params.integrationName
    ? escapeHtml(params.integrationName)
    : 'your integrations'
  const subject = params.integrationName
    ? `Connect your ${params.integrationName} account`
    : 'Connect your integrations'
  const workspaceLine = params.workspaceName
    ? paragraph(`
        You've been invited to connect ${integrationLabel} for
        <strong style="color:${BRAND.ink}">${escapeHtml(params.workspaceName)}</strong> on Weavz.
      `)
    : paragraph(`You've been invited to connect ${integrationLabel} on Weavz.`)
  const expiryDays = params.expiresInDays || 7

  return {
    subject,
    html: layout(`
      ${eyebrow('Connection request')}
      ${heading(subject)}
      ${workspaceLine}
      ${paragraph('The secure connect flow opens in your browser and only shares the authorization needed by the requesting workspace.')}
      ${primaryButton(params.connectUrl, 'Connect Now')}
      ${note(`This link expires in ${expiryDays} day${expiryDays !== 1 ? 's' : ''}. If you did not expect this, you can safely ignore it.`)}
    `, `Connect ${params.integrationName || 'your integrations'} on Weavz.`),
  }
}

export function billingPlanPurchasedEmail(params: {
  orgName?: string | null
  planName: string
  billingInterval?: string | null
  periodEnd?: Date | string | number | null
  dashboardUrl: string
}): { subject: string; html: string } {
  const plan = planLabel(params.planName)
  return {
    subject: `Your Weavz ${plan} plan is active`,
    html: layout(`
      ${eyebrow('Billing')}
      ${heading(`${plan} is active`)}
      ${paragraph(`
        ${escapeHtml(orgLabel(params.orgName))} is now on the
        <strong style="color:${BRAND.ink}">${escapeHtml(plan)}</strong> plan.
        Your included limits and plan controls are available from billing settings.
      `)}
      ${detailTable([
        ['Workspace', params.orgName || 'Weavz'],
        ['Plan', plan],
        ['Billing cycle', billingIntervalLabel(params.billingInterval)],
        ['Renews on', formatDate(params.periodEnd)],
      ])}
      ${primaryButton(params.dashboardUrl, 'Open Billing')}
      ${note('We will email workspace owners and admins before finite limits are close to being used up.')}
    `, `${plan} is active for ${params.orgName || 'your Weavz workspace'}.`),
  }
}

export function billingPlanChangedEmail(params: {
  orgName?: string | null
  previousPlanName?: string | null
  planName: string
  billingInterval?: string | null
  periodEnd?: Date | string | number | null
  dashboardUrl: string
  changeType?: 'upgrade' | 'downgrade' | 'changed'
}): { subject: string; html: string } {
  const plan = planLabel(params.planName)
  const previousPlan = params.previousPlanName ? planLabel(params.previousPlanName) : 'Previous plan'
  const headingText = params.changeType === 'downgrade'
    ? `Your plan changed to ${plan}`
    : params.changeType === 'upgrade'
      ? `Your upgrade to ${plan} is active`
      : `Your plan changed to ${plan}`

  return {
    subject: `Your Weavz plan changed to ${plan}`,
    html: layout(`
      ${eyebrow('Billing')}
      ${heading(headingText)}
      ${paragraph(`
        ${escapeHtml(orgLabel(params.orgName))} is now on the
        <strong style="color:${BRAND.ink}">${escapeHtml(plan)}</strong> plan.
        Review the plan limits so production workflows keep the right capacity.
      `)}
      ${detailTable([
        ['Workspace', params.orgName || 'Weavz'],
        ['Previous plan', previousPlan],
        ['Current plan', plan],
        ['Billing cycle', billingIntervalLabel(params.billingInterval)],
        ['Current period ends', formatDate(params.periodEnd)],
      ])}
      ${primaryButton(params.dashboardUrl, 'Review Plan')}
    `, `${params.orgName || 'Your workspace'} is now on the ${plan} plan.`),
  }
}

export function billingSubscriptionDowngradeEmail(params: {
  orgName?: string | null
  currentPlanName?: string | null
  targetPlanName?: string | null
  effectiveAt?: Date | string | number | null
  dashboardUrl: string
}): { subject: string; html: string } {
  const currentPlan = params.currentPlanName ? planLabel(params.currentPlanName) : 'Current plan'
  const targetPlan = planLabel(params.targetPlanName || 'free')
  return {
    subject: `Your Weavz subscription is scheduled to move to ${targetPlan}`,
    html: layout(`
      ${eyebrow('Billing')}
      ${heading(`Scheduled move to ${targetPlan}`)}
      ${paragraph(`
        ${escapeHtml(orgLabel(params.orgName))} will move from
        <strong style="color:${BRAND.ink}">${escapeHtml(currentPlan)}</strong> to
        <strong style="color:${BRAND.ink}">${escapeHtml(targetPlan)}</strong>
        at the end of the current billing period.
      `)}
      ${detailTable([
        ['Workspace', params.orgName || 'Weavz'],
        ['Current plan', currentPlan],
        ['Next plan', targetPlan],
        ['Effective date', formatDate(params.effectiveAt)],
      ])}
      ${primaryButton(params.dashboardUrl, 'Manage Billing')}
      ${note('If this was not expected, review billing settings or contact support before the effective date.')}
    `, `${params.orgName || 'Your workspace'} is scheduled to move to ${targetPlan}.`),
  }
}

export function billingTrialStartedEmail(params: {
  orgName?: string | null
  planName: string
  expiresAt?: Date | string | number | null
  dashboardUrl: string
}): { subject: string; html: string } {
  const plan = planLabel(params.planName)
  return {
    subject: `Your 7-day Weavz ${plan} trial is active`,
    html: layout(`
      ${eyebrow('Trial active')}
      ${heading(`${plan} is active for 7 days`)}
      ${paragraph(`
        ${escapeHtml(orgLabel(params.orgName))} now has
        <strong style="color:${BRAND.ink}">${escapeHtml(plan)}</strong> access.
        No credit card was needed. Use the trial to connect apps, create workspaces, issue MCP endpoints, and run governed actions with the right controls around them.
      `)}
      ${detailTable([
        ['Workspace', params.orgName || 'Weavz'],
        ['Trial plan', plan],
        ['Trial ends', formatDate(params.expiresAt)],
      ])}
      ${primaryButton(params.dashboardUrl, 'Open Billing')}
      ${note('We will email workspace owners and admins before the trial ends. You can add billing at any time to keep this plan active.')}
    `, `${plan} access is active for ${params.orgName || 'your Weavz workspace'} for 7 days.`),
  }
}

export function billingTrialEndingEmail(params: {
  orgName?: string | null
  planName: string
  expiresAt?: Date | string | number | null
  checkoutUrl: string
}): { subject: string; html: string } {
  const plan = planLabel(params.planName)
  return {
    subject: `Your Weavz ${plan} trial ends soon`,
    html: layout(`
      ${eyebrow('Trial ending soon')}
      ${heading(`${plan} trial ends soon`)}
      ${paragraph(`
        ${escapeHtml(orgLabel(params.orgName))} will move back to Free when the
        <strong style="color:${BRAND.ink}">${escapeHtml(plan)}</strong> trial ends.
        Add billing before then to keep the same limits, workspaces, MCP servers, and governed app access available.
      `)}
      ${detailTable([
        ['Workspace', params.orgName || 'Weavz'],
        ['Trial plan', plan],
        ['Trial ends', formatDate(params.expiresAt)],
      ])}
      ${primaryButton(params.checkoutUrl, `Continue on ${plan}`)}
      ${note('No surprise charges are added during the trial. Billing starts only after you choose a paid plan.')}
    `, `${params.orgName || 'Your workspace'} will move back to Free when the ${plan} trial ends.`),
  }
}

export function billingTrialExpiredEmail(params: {
  orgName?: string | null
  planName: string
  expiredAt?: Date | string | number | null
  checkoutUrl: string
}): { subject: string; html: string } {
  const plan = planLabel(params.planName)
  return {
    subject: `Your Weavz ${plan} trial ended`,
    html: layout(`
      ${eyebrow('Trial ended')}
      ${heading(`${plan} trial ended`)}
      ${paragraph(`
        ${escapeHtml(orgLabel(params.orgName))} is now on the Free plan.
        Your workspace stays in Weavz, but Free limits apply until you choose a paid plan.
      `)}
      ${detailTable([
        ['Workspace', params.orgName || 'Weavz'],
        ['Previous trial', plan],
        ['Ended on', formatDate(params.expiredAt)],
        ['Current plan', 'Free'],
      ])}
      ${primaryButton(params.checkoutUrl, 'Choose a plan')}
      ${note('If any resources are above Free capacity, Weavz keeps the account safe by applying Free-plan limits. Upgrade to restore paid-plan capacity.')}
    `, `${params.orgName || 'Your workspace'} is now on the Free plan after the ${plan} trial.`),
  }
}

export function billingAddonPurchasedEmail(params: {
  orgName?: string | null
  addonName: string
  quantity: number
  monthlyCost: number
  includedAmount: string
  dashboardUrl: string
}): { subject: string; html: string } {
  return {
    subject: `Your Weavz add-on is active: ${params.addonName}`,
    html: layout(`
      ${eyebrow('Billing')}
      ${heading('Add-on is active')}
      ${paragraph(`
        ${escapeHtml(orgLabel(params.orgName))} now has additional prepaid capacity from
        <strong style="color:${BRAND.ink}">${escapeHtml(params.addonName)}</strong>.
        The add-on renews with your subscription until it is canceled.
      `)}
      ${detailTable([
        ['Workspace', params.orgName || 'Weavz'],
        ['Add-on', params.addonName],
        ['Quantity', String(params.quantity)],
        ['Capacity added', params.includedAmount],
        ['Monthly cost', formatMonthlyPrice(params.monthlyCost)],
      ])}
      ${primaryButton(params.dashboardUrl, 'View Add-ons')}
    `, `${params.addonName} is active for ${params.orgName || 'your Weavz workspace'}.`),
  }
}

export function billingLimitWarningEmail(params: {
  orgName?: string | null
  metricLabel: string
  current: string
  limit: string
  percentUsed: number
  planName: string
  dashboardUrl: string
}): { subject: string; html: string } {
  const plan = planLabel(params.planName)
  const percent = Math.max(0, Math.round(params.percentUsed))
  return {
    subject: `Weavz limit notice: ${params.metricLabel} is at ${percent}%`,
    html: layout(`
      ${eyebrow('Limit notice')}
      ${heading(`${params.metricLabel} is at ${percent}%`)}
      ${paragraph(`
        ${escapeHtml(orgLabel(params.orgName))} has used
        <strong style="color:${BRAND.ink}">${escapeHtml(params.current)}</strong> of
        <strong style="color:${BRAND.ink}">${escapeHtml(params.limit)}</strong>
        included ${escapeHtml(params.metricLabel.toLowerCase())} on the ${escapeHtml(plan)} plan.
      `)}
      ${detailTable([
        ['Workspace', params.orgName || 'Weavz'],
        ['Metric', params.metricLabel],
        ['Used', params.current],
        ['Limit', params.limit],
        ['Plan', plan],
      ])}
      ${primaryButton(params.dashboardUrl, 'Review Usage')}
      ${note('Finite limits are prepaid capacity caps. Add capacity or upgrade before critical workflows run out of room.')}
    `, `${params.metricLabel} is at ${percent}% for ${params.orgName || 'your Weavz workspace'}.`),
  }
}

export function passwordResetEmail(url: string): { subject: string; html: string } {
  return {
    subject: 'Reset your password — Weavz',
    html: layout(`
      ${eyebrow('Account security')}
      ${heading('Reset your password')}
      ${paragraph('We received a request to reset your password. Click the button below to choose a new one.')}
      ${primaryButton(url, 'Reset Password')}
      ${fallbackLink(url)}
      ${note('If you did not request this, you can safely ignore this email.')}
    `, 'Reset your Weavz password.'),
  }
}

/** Shared visual language for account, billing and product lifecycle mail. */
export const weavzEmailDesign = { layout, eyebrow, heading, paragraph, note, primaryButton, fallbackLink, BRAND, escapeHtml }

export function contactRequestEmail(input: { name: string; email: string; subject: string; message: string }): { subject: string; html: string } {
  return {
    subject: `[${input.subject.replace(/[\r\n]/g, ' ')}] from ${input.name.replace(/[\r\n]/g, ' ')}`,
    html: layout(eyebrow('Website inquiry') + heading(input.subject)
      + detailTable([['From', input.name], ['Email', input.email]])
      + paragraph(escapeHtml(input.message).replace(/\n/g, '<br>')), 'A new inquiry from the Weavz website'),
  }
}
