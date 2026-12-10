export interface SetupTemplateExample {
  title: string
  prompt: string
  outcome: string
  integrationAliases: string[]
}

// Sample requests for an agent connected to the workspace. Creating a template
// provisions tools and controls; it does not install or run these workflows.
export const SETUP_TEMPLATE_EXAMPLES: Record<string, SetupTemplateExample[]> = {
  'weavz-agent-starter': [{
    title: 'Prepare a daily brief',
    prompt: 'Read my calendar for today and unread Gmail messages. Prepare a short daily brief with source links and suggested next steps. Do not send messages or change events.',
    outcome: 'A daily brief that brings meetings and important messages together.',
    integrationAliases: ['gmail', 'calendar'],
  }],
  'student-study-desk': [{
    title: 'Plan the study week',
    prompt: 'Find coursework deadlines in my Gmail and calendar for the next seven days. Draft a study plan with links to the source messages and events. Ask me before changing my calendar.',
    outcome: 'A proposed study plan with deadlines and source links.',
    integrationAliases: ['gmail', 'calendar'],
  }],
  'teacher-class-prep': [{
    title: 'Review upcoming classwork',
    prompt: 'Review upcoming Google Classroom assignments and my calendar for this week. Draft a preparation checklist. Do not publish classwork or email students.',
    outcome: 'A class preparation checklist to review before publishing changes.',
    integrationAliases: ['classroom', 'calendar'],
  }],
  'professor-office-desk': [{
    title: 'Prepare for office hours',
    prompt: 'Review my office-hours calendar and relevant unread Gmail messages. Draft an agenda of questions and follow-ups with source links. Do not send replies or reschedule meetings.',
    outcome: 'An office-hours agenda grounded in messages and appointments.',
    integrationAliases: ['gmail', 'calendar'],
  }],
  'research-workspace': [{
    title: 'Explore a citation trail',
    prompt: 'Search Semantic Scholar for the research topic I provide. Shortlist relevant papers, inspect their references and citations, and explain which sources to read next with links. Separate paper findings from your interpretation.',
    outcome: 'A literature shortlist with citation context and links to the original papers.',
    integrationAliases: ['semantic_scholar'],
  }, {
    title: 'Build a literature shortlist',
    prompt: 'Search PubMed for recent papers on the research topic I provide. Compare the results with my Zotero library and draft a reading shortlist with citations. Ask before adding or changing library items.',
    outcome: 'A cited reading shortlist for a researcher to review.',
    integrationAliases: ['pubmed', 'zotero'],
  }],
  'doctor-admin-desk': [{
    title: 'Review practice administration',
    prompt: 'Review my staff scheduling calendar and non-clinical administrative Gmail messages. Draft an operations checklist. Do not access patient information, provide medical advice, send messages, or change appointments.',
    outcome: 'A non-clinical administrative checklist for staff review.',
    integrationAliases: ['gmail', 'calendar'],
  }],
  'employee-daily-desk': [{
    title: 'Catch up before standup',
    prompt: 'Review recent messages in the Slack channels I select and my calendar for today. Draft a standup brief with decisions, blockers, and source links. Do not post messages or change events.',
    outcome: 'A standup brief with team context and meeting preparation.',
    integrationAliases: ['slack', 'calendar'],
  }],
  'utility-agent-kit': [{
    title: 'Turn a file into a review table',
    prompt: 'Read the CSV file I select from Filesystem. Normalize its dates and column names, then draft a summary and proposed output path. Ask before overwriting any file.',
    outcome: 'A proposed cleaned dataset and a summary of the transformations.',
    integrationAliases: ['files'],
  }],
  'founder-command-center': [{
    title: 'Prepare a customer meeting brief',
    prompt: 'Review the HubSpot company I specify, related Gmail messages, and the upcoming calendar meeting. Draft a briefing with open questions and follow-ups. Do not update the CRM or send messages.',
    outcome: 'A customer briefing with account context and suggested follow-ups.',
    integrationAliases: ['hubspot', 'gmail', 'calendar'],
  }],
  'engineering-agent': [{
    title: 'Triage a GitHub issue',
    prompt: 'Review the GitHub issue I specify and related Linear issues. Draft a triage note with reproduction details, related work, and open questions. Do not edit issues, create pull requests, or post messages.',
    outcome: 'An issue triage note with links to related engineering work.',
    integrationAliases: ['github', 'linear'],
  }],
  'support-ops-center': [{
    title: 'Draft a support response',
    prompt: 'Review the Zendesk ticket I specify and relevant Notion support articles. Draft a response with links to the supporting guidance and list anything that needs human review. Do not send the reply or change the ticket.',
    outcome: 'A sourced support draft ready for a support agent to review.',
    integrationAliases: ['zendesk', 'notion'],
  }],
  'marketing-growth-studio': [{
    title: 'Review a campaign',
    prompt: 'Review the Mailchimp campaign I select and the related HubSpot account context. Draft a campaign review with findings, open questions, and suggested follow-ups. Do not publish a campaign or contact anyone.',
    outcome: 'A campaign review for the marketing team to assess.',
    integrationAliases: ['mailchimp', 'hubspot'],
  }],
  'data-ops-workbench': [{
    title: 'Compare two data sources',
    prompt: 'Read the Airtable records and Google Sheets range I select. Compare matching identifiers and draft a discrepancy report. Do not update either source or write to a database.',
    outcome: 'A discrepancy report before any data changes are proposed.',
    integrationAliases: ['airtable', 'sheets'],
  }],
  'sales-crm-copilot': [{
    title: 'Prepare an account follow-up',
    prompt: 'Review the HubSpot account and related Gmail thread I specify. Draft a follow-up email and list proposed CRM updates for my review. Do not send the email or update the account.',
    outcome: 'An account follow-up draft and proposed CRM changes.',
    integrationAliases: ['hubspot', 'gmail'],
  }],
  'finance-billing-desk': [{
    title: 'Review billing activity',
    prompt: 'Review the Stripe invoices and payments for the period I specify. Draft a billing activity summary with exceptions and source links. Do not issue refunds, move funds, or change accounting records.',
    outcome: 'A billing summary with exceptions for a finance reviewer.',
    integrationAliases: ['stripe'],
  }],
  'tax-compliance-room': [{
    title: 'Check a document collection',
    prompt: 'Review the Google Drive folder and document checklist in Google Sheets that I specify. List missing or outdated documents with source links. Do not provide tax advice, sign documents, or submit anything.',
    outcome: 'A document checklist that highlights items needing review.',
    integrationAliases: ['drive', 'sheets'],
  }],
  'ecommerce-operator': [{
    title: 'Investigate an order question',
    prompt: 'Review the Shopify order and related Stripe payment I specify. Draft an order status summary and proposed customer reply. Do not send the reply, change the order, or issue a refund.',
    outcome: 'An order investigation summary and a customer response draft.',
    integrationAliases: ['shopify', 'stripe'],
  }],
  'recruiting-pipeline': [{
    title: 'Prepare interview operations',
    prompt: 'Review the open Greenhouse requisition I select and upcoming interview events in Google Calendar. Draft an interview operations checklist. Do not rank or reject candidates, contact anyone, or change interview schedules.',
    outcome: 'A scheduling and preparation checklist for the recruiting team.',
    integrationAliases: ['greenhouse', 'calendar'],
  }],
  'product-ops-hub': [{
    title: 'Prepare a delivery review',
    prompt: 'Review the Linear project and related GitHub pull requests I specify. Draft a delivery review with completed work, blockers, and open decisions. Do not edit issues, merge code, or post updates.',
    outcome: 'A delivery review with linked issues and pull requests.',
    integrationAliases: ['linear', 'github'],
  }],
  'human-gates-demo-desk': [{
    title: 'Review an announcement before sending',
    prompt: 'Draft an announcement for the Slack channel I specify. Show me the proposed message first and ask me before trying to send it. If a Human Gate requests approval, stop and wait for the reviewer.',
    outcome: 'A message draft to review before testing the approval flow.',
    integrationAliases: ['slack'],
  }],
  'vendor-onboarding-desk': [{
    title: 'Review vendor onboarding documents',
    prompt: 'Review the vendor Google Drive folder and onboarding checklist in Google Sheets that I select. Draft a list of missing documents and questions for the vendor. Do not send messages, request signatures, or change payment details.',
    outcome: 'A vendor onboarding review before any external follow-up.',
    integrationAliases: ['drive', 'sheets'],
  }],
  'customer-escalation-desk': [{
    title: 'Prepare an escalation brief',
    prompt: 'Review the Zendesk ticket and related Stripe billing records I specify. Draft an internal escalation brief with a timeline, relevant facts, and proposed next steps. Do not contact the customer, issue refunds, or change records.',
    outcome: 'An internal escalation brief for the responsible team.',
    integrationAliases: ['zendesk', 'stripe'],
  }],
}
