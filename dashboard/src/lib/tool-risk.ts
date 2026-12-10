// Reviewed against the integration action definitions. Unreviewed tools stay unclassified.
// Destructive includes actions that may replace existing user-authored content.
const GMAIL_RISK: Record<string, 'Read' | 'Write' | 'Destructive'> = {
  list_messages: 'Read', get_message: 'Read', get_attachment: 'Read', list_threads: 'Read', get_thread: 'Read', list_labels: 'Read', get_label: 'Read', list_drafts: 'Read', get_draft: 'Read', get_profile: 'Read', list_history: 'Read', list_send_as_aliases: 'Read', get_send_as_alias: 'Read', get_contacts: 'Read', get_people: 'Read', search_people: 'Read',
  send_email: 'Write', reply_to_email: 'Write', forward_email: 'Write', modify_labels: 'Write', batch_modify_messages: 'Write', trash_message: 'Write', untrash_message: 'Write', modify_thread_labels: 'Write', trash_thread: 'Write', untrash_thread: 'Write', add_label: 'Write', remove_label: 'Write', create_label: 'Write', patch_label: 'Write', update_label: 'Write', create_draft: 'Write', send_draft: 'Write',
  batch_delete_messages: 'Destructive', delete_message: 'Destructive', delete_thread: 'Destructive', delete_label: 'Destructive', delete_draft: 'Destructive', update_draft: 'Destructive',
}
const DRIVE_RISK: Record<string, 'Read' | 'Write' | 'Destructive'> = {
  list_files: 'Read', get_file: 'Read', search_files: 'Read',
  upload_file: 'Write', create_folder: 'Write', share_file: 'Write',
  delete_file: 'Destructive',
}
const SLACK_RISK: Record<string, 'Read' | 'Write' | 'Destructive'> = {
  get_message: 'Read', get_channel_history: 'Read', get_thread_replies: 'Read',
  send_channel_message: 'Write', send_direct_message: 'Write',
  delete_message: 'Destructive', update_message: 'Destructive',
}
const CALENDAR_RISK: Record<string, 'Read' | 'Write' | 'Destructive'> = {
  list_calendars: 'Read', list_events: 'Read', get_event: 'Read',
  create_event: 'Write', update_event: 'Destructive', delete_event: 'Destructive',
}
const GITHUB_RISK: Record<string, 'Read' | 'Write' | 'Destructive'> = {
  get_repository: 'Read', search_repositories: 'Read', list_commits: 'Read', list_branches: 'Read',
  get_file_contents: 'Read', get_issue: 'Read',
  create_branch: 'Write', create_issue: 'Write',
  // Updating a file replaces its previous content; deleting a branch removes its ref.
  create_or_update_file: 'Destructive', delete_branch: 'Destructive',
}
const STORAGE_RISK: Record<string, 'Read' | 'Write' | 'Destructive'> = {
  read_file: 'Read', list_files: 'Read', write_file: 'Destructive', delete_file: 'Destructive',
}
const STATE_KV_RISK: Record<string, 'Read' | 'Write' | 'Destructive'> = {
  get: 'Read',
  // Put replaces an existing value; add_to_list replaces a non-list value.
  put: 'Destructive', add_to_list: 'Destructive', remove_from_list: 'Destructive', delete: 'Destructive',
}
const REVIEWED: Record<string, Record<string, 'Read' | 'Write' | 'Destructive'>> = {
  gmail: GMAIL_RISK, 'google-drive': DRIVE_RISK, 'google-calendar': CALENDAR_RISK, slack: SLACK_RISK, github: GITHUB_RISK, storage: STORAGE_RISK, 'kv-store': STATE_KV_RISK,
}
export const GROUPS = ['Read', 'Write', 'Destructive', 'Unclassified'] as const
export type ToolGroup = typeof GROUPS[number]
export function toolGroup(integration: string, actionName: string): ToolGroup {
  if (!Object.hasOwn(REVIEWED, integration)) return 'Unclassified'
  const actions = REVIEWED[integration]
  return Object.hasOwn(actions, actionName) ? actions[actionName] : 'Unclassified'
}

export function toolEffectNote(integration: string, actionName: string): string | undefined {
  if (integration !== 'google-calendar') return undefined
  if (actionName === 'create_event') return 'Can add attendees to the new event.'
  if (actionName === 'update_event') return 'Can replace an event’s title, description, location or time.'
  if (actionName === 'delete_event') return 'Deletes the selected calendar event.'
  return undefined
}
