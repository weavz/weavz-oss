import { weavzEmailDesign } from './email-templates'
const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const links = {
  help: 'https://weavz.io/docs/getting-started/quick-start',
  demo: 'https://weavz.io/book-demo',
  team: 'mailto:hello@weavz.io',
}

export type ProductEmailKind = 'welcome' | 'workspace_ready' | 'return_reminder'
export interface ProductEmailContent {
  kind: ProductEmailKind
  name: string
  workspaceName?: string
  dashboardUrl: string
  unsubscribeUrl?: string
  postalAddress?: string
}

/** Mail-safe tables, inline colors, useful text and no remote-font dependency. */
export function productEmail(input: ProductEmailContent): { subject: string; html: string; text: string } {
  if (input.kind === 'return_reminder' && (!input.postalAddress?.trim() || !input.unsubscribeUrl)) throw new Error('Reminder footer is required')
  const candidateName = input.name.trim().split(/\s+/)[0] || ''
  const firstName = candidateName.length > 40 ? 'there' : candidateName || 'there'
  const workspace = (input.workspaceName || 'Your MCP Workspace').slice(0, 200)
  const copy = input.kind === 'welcome' ? {
    subject: 'Welcome to Weavz', eyebrow: 'YOUR ACCOUNT IS READY', title: 'Give your AI a way to act.',
    body: `Hi ${firstName}, your Weavz account is ready. Connect the apps you use, then let your AI work with them from one MCP Workspace.`,
    cta: 'Open Weavz', detailTitle: 'Start with the way you work',
    details: [['01', 'Use your AI', 'Connect Claude, ChatGPT, Codex or another MCP client. Choose your client in the dashboard for setup instructions.'], ['02', 'Build for your users', 'Use the same MCP Workspace from your agent or application. Keep each user’s connections separate.']],
    reason: 'You received this account confirmation because you signed up for Weavz.',
  } : input.kind === 'workspace_ready' ? {
    subject: 'Your MCP Workspace is ready', eyebrow: 'MCP WORKSPACE READY', title: 'One workspace. Your apps. Your AI.',
    body: `Hi ${firstName}, ${workspace} is ready. Its MCP server is already included. Open the dashboard to connect an app and choose your AI client.`,
    cta: 'Open MCP Workspace', detailTitle: workspace,
    details: [['01', 'Connect an app', 'Use your own credentials, or let an admin set up a connection the team can share.'], ['02', 'Choose your AI client', 'Follow the instructions in your dashboard. You don’t need to create a separate MCP server.']],
    reason: 'You received this notification because you created an MCP Workspace.',
  } : {
    subject: 'Need a hand with your AI setup?', eyebrow: 'PICK UP WHERE YOU LEFT OFF', title: 'Your next step can be a small one.',
    body: `Hi ${firstName}, if you’re still getting your AI set up, we can help you connect an app or choose your MCP client. Your dashboard has the steps in one place.`,
    cta: 'Return to Weavz', detailTitle: 'A little help, when you need it',
    details: [['01', 'Start with one app', 'Choose an app you already use and connect your account.'], ['02', 'Talk it through', 'Reply to this email with what you want your AI to do. Our team can help you find the next step.']],
    reason: 'You opted in to occasional setup tips and return reminders from Weavz.',
  }
  const { layout, eyebrow, heading, paragraph, note, primaryButton, BRAND } = weavzEmailDesign
  const stepRows = copy.details.map(([number, title, body]) => `<tr><td width="30" valign="top" style="width:30px;padding:15px 0;color:${BRAND.primaryDark};font-size:12px;font-weight:700">${number}</td><td style="padding:13px 0;border-bottom:1px solid ${BRAND.border}"><p style="margin:0 0 5px;font-size:15px;font-weight:700;color:${BRAND.ink}">${escape(title)}</p><p style="margin:0;font-size:14px;line-height:1.6;color:${BRAND.muted}">${escape(body)}</p></td></tr>`).join('')
  const html = layout(
    eyebrow(copy.eyebrow) + heading(copy.title) + paragraph(escape(copy.body)) + primaryButton(input.dashboardUrl, copy.cta)
    + `<p style="margin:30px 0 0;padding:16px 0 0;border-top:1px solid ${BRAND.border};font-size:12px;font-weight:700;color:${BRAND.primaryDark};overflow-wrap:anywhere">${escape(copy.detailTitle)}</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed">${stepRows}</table>`
    + paragraph(`<br>Want a hand? <a href="${links.team}" style="color:${BRAND.primaryDark};text-decoration:underline">Talk to our team</a>, or <a href="${links.demo}" style="color:${BRAND.primaryDark};text-decoration:underline">book a demo</a>. You can also reply to this email.`)
    + note(escape(copy.reason))
    + (input.unsubscribeUrl ? note(`<a href="${escape(input.unsubscribeUrl)}" style="color:${BRAND.primaryDark};text-decoration:underline">${input.kind === 'return_reminder' ? 'Unsubscribe from reminders' : 'Manage these emails'}</a>`) : '')
    + (input.kind === 'return_reminder' ? note(`Weavz by Fnctn Inc.<br>${escape(input.postalAddress!)}`) : ''),
    copy.body,
  )
  const text = `${copy.subject}\n\n${copy.body}\n\n${copy.cta}: ${input.dashboardUrl}\n\n${copy.detailTitle}\n${copy.details.map(([, title, body]) => `${title}: ${body}`).join('\n\n')}\n\nTalk to our team: ${links.team}\nBook a demo: ${links.demo}\nGetting started: ${links.help}\n\n${copy.reason}${input.unsubscribeUrl ? `\n${input.kind === 'return_reminder' ? 'Unsubscribe from reminders' : 'Manage these emails'}: ${input.unsubscribeUrl}` : ''}${input.kind === 'return_reminder' ? `\n\nWeavz by Fnctn Inc.\n${input.postalAddress}` : ''}`
  return { subject: copy.subject, html, text }
}
