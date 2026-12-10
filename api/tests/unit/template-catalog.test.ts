import { describe, expect, it } from 'vitest'
import { listSetupTemplates } from '../../src/lib/templates/definitions'
import { matchesTemplateSearch, templateCatalogSearch } from '../../../dashboard/src/lib/template-catalog'

describe('template task discovery', () => {
  it('finds tasks across words, app aliases and prompts rather than requiring one exact phrase', () => {
    const templates = listSetupTemplates()
    const find = (search: string) => templates.filter(template => matchesTemplateSearch(template, search)).map(template => template.id)
    expect(find('GMAIL   calendar')).toContain('weavz-agent-starter')
    expect(find('triage github')).toContain('engineering-agent')
    expect(find('discrepancy')).toContain('data-ops-workbench')
    expect(find('semantic scholar citations')).toContain('research-workspace')
    expect(find('unexpected-app-not-in-catalog')).toEqual([])
    expect(find('   ')).toHaveLength(templates.length)
  })

  it('keeps preview links and unrelated URL context while changing catalog filters', () => {
    const query = templateCatalogSearch('?template=engineering-agent&intent=setup&workspaceId=workspace', {
      search: 'github triage', category: 'Engineering', safety: 'human-gates',
    })
    const params = new URLSearchParams(query)
    expect(params.get('template')).toBe('engineering-agent')
    expect(params.get('intent')).toBe('setup')
    expect(params.get('workspaceId')).toBe('workspace')
    expect(params.get('q')).toBe('github triage')
    expect(params.get('category')).toBe('Engineering')
    expect(params.get('safety')).toBe('human-gates')
  })

  it('clears only catalog defaults or an explicitly closed preview', () => {
    const current = '?q=test&category=Engineering&safety=human-gates&template=engineering-agent&intent=setup&workspaceId=workspace'
    const cleared = new URLSearchParams(templateCatalogSearch(current, { search: '', category: 'All', safety: 'all' }))
    expect(cleared.has('q')).toBe(false)
    expect(cleared.has('category')).toBe(false)
    expect(cleared.has('safety')).toBe(false)
    expect(cleared.get('template')).toBe('engineering-agent')
    const closed = new URLSearchParams(templateCatalogSearch(`?${cleared}`, { templateId: null }))
    expect(closed.has('template')).toBe(false)
    expect(closed.has('intent')).toBe(false)
    expect(closed.get('workspaceId')).toBe('workspace')
  })
})
