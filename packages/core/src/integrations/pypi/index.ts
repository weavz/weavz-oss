import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://pypi.org'

async function pypiRequest(path: string): Promise<JsonObject> {
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`PyPI API error (${response.status}): ${text || response.statusText}`)
  return data as JsonObject
}

function projectPath(project: string, version?: string): string {
  const encodedProject = encodeURIComponent(project)
  return version
    ? `/pypi/${encodedProject}/${encodeURIComponent(version)}/json`
    : `/pypi/${encodedProject}/json`
}

function releaseNames(data: JsonObject): string[] {
  const releases = data.releases
  if (!releases || typeof releases !== 'object' || Array.isArray(releases)) return []
  return Object.keys(releases as JsonObject)
}

function releaseEvents(data: JsonObject, names: string[]): JsonObject[] {
  const releases = data.releases as JsonObject | undefined
  return names.map((version) => ({
    project: (data.info as JsonObject | undefined)?.name,
    version,
    files: releases?.[version] ?? [],
    _triggerEvent: 'new_release',
  }))
}

const getProjectAction = createAction({
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Get PyPI project metadata, release list, files, ownership, and latest-release vulnerabilities.',
  requireAuth: false,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
  },
  async run(context) {
    const { project } = context.propsValue as { project: string }
    return pypiRequest(projectPath(project))
  },
})

const getReleaseAction = createAction({
  name: 'get_release',
  displayName: 'Get Release',
  description: 'Get PyPI metadata, distribution files, ownership, and known vulnerabilities for one project version.',
  requireAuth: false,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
    version: Property.ShortText({ displayName: 'Version', required: true }),
  },
  async run(context) {
    const { project, version } = context.propsValue as { project: string; version: string }
    return pypiRequest(projectPath(project, version))
  },
})

const listReleasesAction = createAction({
  name: 'list_releases',
  displayName: 'List Releases',
  description: 'List release version keys from PyPI project metadata.',
  requireAuth: false,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
  },
  async run(context) {
    const { project } = context.propsValue as { project: string }
    const data = await pypiRequest(projectPath(project))
    return { project, releases: releaseNames(data), lastSerial: data.last_serial }
  },
})

const getKnownVulnerabilitiesAction = createAction({
  name: 'get_known_vulnerabilities',
  displayName: 'Get Known Vulnerabilities',
  description: 'Return PyPI known vulnerabilities for the latest release or a specific project version.',
  requireAuth: false,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
    version: Property.ShortText({ displayName: 'Version', required: false }),
  },
  async run(context) {
    const { project, version } = context.propsValue as { project: string; version?: string }
    const data = await pypiRequest(projectPath(project, version))
    return {
      project,
      version: version ?? (data.info as JsonObject | undefined)?.version,
      vulnerabilities: data.vulnerabilities ?? [],
    }
  },
})

const newReleaseTrigger = createTrigger({
  name: 'new_release',
  displayName: 'New Release',
  description: 'Triggers when PyPI project metadata shows a new release version after polling is enabled.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
  },
  sampleData: { project: 'sampleproject', version: '4.0.0', files: [], _triggerEvent: 'new_release' },
  async onEnable(context) {
    const { project } = context.propsValue as { project: string }
    const data = await pypiRequest(projectPath(project))
    await context.store.put('knownReleases', releaseNames(data))
  },
  async onDisable(context) {
    await context.store.delete('knownReleases')
  },
  async run(context) {
    const { project } = context.propsValue as { project: string }
    const data = await pypiRequest(projectPath(project))
    const current = releaseNames(data)
    const known = ((await context.store.get('knownReleases')) as string[] | null) ?? []
    await context.store.put('knownReleases', current)
    return releaseEvents(data, current.filter((version) => !known.includes(version)))
  },
})

export const pypi = createPiece({
  displayName: 'PyPI',
  description: 'Python Package Index metadata, release files, ownership, and known vulnerability data.',
  logoUrl: 'https://weavz.io/integrations/pypi.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [getProjectAction, getReleaseAction, listReleasesAction, getKnownVulnerabilitiesAction],
  triggers: [newReleaseTrigger],
})
