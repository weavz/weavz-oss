import { SETUP_TEMPLATE_EXAMPLES, type SetupTemplateExample } from './examples'

export type SetupTemplateCategory =
  | 'Everyday'
  | 'Utilities'
  | 'Founder'
  | 'Engineering'
  | 'Sales'
  | 'Finance'
  | 'Support'
  | 'Marketing'
  | 'Operations'

export type SetupTemplateIcon =
  | 'toolbox'
  | 'briefcase'
  | 'code'
  | 'handshake'
  | 'wallet'
  | 'shield'
  | 'headphones'
  | 'megaphone'
  | 'database'
  | 'shopping-bag'
  | 'users'
  | 'map'

export interface SetupTemplateIntegration {
  integrationName: string
  alias: string
  displayName: string
  connectionStrategy: 'fixed' | 'per_user' | 'per_user_with_fallback'
  reason: string
  logoUrl?: string | null
}

export interface SetupTemplateMcpDefaults {
  name: string
  description: string
  mode: 'CODE' | 'TOOLS'
  authMode: 'oauth'
  endUserAccess: 'restricted' | 'open'
}

export interface SetupTemplateApprovalPolicy {
  name: string
  description: string
  priority?: number
  sources: Array<'rest' | 'sdk' | 'mcp_tools' | 'mcp_code' | 'playground' | 'trigger'>
  integrationAliases?: string[]
  integrationNames?: string[]
  actionNames?: string[]
  connectionStrategies?: Array<'fixed' | 'per_user' | 'per_user_with_fallback'>
  endUserMode?: 'any' | 'end_user_present' | 'no_end_user'
  decision?: 'require_approval' | 'notify_only' | 'block' | 'auto_approve'
  riskMode?: 'always' | 'rules' | 'model_assisted'
  rules?: {
    actionCategories?: string[]
    amountThresholds?: Array<{ path: string; gte?: number; gt?: number }>
    recipientAllowlist?: string[]
    recipientDenylist?: string[]
    domainAllowlist?: string[]
    domainDenylist?: string[]
    storagePathPrefixes?: string[]
  }
  approvers?: Array<{
    type: 'org_role' | 'dashboard_user' | 'end_user' | 'webhook'
    roles?: Array<'owner' | 'admin' | 'member'>
    userIds?: string[]
    webhookUrl?: string
  }>
  timeoutSeconds?: number
  defaultOnTimeout?: 'reject' | 'expire'
  reuseWindowSeconds?: number
  approvalAccessMode?: 'dashboard_only' | 'dashboard_and_hosted_link' | 'hosted_link_only'
}

export interface SetupTemplate {
  id: string
  name: string
  category: SetupTemplateCategory
  summary: string
  description: string
  icon: SetupTemplateIcon
  accent: 'teal' | 'violet' | 'amber' | 'rose' | 'blue' | 'green' | 'slate'
  tags: string[]
  audience: string
  estimatedMinutes: number
  highlights: string[]
  examples?: SetupTemplateExample[]
  integrations: SetupTemplateIntegration[]
  approvalPolicies?: SetupTemplateApprovalPolicy[]
  mcp: SetupTemplateMcpDefaults
}

const perUser = 'per_user' as const

export const SETUP_TEMPLATES: SetupTemplate[] = [
  {
    id: 'utility-agent-kit',
    name: 'Utility Tool Workspace',
    category: 'Utilities',
    summary: 'Files, state, HTTP calls, and model-backed tools for agent workflows.',
    description: 'A compact starter workspace for agents that need useful tools before they connect business apps.',
    icon: 'toolbox',
    accent: 'teal',
    tags: ['Core tools', 'Files', 'HTTP', 'AI'],
    audience: 'Individuals, internal teams, prototypes, and Code Mode MCP servers',
    estimatedMinutes: 3,
    highlights: ['Filesystem and State KV tools', 'HTTP API access', 'AI Toolkit ready for user-owned API keys'],
    integrations: [
      { integrationName: 'storage', alias: 'files', displayName: 'Filesystem', connectionStrategy: perUser, reason: 'Read, write, and organize files from agent workflows.' },
      { integrationName: 'kv-store', alias: 'state', displayName: 'State KV', connectionStrategy: perUser, reason: 'Keep small scoped facts and workflow state.' },
      { integrationName: 'http', alias: 'http', displayName: 'HTTP', connectionStrategy: perUser, reason: 'Call APIs without adding a custom integration first.' },
      { integrationName: 'ai-toolkit', alias: 'ai', displayName: 'AI Toolkit', connectionStrategy: perUser, reason: 'Use user-provided model credentials for AI helper actions.' },
    ],
    mcp: {
      name: 'Utility Tool Workspace MCP',
      description: 'Code Mode MCP server for utility tools, file workflows, and API helpers.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'human-gates-demo-desk',
    name: 'Human Gates Demo Desk',
    category: 'Utilities',
    summary: 'Review sensitive app and file actions with optional approval rules.',
    description: 'Try a controlled approval flow with Gmail, Slack, Sheets, Filesystem, and HTTP tools. Opt into the template approval rules under Advanced to test a paused action.',
    icon: 'shield',
    accent: 'slate',
    tags: ['Human Gates', 'Tool approvals', 'Demo'],
    audience: 'Product teams demoing tool approvals and developers validating approval flows',
    estimatedMinutes: 4,
    highlights: ['Two optional approval rules', 'End-user scoped credentials only', 'Hosted approval links for MCP clients'],
    integrations: [
      { integrationName: 'gmail', alias: 'gmail', displayName: 'Gmail', connectionStrategy: perUser, reason: 'Show approval before an agent sends user-owned email.' },
      { integrationName: 'slack', alias: 'slack', displayName: 'Slack', connectionStrategy: perUser, reason: 'Show approval before an agent posts to team channels.' },
      { integrationName: 'google-sheets', alias: 'sheets', displayName: 'Google Sheets', connectionStrategy: perUser, reason: 'Demo gated writes to operational spreadsheets.' },
      { integrationName: 'storage', alias: 'files', displayName: 'Filesystem', connectionStrategy: perUser, reason: 'Demo gated file writes and export workflows.' },
      { integrationName: 'kv-store', alias: 'state', displayName: 'State KV', connectionStrategy: perUser, reason: 'Persist small state during approval retry flows.' },
      { integrationName: 'http', alias: 'http', displayName: 'HTTP', connectionStrategy: perUser, reason: 'Call test endpoints while keeping credentials scoped per end user.' },
    ],
    approvalPolicies: [
      {
        name: 'Review outbound communication tools',
        description: 'Require a human decision before MCP or Playground runs send through Gmail or Slack.',
        priority: 25,
        sources: ['mcp_tools', 'mcp_code', 'playground'],
        integrationAliases: ['gmail', 'slack'],
        connectionStrategies: ['per_user'],
        endUserMode: 'end_user_present',
        decision: 'require_approval',
        riskMode: 'always',
        timeoutSeconds: 1800,
        approvalAccessMode: 'dashboard_and_hosted_link',
      },
      {
        name: 'Review shared data writes',
        description: 'Require approval before an agent updates shared sheets or files in demo workflows.',
        priority: 35,
        sources: ['mcp_tools', 'mcp_code', 'playground'],
        integrationAliases: ['sheets', 'files'],
        connectionStrategies: ['per_user'],
        endUserMode: 'end_user_present',
        decision: 'require_approval',
        riskMode: 'always',
        timeoutSeconds: 1800,
        approvalAccessMode: 'dashboard_and_hosted_link',
      },
    ],
    mcp: {
      name: 'Human Gates Demo MCP',
      description: 'Code Mode MCP server for demonstrating Human Gates and approval retry flows.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'weavz-agent-starter',
    name: 'Everyday Agent Workspace',
    category: 'Everyday',
    summary: 'A ready workspace for connecting Claude, ChatGPT, and coding agents to the apps people already use.',
    description: 'A small starter workspace for governed app access, personal files, state, memory, and common work tools.',
    icon: 'shield',
    accent: 'amber',
    tags: ['AI clients', 'Daily apps', 'Scoped state'],
    audience: 'Individuals and teams connecting Weavz directly from an AI client',
    estimatedMinutes: 2,
    highlights: ['Works with common AI clients', 'Common apps preconfigured', 'End-user scoped credentials'],
    integrations: [
      { integrationName: 'storage', alias: 'files', displayName: 'Filesystem', connectionStrategy: perUser, reason: 'Store generated files and workspace artifacts.' },
      { integrationName: 'kv-store', alias: 'state', displayName: 'State KV', connectionStrategy: perUser, reason: 'Persist small workflow state across agent sessions.' },
      { integrationName: 'agent-memory', alias: 'memory', displayName: 'Agent Memory', connectionStrategy: perUser, reason: 'Keep durable user-scoped agent memory.' },
      { integrationName: 'agent-scratchpad', alias: 'scratchpad', displayName: 'Agent Scratchpad', connectionStrategy: perUser, reason: 'Maintain temporary notes while working.' },
      { integrationName: 'gmail', alias: 'gmail', displayName: 'Gmail', connectionStrategy: perUser, reason: 'Search, draft, and send user-owned email.' },
      { integrationName: 'google-calendar', alias: 'calendar', displayName: 'Google Calendar', connectionStrategy: perUser, reason: 'Schedule meetings and inspect availability.' },
      { integrationName: 'google-drive', alias: 'drive', displayName: 'Google Drive', connectionStrategy: perUser, reason: 'Work with user files and folders.' },
      { integrationName: 'google-docs', alias: 'docs', displayName: 'Google Docs', connectionStrategy: perUser, reason: 'Draft, revise, and organize documents.' },
      { integrationName: 'google-sheets', alias: 'sheets', displayName: 'Google Sheets', connectionStrategy: perUser, reason: 'Read and update operational spreadsheets.' },
      { integrationName: 'slack', alias: 'slack', displayName: 'Slack', connectionStrategy: perUser, reason: 'Search messages and coordinate with teams.' },
      { integrationName: 'notion', alias: 'notion', displayName: 'Notion', connectionStrategy: perUser, reason: 'Read and update team knowledge.' },
    ],
    mcp: {
      name: 'Everyday Agent Workspace MCP',
      description: 'Code Mode MCP server for Claude, ChatGPT, coding agents, and custom MCP clients.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'student-study-desk',
    name: 'Student Study Desk',
    category: 'Everyday',
    summary: 'Email, calendar, docs, drive, and notes for coursework, planning, and study follow-through.',
    description: 'A focused workspace for students who want an AI client to help organize assignments, files, notes, and schedules.',
    icon: 'users',
    accent: 'blue',
    tags: ['Study', 'Docs', 'Calendar'],
    audience: 'Students connecting a personal AI client to study and planning tools',
    estimatedMinutes: 3,
    highlights: ['Coursework files and notes', 'Calendar-aware planning', 'End-user scoped credentials'],
    integrations: [
      { integrationName: 'gmail', alias: 'gmail', displayName: 'Gmail', connectionStrategy: perUser, reason: 'Find course messages, draft replies, and track follow-ups.' },
      { integrationName: 'google-calendar', alias: 'calendar', displayName: 'Google Calendar', connectionStrategy: perUser, reason: 'Keep assignments, classes, and study blocks on schedule.' },
      { integrationName: 'google-drive', alias: 'drive', displayName: 'Google Drive', connectionStrategy: perUser, reason: 'Find and organize course files.' },
      { integrationName: 'google-docs', alias: 'docs', displayName: 'Google Docs', connectionStrategy: perUser, reason: 'Draft outlines, summaries, and study documents.' },
      { integrationName: 'notion', alias: 'notion', displayName: 'Notion', connectionStrategy: perUser, reason: 'Use personal notes and study plans.' },
    ],
    mcp: {
      name: 'Student Study MCP',
      description: 'Code Mode MCP server for study planning, files, notes, and coursework workflows.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'teacher-class-prep',
    name: 'Teacher Class Prep',
    category: 'Everyday',
    summary: 'Classroom, email, calendar, drive, and spreadsheets for lesson planning and class operations.',
    description: 'A lightweight workspace for teachers preparing class materials, coordinating schedules, and keeping classroom records organized.',
    icon: 'users',
    accent: 'green',
    tags: ['Classroom', 'Lessons', 'Scheduling'],
    audience: 'Teachers and education teams connecting classroom tools to an AI client',
    estimatedMinutes: 4,
    highlights: ['Classroom context', 'Lesson files and schedules', 'Spreadsheet tracking'],
    integrations: [
      { integrationName: 'google-classroom', alias: 'classroom', displayName: 'Google Classroom', connectionStrategy: perUser, reason: 'Work with classes, coursework, and student submissions.' },
      { integrationName: 'gmail', alias: 'gmail', displayName: 'Gmail', connectionStrategy: perUser, reason: 'Coordinate messages with students, parents, and staff.' },
      { integrationName: 'google-calendar', alias: 'calendar', displayName: 'Google Calendar', connectionStrategy: perUser, reason: 'Plan class sessions, office hours, and due dates.' },
      { integrationName: 'google-drive', alias: 'drive', displayName: 'Google Drive', connectionStrategy: perUser, reason: 'Organize lesson files and classroom materials.' },
      { integrationName: 'google-sheets', alias: 'sheets', displayName: 'Google Sheets', connectionStrategy: perUser, reason: 'Track class lists, resources, and lightweight records.' },
    ],
    mcp: {
      name: 'Teacher Class Prep MCP',
      description: 'Code Mode MCP server for classroom planning, materials, and schedule workflows.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'professor-office-desk',
    name: 'Professor Office Desk',
    category: 'Everyday',
    summary: 'Email, calendar, docs, drive, and video meetings for advising, lectures, and office hours.',
    description: 'A compact workspace for professors who want an AI assistant over teaching, advising, and academic coordination tools.',
    icon: 'briefcase',
    accent: 'slate',
    tags: ['Office hours', 'Docs', 'Advising'],
    audience: 'Professors and academic staff coordinating students, materials, and meetings',
    estimatedMinutes: 4,
    highlights: ['Office-hour scheduling', 'Lecture and advising materials', 'Document drafting'],
    integrations: [
      { integrationName: 'gmail', alias: 'gmail', displayName: 'Gmail', connectionStrategy: perUser, reason: 'Search and draft academic correspondence.' },
      { integrationName: 'google-calendar', alias: 'calendar', displayName: 'Google Calendar', connectionStrategy: perUser, reason: 'Schedule office hours, lectures, and meetings.' },
      { integrationName: 'google-drive', alias: 'drive', displayName: 'Google Drive', connectionStrategy: perUser, reason: 'Find lecture materials, references, and shared files.' },
      { integrationName: 'google-docs', alias: 'docs', displayName: 'Google Docs', connectionStrategy: perUser, reason: 'Draft notes, letters, and course documents.' },
      { integrationName: 'zoom', alias: 'zoom', displayName: 'Zoom', connectionStrategy: perUser, reason: 'Coordinate remote meetings and office-hour links.' },
    ],
    mcp: {
      name: 'Professor Office MCP',
      description: 'Code Mode MCP server for academic correspondence, materials, and meeting workflows.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'research-workspace',
    name: 'Research Workspace',
    category: 'Everyday',
    summary: 'Semantic Scholar, PubMed, Zotero, docs, drive, and spreadsheets for literature review and research tracking.',
    description: 'A research workspace for collecting references, organizing notes, and turning source material into structured drafts and trackers.',
    icon: 'map',
    accent: 'violet',
    tags: ['Research', 'References', 'Literature'],
    audience: 'Researchers, analysts, and academic teams working with papers and source material',
    estimatedMinutes: 5,
    highlights: ['Reference and literature lookup', 'Research files and notes', 'Structured tracking'],
    integrations: [
      { integrationName: 'semantic-scholar', alias: 'semantic_scholar', displayName: 'Semantic Scholar', connectionStrategy: perUser, reason: 'Find papers, authors, citations, and references without connecting an external account.' },
      { integrationName: 'pubmed', alias: 'pubmed', displayName: 'PubMed', connectionStrategy: perUser, reason: 'Search biomedical literature and reference metadata.' },
      { integrationName: 'zotero', alias: 'zotero', displayName: 'Zotero', connectionStrategy: perUser, reason: 'Work with saved references and collections.' },
      { integrationName: 'google-drive', alias: 'drive', displayName: 'Google Drive', connectionStrategy: perUser, reason: 'Organize papers, PDFs, and research files.' },
      { integrationName: 'google-docs', alias: 'docs', displayName: 'Google Docs', connectionStrategy: perUser, reason: 'Draft summaries, notes, and manuscripts.' },
      { integrationName: 'google-sheets', alias: 'sheets', displayName: 'Google Sheets', connectionStrategy: perUser, reason: 'Track sources, extraction fields, and review status.' },
    ],
    mcp: {
      name: 'Research MCP',
      description: 'Code Mode MCP server for literature review, references, files, and research tracking.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'doctor-admin-desk',
    name: 'Doctor Admin Desk',
    category: 'Everyday',
    summary: 'Email, calendar, drive, spreadsheets, and signatures for non-clinical practice administration.',
    description: 'A small administrative workspace for doctors and practice staff handling schedules, documents, and follow-up paperwork.',
    icon: 'shield',
    accent: 'teal',
    tags: ['Admin', 'Scheduling', 'Documents'],
    audience: 'Doctors and practice teams using an AI client for non-clinical administrative work',
    estimatedMinutes: 4,
    highlights: ['Schedule and document workflows', 'Practice admin files', 'Signature follow-through'],
    integrations: [
      { integrationName: 'gmail', alias: 'gmail', displayName: 'Gmail', connectionStrategy: perUser, reason: 'Coordinate administrative email and follow-ups.' },
      { integrationName: 'google-calendar', alias: 'calendar', displayName: 'Google Calendar', connectionStrategy: perUser, reason: 'Review availability and manage schedule coordination.' },
      { integrationName: 'google-drive', alias: 'drive', displayName: 'Google Drive', connectionStrategy: perUser, reason: 'Organize non-clinical documents and shared files.' },
      { integrationName: 'google-sheets', alias: 'sheets', displayName: 'Google Sheets', connectionStrategy: perUser, reason: 'Track lightweight admin lists and operational status.' },
      { integrationName: 'docusign', alias: 'docusign', displayName: 'DocuSign', connectionStrategy: perUser, reason: 'Prepare administrative signature follow-through.' },
    ],
    mcp: {
      name: 'Doctor Admin MCP',
      description: 'Code Mode MCP server for practice administration, documents, and schedule workflows.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'employee-daily-desk',
    name: 'Employee Daily Desk',
    category: 'Everyday',
    summary: 'Email, calendar, chat, docs, and drive for the daily work most employees repeat.',
    description: 'A general workspace for employees who want an AI client to search, summarize, draft, schedule, and keep work moving across common tools.',
    icon: 'briefcase',
    accent: 'amber',
    tags: ['Daily work', 'Email', 'Chat'],
    audience: 'Employees connecting their daily work apps to Claude, ChatGPT, or a coding agent',
    estimatedMinutes: 3,
    highlights: ['Email and calendar context', 'Team chat and docs', 'Personal workspace state'],
    integrations: [
      { integrationName: 'gmail', alias: 'gmail', displayName: 'Gmail', connectionStrategy: perUser, reason: 'Search threads, summarize email, and draft replies.' },
      { integrationName: 'google-calendar', alias: 'calendar', displayName: 'Google Calendar', connectionStrategy: perUser, reason: 'Plan meetings and inspect availability.' },
      { integrationName: 'slack', alias: 'slack', displayName: 'Slack', connectionStrategy: perUser, reason: 'Search team context and prepare updates.' },
      { integrationName: 'notion', alias: 'notion', displayName: 'Notion', connectionStrategy: perUser, reason: 'Use workspace notes, plans, and docs.' },
      { integrationName: 'google-drive', alias: 'drive', displayName: 'Google Drive', connectionStrategy: perUser, reason: 'Find and organize files used in daily work.' },
    ],
    mcp: {
      name: 'Employee Daily MCP',
      description: 'Code Mode MCP server for daily email, calendar, chat, docs, and file workflows.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'founder-command-center',
    name: 'Founder Command Center',
    category: 'Founder',
    summary: 'Email, calendar, spreadsheets, CRM, docs, chat, and project execution in one starter workspace.',
    description: 'A practical operating surface for founder assistants and executive copilots.',
    icon: 'briefcase',
    accent: 'violet',
    tags: ['Email', 'CRM', 'Docs', 'Projects'],
    audience: 'Founders and operators building an AI assistant over daily company systems',
    estimatedMinutes: 6,
    highlights: ['Gmail and Calendar context', 'HubSpot and Linear follow-through', 'Slack and Notion collaboration'],
    integrations: [
      { integrationName: 'gmail', alias: 'gmail', displayName: 'Gmail', connectionStrategy: perUser, reason: 'Draft, search, and send user-scoped email.' },
      { integrationName: 'google-calendar', alias: 'calendar', displayName: 'Google Calendar', connectionStrategy: perUser, reason: 'Schedule meetings and inspect availability.' },
      { integrationName: 'google-sheets', alias: 'sheets', displayName: 'Google Sheets', connectionStrategy: perUser, reason: 'Work with operating spreadsheets and lightweight databases.' },
      { integrationName: 'slack', alias: 'slack', displayName: 'Slack', connectionStrategy: perUser, reason: 'Send updates and search team conversations.' },
      { integrationName: 'notion', alias: 'notion', displayName: 'Notion', connectionStrategy: perUser, reason: 'Read and update team knowledge.' },
      { integrationName: 'hubspot', alias: 'hubspot', displayName: 'HubSpot', connectionStrategy: perUser, reason: 'Manage leads, companies, and customer context.' },
      { integrationName: 'linear', alias: 'linear', displayName: 'Linear', connectionStrategy: perUser, reason: 'Track product and engineering follow-ups.' },
    ],
    mcp: {
      name: 'Founder MCP',
      description: 'Code Mode MCP server for founder and operator workflows.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'engineering-agent',
    name: 'Engineering Agent',
    category: 'Engineering',
    summary: 'GitHub, Linear, Slack, Notion, and scoped files for code review and delivery workflows.',
    description: 'A focused setup for agents that assist with issue triage, implementation context, and release work.',
    icon: 'code',
    accent: 'blue',
    tags: ['GitHub', 'Issues', 'Docs', 'Storage'],
    audience: 'Engineering teams exposing delivery systems to coding agents',
    estimatedMinutes: 5,
    highlights: ['Repo and issue context', 'Team discussion channels', 'Persistent scoped files and state'],
    integrations: [
      { integrationName: 'github', alias: 'github', displayName: 'GitHub', connectionStrategy: perUser, reason: 'Read repositories, issues, pull requests, and development context.' },
      { integrationName: 'linear', alias: 'linear', displayName: 'Linear', connectionStrategy: perUser, reason: 'Plan and update engineering work.' },
      { integrationName: 'slack', alias: 'slack', displayName: 'Slack', connectionStrategy: perUser, reason: 'Coordinate status and ask for human input.' },
      { integrationName: 'notion', alias: 'notion', displayName: 'Notion', connectionStrategy: perUser, reason: 'Use product specs, decisions, and runbooks.' },
      { integrationName: 'storage', alias: 'files', displayName: 'Filesystem', connectionStrategy: perUser, reason: 'Persist generated artifacts and attachments.' },
      { integrationName: 'kv-store', alias: 'state', displayName: 'State KV', connectionStrategy: perUser, reason: 'Store small state for repeat agent sessions.' },
    ],
    mcp: {
      name: 'Engineering MCP',
      description: 'Code Mode MCP server for engineering agents.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'sales-crm-copilot',
    name: 'Sales CRM Copilot',
    category: 'Sales',
    summary: 'CRM, prospecting, email, and team coordination for account and pipeline agents.',
    description: 'A sales workspace for agents that enrich accounts, draft outreach, and update records.',
    icon: 'handshake',
    accent: 'green',
    tags: ['CRM', 'Outbound', 'Pipeline'],
    audience: 'Sales teams and SaaS apps building account assistants',
    estimatedMinutes: 7,
    highlights: ['Multiple CRM options', 'Prospecting context', 'Email and Slack handoff'],
    integrations: [
      { integrationName: 'hubspot', alias: 'hubspot', displayName: 'HubSpot', connectionStrategy: perUser, reason: 'Manage contacts, companies, deals, and notes.' },
      { integrationName: 'salesforce', alias: 'salesforce', displayName: 'Salesforce', connectionStrategy: perUser, reason: 'Work with enterprise CRM objects.' },
      { integrationName: 'pipedrive', alias: 'pipedrive', displayName: 'Pipedrive', connectionStrategy: perUser, reason: 'Support lightweight pipeline workflows.' },
      { integrationName: 'apollo', alias: 'apollo', displayName: 'Apollo', connectionStrategy: perUser, reason: 'Find and enrich prospect data.' },
      { integrationName: 'gmail', alias: 'gmail', displayName: 'Gmail', connectionStrategy: perUser, reason: 'Draft and send outreach from the user account.' },
      { integrationName: 'slack', alias: 'slack', displayName: 'Slack', connectionStrategy: perUser, reason: 'Notify deal rooms and sales channels.' },
    ],
    mcp: {
      name: 'Sales MCP',
      description: 'Code Mode MCP server for account, pipeline, and outreach agents.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'finance-billing-desk',
    name: 'Finance & Billing Desk',
    category: 'Finance',
    summary: 'Stripe, accounting, spreadsheets, and Slack for finance operations and billing agents.',
    description: 'A workspace for revenue, subscription, invoice, and reconciliation workflows.',
    icon: 'wallet',
    accent: 'amber',
    tags: ['Billing', 'Accounting', 'Revenue'],
    audience: 'Finance teams, billing ops, and customer-facing revenue apps',
    estimatedMinutes: 7,
    highlights: ['Payments and accounting', 'Spreadsheet reporting', 'Slack notifications'],
    integrations: [
      { integrationName: 'stripe', alias: 'stripe', displayName: 'Stripe', connectionStrategy: perUser, reason: 'Inspect customers, invoices, subscriptions, and payments.' },
      { integrationName: 'quickbooks', alias: 'quickbooks', displayName: 'QuickBooks', connectionStrategy: perUser, reason: 'Work with accounting records and invoices.' },
      { integrationName: 'xero', alias: 'xero', displayName: 'Xero', connectionStrategy: perUser, reason: 'Support accounting workflows for Xero teams.' },
      { integrationName: 'google-sheets', alias: 'sheets', displayName: 'Google Sheets', connectionStrategy: perUser, reason: 'Export and analyze finance data.' },
      { integrationName: 'slack', alias: 'slack', displayName: 'Slack', connectionStrategy: perUser, reason: 'Send approval and exception notifications.' },
    ],
    mcp: {
      name: 'Finance MCP',
      description: 'Code Mode MCP server for billing and finance agents.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'tax-compliance-room',
    name: 'Tax & Compliance Room',
    category: 'Finance',
    summary: 'Drive, spreadsheets, DocuSign, Airtable, and email for document-heavy finance workflows.',
    description: 'A workspace for gathering records, preparing packets, and managing compliance follow-ups.',
    icon: 'shield',
    accent: 'slate',
    tags: ['Tax', 'Documents', 'Approvals'],
    audience: 'Finance, legal, and compliance teams that need document-aware agents',
    estimatedMinutes: 6,
    highlights: ['Document collection', 'Signature workflows', 'Structured tracking'],
    integrations: [
      { integrationName: 'google-drive', alias: 'drive', displayName: 'Google Drive', connectionStrategy: perUser, reason: 'Find, organize, and retrieve source documents.' },
      { integrationName: 'google-sheets', alias: 'sheets', displayName: 'Google Sheets', connectionStrategy: perUser, reason: 'Track requests, packets, and status.' },
      { integrationName: 'docusign', alias: 'docusign', displayName: 'DocuSign', connectionStrategy: perUser, reason: 'Prepare and send signature requests.' },
      { integrationName: 'airtable', alias: 'airtable', displayName: 'Airtable', connectionStrategy: perUser, reason: 'Maintain structured compliance trackers.' },
      { integrationName: 'gmail', alias: 'gmail', displayName: 'Gmail', connectionStrategy: perUser, reason: 'Send follow-ups and collect information.' },
    ],
    mcp: {
      name: 'Tax & Compliance MCP',
      description: 'Code Mode MCP server for document, approval, and compliance workflows.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'vendor-onboarding-desk',
    name: 'Vendor Onboarding Desk',
    category: 'Operations',
    summary: 'Collect vendor docs, track onboarding, route signature packets, and review payment setup.',
    description: 'A vendor operations workspace for agents that gather documents, maintain onboarding trackers, draft follow-ups, and prepare signature or accounting steps with optional approval rules.',
    icon: 'briefcase',
    accent: 'slate',
    tags: ['Vendors', 'Documents', 'Approvals'],
    audience: 'Operations and finance teams onboarding vendors or contractors through agent-assisted workflows',
    estimatedMinutes: 7,
    highlights: ['Document and tracker workflow', 'Optional rule for signatures and payments', 'No workspace fallback credentials by default'],
    integrations: [
      { integrationName: 'google-drive', alias: 'drive', displayName: 'Google Drive', connectionStrategy: perUser, reason: 'Collect W-9s, contracts, and vendor onboarding files.' },
      { integrationName: 'google-sheets', alias: 'sheets', displayName: 'Google Sheets', connectionStrategy: perUser, reason: 'Track onboarding status, owners, and missing items.' },
      { integrationName: 'docusign', alias: 'docusign', displayName: 'DocuSign', connectionStrategy: perUser, reason: 'Prepare reviewed signature requests.' },
      { integrationName: 'quickbooks', alias: 'quickbooks', displayName: 'QuickBooks', connectionStrategy: perUser, reason: 'Create or update vendor and bill records after review.' },
      { integrationName: 'gmail', alias: 'gmail', displayName: 'Gmail', connectionStrategy: perUser, reason: 'Send vendor follow-ups from the responsible user account.' },
      { integrationName: 'slack', alias: 'slack', displayName: 'Slack', connectionStrategy: perUser, reason: 'Notify finance and operations channels.' },
    ],
    approvalPolicies: [
      {
        name: 'Review signatures and payment setup',
        description: 'Require approval before DocuSign or QuickBooks actions create obligations, vendor records, bills, or payment steps.',
        priority: 30,
        sources: ['sdk', 'mcp_tools', 'mcp_code', 'playground'],
        integrationAliases: ['docusign', 'quickbooks'],
        connectionStrategies: ['per_user'],
        endUserMode: 'end_user_present',
        decision: 'require_approval',
        riskMode: 'always',
        timeoutSeconds: 7200,
        approvalAccessMode: 'dashboard_and_hosted_link',
      },
      {
        name: 'Review external vendor emails',
        description: 'Require review before the agent sends onboarding emails to personal email providers.',
        priority: 45,
        sources: ['sdk', 'mcp_tools', 'mcp_code', 'playground'],
        integrationAliases: ['gmail'],
        connectionStrategies: ['per_user'],
        endUserMode: 'end_user_present',
        decision: 'require_approval',
        riskMode: 'rules',
        rules: { domainDenylist: ['gmail.com', 'yahoo.com', 'outlook.com'] },
        timeoutSeconds: 3600,
        approvalAccessMode: 'dashboard_and_hosted_link',
      },
    ],
    mcp: {
      name: 'Vendor Onboarding MCP',
      description: 'Code Mode MCP server for vendor onboarding and reviewed finance operations.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'support-ops-center',
    name: 'Support Ops Center',
    category: 'Support',
    summary: 'Help desk, chat, email, Slack, and knowledge-base tools for customer support agents.',
    description: 'A support workspace that can inspect issues, draft replies, and keep teams informed.',
    icon: 'headphones',
    accent: 'rose',
    tags: ['Support', 'Tickets', 'Knowledge'],
    audience: 'Support teams and customer-facing copilots',
    estimatedMinutes: 6,
    highlights: ['Ticket and conversation context', 'Knowledge-base updates', 'Escalation notifications'],
    integrations: [
      { integrationName: 'zendesk', alias: 'zendesk', displayName: 'Zendesk', connectionStrategy: perUser, reason: 'Work with tickets and customer support records.' },
      { integrationName: 'intercom', alias: 'intercom', displayName: 'Intercom', connectionStrategy: perUser, reason: 'Handle customer conversations and context.' },
      { integrationName: 'gmail', alias: 'gmail', displayName: 'Gmail', connectionStrategy: perUser, reason: 'Use email for support replies and follow-ups.' },
      { integrationName: 'slack', alias: 'slack', displayName: 'Slack', connectionStrategy: perUser, reason: 'Escalate incidents and notify teams.' },
      { integrationName: 'notion', alias: 'notion', displayName: 'Notion', connectionStrategy: perUser, reason: 'Read and update internal support knowledge.' },
    ],
    mcp: {
      name: 'Support MCP',
      description: 'Code Mode MCP server for support agents and customer operations.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'customer-escalation-desk',
    name: 'Customer Escalation Desk',
    category: 'Support',
    summary: 'Support, billing, knowledge, and team escalation tools with customer-facing approvals.',
    description: 'A support operations workspace for agents that draft replies, escalate issues, and prepare refund or billing actions with optional approval rules on sensitive tools.',
    icon: 'headphones',
    accent: 'blue',
    tags: ['Support', 'Human Gates', 'Refunds'],
    audience: 'Support leaders and customer-facing copilots that need review before external replies or billing changes',
    estimatedMinutes: 7,
    highlights: ['Optional review for customer-facing replies', 'Optional refund and billing review rule', 'End-user scoped help desk and email access'],
    integrations: [
      { integrationName: 'zendesk', alias: 'zendesk', displayName: 'Zendesk', connectionStrategy: perUser, reason: 'Review ticket context and draft support replies.' },
      { integrationName: 'intercom', alias: 'intercom', displayName: 'Intercom', connectionStrategy: perUser, reason: 'Work with customer conversations and account context.' },
      { integrationName: 'gmail', alias: 'gmail', displayName: 'Gmail', connectionStrategy: perUser, reason: 'Send customer follow-ups from the assigned user account.' },
      { integrationName: 'stripe', alias: 'stripe', displayName: 'Stripe', connectionStrategy: perUser, reason: 'Inspect subscription, invoice, and refund state.' },
      { integrationName: 'slack', alias: 'slack', displayName: 'Slack', connectionStrategy: perUser, reason: 'Escalate cases to support and engineering channels.' },
      { integrationName: 'notion', alias: 'notion', displayName: 'Notion', connectionStrategy: perUser, reason: 'Use support runbooks and write post-incident notes.' },
    ],
    approvalPolicies: [
      {
        name: 'Review customer-facing replies',
        description: 'Require approval before MCP, SDK, or Playground execution sends through help desk or email tools.',
        priority: 30,
        sources: ['sdk', 'mcp_tools', 'mcp_code', 'playground'],
        integrationAliases: ['zendesk', 'intercom', 'gmail'],
        connectionStrategies: ['per_user'],
        endUserMode: 'end_user_present',
        decision: 'require_approval',
        riskMode: 'always',
        timeoutSeconds: 3600,
        approvalAccessMode: 'dashboard_and_hosted_link',
      },
      {
        name: 'Review refunds and billing changes',
        description: 'Require approval when Stripe actions modify payments, refunds, invoices, or billing records.',
        priority: 40,
        sources: ['sdk', 'mcp_tools', 'mcp_code', 'playground'],
        integrationAliases: ['stripe'],
        connectionStrategies: ['per_user'],
        endUserMode: 'end_user_present',
        decision: 'require_approval',
        riskMode: 'rules',
        rules: {
          actionCategories: ['billing', 'payment', 'invoice', 'refund', 'update'],
        },
        timeoutSeconds: 7200,
        approvalAccessMode: 'dashboard_and_hosted_link',
      },
    ],
    mcp: {
      name: 'Customer Escalation MCP',
      description: 'Code Mode MCP server for support escalation and reviewed customer operations.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'marketing-growth-studio',
    name: 'Marketing Growth Studio',
    category: 'Marketing',
    summary: 'Campaign, CRM, spreadsheet, email, and team channels for marketing operations.',
    description: 'A workspace for agents that manage audience lists, campaign reporting, and launch coordination.',
    icon: 'megaphone',
    accent: 'violet',
    tags: ['Campaigns', 'Lifecycle', 'Reporting'],
    audience: 'Marketing and growth teams building campaign assistants',
    estimatedMinutes: 6,
    highlights: ['Lifecycle campaigns', 'CRM context', 'Spreadsheet reporting'],
    integrations: [
      { integrationName: 'mailchimp', alias: 'mailchimp', displayName: 'Mailchimp', connectionStrategy: perUser, reason: 'Manage campaigns and audience workflows.' },
      { integrationName: 'hubspot', alias: 'hubspot', displayName: 'HubSpot', connectionStrategy: perUser, reason: 'Use CRM and marketing contact context.' },
      { integrationName: 'google-sheets', alias: 'sheets', displayName: 'Google Sheets', connectionStrategy: perUser, reason: 'Track launches, lists, and campaign metrics.' },
      { integrationName: 'gmail', alias: 'gmail', displayName: 'Gmail', connectionStrategy: perUser, reason: 'Coordinate outreach and approvals.' },
      { integrationName: 'slack', alias: 'slack', displayName: 'Slack', connectionStrategy: perUser, reason: 'Post campaign status and handoff notes.' },
    ],
    mcp: {
      name: 'Marketing MCP',
      description: 'Code Mode MCP server for marketing and growth agents.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'data-ops-workbench',
    name: 'Data Ops Workbench',
    category: 'Operations',
    summary: 'Supabase, Airtable, Sheets, HTTP, and Filesystem for data workflows.',
    description: 'A flexible workspace for data cleanup, enrichment, import/export, and reporting agents.',
    icon: 'database',
    accent: 'teal',
    tags: ['Data', 'Import', 'Reporting'],
    audience: 'Data teams and operators building lightweight workflow agents',
    estimatedMinutes: 5,
    highlights: ['Structured sources', 'API enrichment', 'File-backed outputs'],
    integrations: [
      { integrationName: 'supabase', alias: 'supabase', displayName: 'Supabase', connectionStrategy: perUser, reason: 'Read and write application data through user-owned credentials.' },
      { integrationName: 'airtable', alias: 'airtable', displayName: 'Airtable', connectionStrategy: perUser, reason: 'Manage operational records and views.' },
      { integrationName: 'google-sheets', alias: 'sheets', displayName: 'Google Sheets', connectionStrategy: perUser, reason: 'Import, export, and reconcile spreadsheet data.' },
      { integrationName: 'http', alias: 'http', displayName: 'HTTP', connectionStrategy: perUser, reason: 'Call enrichment and internal APIs.' },
      { integrationName: 'storage', alias: 'files', displayName: 'Filesystem', connectionStrategy: perUser, reason: 'Store generated files and imported artifacts.' },
    ],
    mcp: {
      name: 'Data Ops MCP',
      description: 'Code Mode MCP server for data operations and reporting agents.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'ecommerce-operator',
    name: 'Ecommerce Operator',
    category: 'Operations',
    summary: 'Shopify, Stripe, email, spreadsheets, and Slack for commerce operations agents.',
    description: 'A commerce setup for agents that inspect orders, payments, customer messages, and reports.',
    icon: 'shopping-bag',
    accent: 'green',
    tags: ['Commerce', 'Orders', 'Payments'],
    audience: 'Ecommerce teams and commerce SaaS products',
    estimatedMinutes: 6,
    highlights: ['Store and payment context', 'Customer communication', 'Operational reporting'],
    integrations: [
      { integrationName: 'shopify', alias: 'shopify', displayName: 'Shopify', connectionStrategy: perUser, reason: 'Work with store, order, and customer data.' },
      { integrationName: 'stripe', alias: 'stripe', displayName: 'Stripe', connectionStrategy: perUser, reason: 'Inspect payment and billing state.' },
      { integrationName: 'gmail', alias: 'gmail', displayName: 'Gmail', connectionStrategy: perUser, reason: 'Handle customer and vendor email.' },
      { integrationName: 'google-sheets', alias: 'sheets', displayName: 'Google Sheets', connectionStrategy: perUser, reason: 'Build lightweight operations reports.' },
      { integrationName: 'slack', alias: 'slack', displayName: 'Slack', connectionStrategy: perUser, reason: 'Notify operations channels.' },
    ],
    mcp: {
      name: 'Ecommerce MCP',
      description: 'Code Mode MCP server for commerce operations agents.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'recruiting-pipeline',
    name: 'Recruiting Pipeline',
    category: 'Operations',
    summary: 'ATS, email, calendar, Slack, and Notion for recruiting and candidate workflows.',
    description: 'A recruiting workspace for agents that coordinate candidates, interviews, and hiring teams.',
    icon: 'users',
    accent: 'blue',
    tags: ['ATS', 'Hiring', 'Scheduling'],
    audience: 'Recruiting teams and HR operators',
    estimatedMinutes: 6,
    highlights: ['ATS records', 'Interview scheduling', 'Hiring-team updates'],
    integrations: [
      { integrationName: 'greenhouse', alias: 'greenhouse', displayName: 'Greenhouse', connectionStrategy: perUser, reason: 'Work with candidates, jobs, and hiring stages.' },
      { integrationName: 'lever', alias: 'lever', displayName: 'Lever', connectionStrategy: perUser, reason: 'Support teams using Lever for candidate tracking.' },
      { integrationName: 'gmail', alias: 'gmail', displayName: 'Gmail', connectionStrategy: perUser, reason: 'Coordinate candidate communication.' },
      { integrationName: 'google-calendar', alias: 'calendar', displayName: 'Google Calendar', connectionStrategy: perUser, reason: 'Schedule interviews and check availability.' },
      { integrationName: 'slack', alias: 'slack', displayName: 'Slack', connectionStrategy: perUser, reason: 'Notify hiring channels and interview panels.' },
      { integrationName: 'notion', alias: 'notion', displayName: 'Notion', connectionStrategy: perUser, reason: 'Maintain hiring notes and scorecard context.' },
    ],
    mcp: {
      name: 'Recruiting MCP',
      description: 'Code Mode MCP server for recruiting operations.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
  {
    id: 'product-ops-hub',
    name: 'Product Ops Hub',
    category: 'Operations',
    summary: 'Issues, code, docs, chat, and spreadsheets for product operations agents.',
    description: 'A workspace for agents that connect feedback, product decisions, implementation, and reporting.',
    icon: 'map',
    accent: 'amber',
    tags: ['Roadmap', 'Issues', 'Feedback'],
    audience: 'Product teams and customer-feedback workflows',
    estimatedMinutes: 6,
    highlights: ['Roadmap and issue systems', 'Engineering context', 'Reporting and launch tracking'],
    integrations: [
      { integrationName: 'jira-cloud', alias: 'jira', displayName: 'Jira Cloud', connectionStrategy: perUser, reason: 'Track product work in Jira.' },
      { integrationName: 'linear', alias: 'linear', displayName: 'Linear', connectionStrategy: perUser, reason: 'Track product and engineering issues.' },
      { integrationName: 'github', alias: 'github', displayName: 'GitHub', connectionStrategy: perUser, reason: 'Connect roadmap items to implementation context.' },
      { integrationName: 'slack', alias: 'slack', displayName: 'Slack', connectionStrategy: perUser, reason: 'Coordinate launches and product feedback.' },
      { integrationName: 'notion', alias: 'notion', displayName: 'Notion', connectionStrategy: perUser, reason: 'Maintain specs, research, and decisions.' },
      { integrationName: 'google-sheets', alias: 'sheets', displayName: 'Google Sheets', connectionStrategy: perUser, reason: 'Track launches, prioritization, and reporting.' },
    ],
    mcp: {
      name: 'Product Ops MCP',
      description: 'Code Mode MCP server for product operations agents.',
      mode: 'CODE',
      authMode: 'oauth',
      endUserAccess: 'restricted',
    },
  },
]

const TEMPLATE_DISPLAY_ORDER = [
  'weavz-agent-starter',
  'student-study-desk',
  'teacher-class-prep',
  'professor-office-desk',
  'research-workspace',
  'doctor-admin-desk',
  'employee-daily-desk',
  'utility-agent-kit',
  'founder-command-center',
  'engineering-agent',
  'support-ops-center',
  'marketing-growth-studio',
  'data-ops-workbench',
  'sales-crm-copilot',
  'finance-billing-desk',
  'tax-compliance-room',
  'ecommerce-operator',
  'recruiting-pipeline',
  'product-ops-hub',
  'human-gates-demo-desk',
  'vendor-onboarding-desk',
  'customer-escalation-desk',
] as const

const templateDisplayRank = new Map<string, number>(
  TEMPLATE_DISPLAY_ORDER.map((id, index) => [id, index]),
)

export function listSetupTemplates() {
  return [...SETUP_TEMPLATES].sort((a, b) => {
    const aRank = templateDisplayRank.get(a.id) ?? Number.MAX_SAFE_INTEGER
    const bRank = templateDisplayRank.get(b.id) ?? Number.MAX_SAFE_INTEGER
    return aRank - bRank
  }).map(withExamples)
}

export function getSetupTemplate(templateId: string) {
  const template = SETUP_TEMPLATES.find(template => template.id === templateId)
  return template ? withExamples(template) : null
}

function withExamples(template: SetupTemplate): SetupTemplate {
  return { ...template, examples: SETUP_TEMPLATE_EXAMPLES[template.id] ?? [] }
}
