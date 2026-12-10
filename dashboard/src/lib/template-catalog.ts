import type { SetupTemplate } from './api'

export function matchesTemplateSearch(template: SetupTemplate, search: string) {
  const terms = search.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return true
  const text = [
    template.name,
    template.summary,
    template.description,
    template.category,
    template.audience,
    ...template.tags,
    ...template.integrations.flatMap(integration => [integration.displayName, integration.integrationName, integration.reason]),
    ...(template.examples ?? []).flatMap(example => [example.title, example.prompt, example.outcome]),
    ...(template.approvalPolicies ?? []).flatMap(policy => [policy.name, policy.description, ...policy.sources]),
  ].join(' ').toLocaleLowerCase()
  return terms.every(term => text.includes(term))
}

export function templateCatalogSearch(
  current: string,
  values: { search?: string; category?: string; safety?: string; templateId?: string | null },
) {
  const params = new URLSearchParams(current)
  for (const [key, value] of [
    ['q', values.search],
    ['category', values.category],
    ['safety', values.safety],
  ] as const) {
    if (value === undefined) continue
    if (!value || value === 'All' || value === 'all') params.delete(key)
    else params.set(key, value)
  }
  if (values.templateId !== undefined) {
    if (values.templateId) params.set('template', values.templateId)
    else {
      params.delete('template')
      if (params.get('intent') === 'setup') params.delete('intent')
    }
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}
