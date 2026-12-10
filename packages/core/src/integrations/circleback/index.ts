import { createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

type CirclebackContext = {
  propsValue: JsonObject
  payload?: unknown
  webhookUrl?: string
  store?: {
    get(key: string): Promise<unknown>
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
  }
}

// Official Circleback docs checked 2026-06-21:
// https://support.circleback.ai/en/articles/11014015-export-meeting-data-with-webhooks
// https://circleback.ai/releases/webhook-integration-in-automations
// Circleback exposes meeting export through Automations webhooks; no public REST API was found.

function objectValue(value: unknown): JsonObject | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  return undefined
}

function payloadBody(context: CirclebackContext): JsonObject {
  const payload = objectValue(context.payload)
  return objectValue(payload?.body) ?? payload ?? {}
}

function stringField(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function nestedString(body: JsonObject, keys: string[]): string {
  let current: unknown = body
  for (const key of keys) {
    current = objectValue(current)?.[key]
  }
  return stringField(current)
}

function meetingId(body: JsonObject): string {
  return stringField(body.id)
    || stringField(body.meeting_id)
    || stringField(body.meetingId)
    || nestedString(body, ['meeting', 'id'])
    || stringField(body.url)
    || JSON.stringify(body).slice(0, 120)
}

function meetingTitle(body: JsonObject): string {
  return stringField(body.name)
    || stringField(body.title)
    || stringField(body.meeting_title)
    || stringField(body.meetingTitle)
    || nestedString(body, ['meeting', 'name'])
    || nestedString(body, ['meeting', 'title'])
}

function attendeeEmails(body: JsonObject): string[] {
  const attendees = Array.isArray(body.attendees) ? body.attendees : Array.isArray(objectValue(body.meeting)?.attendees) ? objectValue(body.meeting)!.attendees as unknown[] : []
  return attendees
    .map(attendee => objectValue(attendee)?.email)
    .filter((email): email is string => typeof email === 'string' && email.length > 0)
}

function meetingStartedAt(body: JsonObject): string {
  return stringField(body.createdAt)
    || stringField(body.started_at)
    || stringField(body.startTime)
    || stringField(body.start_time)
    || stringField(body.date)
    || nestedString(body, ['meeting', 'createdAt'])
    || nestedString(body, ['meeting', 'started_at'])
}

function dedupeKey(body: JsonObject): string {
  return `circleback:meeting:${meetingId(body)}:${meetingStartedAt(body)}`
}

function matchesFilters(body: JsonObject, props: { titleContains?: string; attendeeEmail?: string }) {
  if (props.titleContains && !meetingTitle(body).toLowerCase().includes(props.titleContains.toLowerCase())) return false
  if (props.attendeeEmail && !attendeeEmails(body).some(email => email.toLowerCase() === props.attendeeEmail!.toLowerCase())) return false
  return true
}

const meetingExportedTrigger = createTrigger({
  name: 'meeting_exported',
  displayName: 'Meeting Exported',
  description: 'Receive Circleback meeting export webhook payloads from a manually configured Circleback Automation. Raw body signature verification is not available in this trigger runtime.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    titleContains: Property.ShortText({ displayName: 'Title Contains', required: false }),
    attendeeEmail: Property.ShortText({ displayName: 'Attendee Email', required: false }),
    setupNote: Property.MarkDown({
      value: 'Create a Circleback Automation webhook and use this trigger URL as the destination. Circleback can include notes, action items, transcript, insights, recording, and metadata depending on the automation configuration.',
    }),
  },
  sampleData: {
    id: 'meeting_123',
    name: 'Customer discovery call',
    createdAt: '2026-06-21T12:00:00Z',
    attendees: [{ email: 'seller@example.com', name: 'Seller' }, { email: 'customer@example.com', name: 'Customer' }],
    notes: 'Customer wants a better onboarding workflow.',
    actionItems: [{ assignee: 'seller@example.com', text: 'Send pricing recap' }],
    transcript: [{ speaker: 'Customer', text: 'Can you support Salesforce?', timestamp: 49.15 }],
    insights: [{ insight: 'Asked about CRM support', speaker: 'Customer', timestamp: 49.15 }],
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const body = payloadBody(context as unknown as CirclebackContext)
    const props = context.propsValue as unknown as { titleContains?: string; attendeeEmail?: string }
    if (!matchesFilters(body, props)) return []
    return [{ ...body, _dedupe_key: dedupeKey(body) }]
  },
})

export const circleback = createPiece({
  displayName: 'Circleback',
  description: 'Meeting notes, transcript, action item, insight, and recording exports from Circleback Automations webhooks.',
  logoUrl: 'https://circleback.ai/favicon.ico',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.None(),
  actions: [],
  triggers: [meetingExportedTrigger],
})
