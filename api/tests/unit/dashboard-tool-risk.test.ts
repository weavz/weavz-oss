import { describe, expect, it } from 'vitest'
import { toolEffectNote, toolGroup } from '../../../dashboard/src/lib/tool-risk'

describe('reviewed tool effects', () => {
  it('distinguishes reading, sending, and permanent deletion in Gmail', () => {
    expect(toolGroup('gmail', 'list_labels')).toBe('Read')
    expect(toolGroup('gmail', 'send_email')).toBe('Write')
    expect(toolGroup('gmail', 'update_draft')).toBe('Destructive')
    expect(toolGroup('gmail', 'delete_message')).toBe('Destructive')
  })
  it('does not infer effects from a tool name or another integration', () => {
    expect(toolGroup('gmail', 'custom_api_call')).toBe('Unclassified')
    expect(toolGroup('other', 'delete_message')).toBe('Unclassified')
    expect(toolGroup('gmail', 'delete_future_action')).toBe('Unclassified')
    expect(toolGroup('gmail', 'toString')).toBe('Unclassified')
    expect(toolGroup('toString', 'delete_message')).toBe('Unclassified')
    expect(toolGroup('slack', 'custom_api_call')).toBe('Unclassified')
    expect(toolGroup('google-drive', 'custom_api_call')).toBe('Unclassified')
  })
  it('classifies reviewed Drive and Slack operations by their actual effects', () => {
    expect(toolGroup('google-drive', 'search_files')).toBe('Read')
    expect(toolGroup('google-drive', 'share_file')).toBe('Write')
    expect(toolGroup('google-drive', 'delete_file')).toBe('Destructive')
    expect(toolGroup('slack', 'get_channel_history')).toBe('Read')
    expect(toolGroup('slack', 'send_direct_message')).toBe('Write')
    expect(toolGroup('slack', 'update_message')).toBe('Destructive')
    expect(toolGroup('slack', 'delete_message')).toBe('Destructive')
  })
  it('distinguishes Calendar reads, event creation, replacement and deletion', () => {
    for (const action of ['list_calendars', 'list_events', 'get_event']) expect(toolGroup('google-calendar', action)).toBe('Read')
    expect(toolGroup('google-calendar', 'create_event')).toBe('Write')
    expect(toolEffectNote('google-calendar', 'create_event')).toContain('attendees')
    for (const action of ['update_event', 'delete_event']) {
      expect(toolGroup('google-calendar', action)).toBe('Destructive')
      expect(toolEffectNote('google-calendar', action)).toBeTruthy()
    }
    expect(toolGroup('google-calendar', 'custom_api_call')).toBe('Unclassified')
    expect(toolEffectNote('other', 'create_event')).toBeUndefined()
  })
  it('distinguishes file reads, writes and deletes without classifying access links as reads', () => {
    expect(toolGroup('storage', 'read_file')).toBe('Read')
    expect(toolGroup('storage', 'list_files')).toBe('Read')
    expect(toolGroup('storage', 'write_file')).toBe('Destructive')
    expect(toolGroup('storage', 'delete_file')).toBe('Destructive')
    expect(toolGroup('storage', 'get_download_url')).toBe('Unclassified')
  })
  it('accounts for overwrites and removals in account-free State KV', () => {
    expect(toolGroup('kv-store', 'get')).toBe('Read')
    expect(toolGroup('kv-store', 'put')).toBe('Destructive')
    expect(toolGroup('kv-store', 'add_to_list')).toBe('Destructive')
    expect(toolGroup('kv-store', 'remove_from_list')).toBe('Destructive')
    expect(toolGroup('kv-store', 'delete')).toBe('Destructive')
    expect(toolGroup('kv-store', 'new_action')).toBe('Unclassified')
  })
  it('classifies reviewed GitHub actions while leaving other actions unknown', () => {
    expect(toolGroup('github', 'get_file_contents')).toBe('Read')
    expect(toolGroup('github', 'create_issue')).toBe('Write')
    expect(toolGroup('github', 'create_branch')).toBe('Write')
    expect(toolGroup('github', 'create_or_update_file')).toBe('Destructive')
    expect(toolGroup('github', 'delete_branch')).toBe('Destructive')
    expect(toolGroup('github', 'create_repository')).toBe('Unclassified')
    expect(toolGroup('github', 'custom_api_call')).toBe('Unclassified')
  })
})
