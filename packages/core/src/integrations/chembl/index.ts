import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://www.ebi.ac.uk/chembl/api/data'

type QueryValue = string | number | boolean | undefined

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const number = Number(value ?? fallback)
  if (!Number.isFinite(number)) return fallback
  return Math.min(Math.max(Math.trunc(number), min), max)
}

function appendParams(params: URLSearchParams, values: Record<string, QueryValue>): void {
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') params.set(key, String(value))
  }
}

async function chemblGet(path: string, query: Record<string, QueryValue> = {}): Promise<unknown> {
  const params = new URLSearchParams()
  appendParams(params, query)
  const qs = params.toString()
  const response = await fetch(`${BASE_URL}${path}${qs ? `?${qs}` : ''}`, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'weavz-integration/1.0 (https://weavz.io)',
    },
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`ChEMBL API error (${response.status}): ${text}`)
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function pagination(props: { limit?: number; offset?: number }): Record<string, number> {
  return {
    limit: clampInt(props.limit, 20, 1, 100),
    offset: clampInt(props.offset, 0, 0, 10000000),
  }
}

const pageProps = {
  limit: Property.Number({ displayName: 'Limit', description: '1 to 100 records per call.', required: false, defaultValue: 20 }),
  offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
}

const getMoleculeAction = createAction({
  name: 'get_molecule',
  displayName: 'Get Molecule',
  description: 'Retrieve one ChEMBL molecule by ChEMBL ID, standard InChIKey, or supported molecule identifier.',
  requireAuth: false,
  props: {
    moleculeId: Property.ShortText({ displayName: 'Molecule ID', description: 'Example: CHEMBL25.', required: true }),
  },
  async run(context) {
    const { moleculeId } = context.propsValue as unknown as { moleculeId: string }
    return chemblGet(`/molecule/${encodeURIComponent(moleculeId)}.json`)
  },
})

const searchMoleculesAction = createAction({
  name: 'search_molecules',
  displayName: 'Search Molecules',
  description: 'Search ChEMBL molecules with common filters and paginated results.',
  requireAuth: false,
  props: {
    prefNameContains: Property.ShortText({ displayName: 'Preferred Name Contains', required: false }),
    chemblIds: Property.ShortText({ displayName: 'ChEMBL IDs CSV', description: 'Comma-separated molecule ChEMBL IDs.', required: false }),
    maxPhase: Property.Number({ displayName: 'Max Phase', description: 'Use 4 for approved drugs.', required: false }),
    fullMwtMin: Property.Number({ displayName: 'Minimum Molecular Weight', required: false }),
    fullMwtMax: Property.Number({ displayName: 'Maximum Molecular Weight', required: false }),
    orderBy: Property.ShortText({
      displayName: 'Order By',
      description: 'Optional ChEMBL order_by value such as molecule_properties__full_mwt.',
      required: false,
    }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      prefNameContains?: string
      chemblIds?: string
      maxPhase?: number
      fullMwtMin?: number
      fullMwtMax?: number
      orderBy?: string
      limit?: number
      offset?: number
    }
    return chemblGet('/molecule.json', {
      pref_name__icontains: props.prefNameContains,
      molecule_chembl_id__in: props.chemblIds,
      max_phase: props.maxPhase,
      molecule_properties__full_mwt__gte: props.fullMwtMin,
      molecule_properties__full_mwt__lte: props.fullMwtMax,
      order_by: props.orderBy,
      ...pagination(props),
    })
  },
})

const getTargetAction = createAction({
  name: 'get_target',
  displayName: 'Get Target',
  description: 'Retrieve one ChEMBL target by ChEMBL target ID.',
  requireAuth: false,
  props: {
    targetId: Property.ShortText({ displayName: 'Target ID', description: 'Example: CHEMBL240.', required: true }),
  },
  async run(context) {
    const { targetId } = context.propsValue as unknown as { targetId: string }
    return chemblGet(`/target/${encodeURIComponent(targetId)}.json`)
  },
})

const searchTargetsAction = createAction({
  name: 'search_targets',
  displayName: 'Search Targets',
  description: 'Search ChEMBL protein, complex, and family targets.',
  requireAuth: false,
  props: {
    prefNameContains: Property.ShortText({ displayName: 'Preferred Name Contains', required: false }),
    accession: Property.ShortText({ displayName: 'UniProt Accession', required: false }),
    targetType: Property.ShortText({ displayName: 'Target Type', description: 'Example: SINGLE PROTEIN.', required: false }),
    organism: Property.ShortText({ displayName: 'Organism Contains', description: 'Example: Homo sapiens.', required: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      prefNameContains?: string
      accession?: string
      targetType?: string
      organism?: string
      limit?: number
      offset?: number
    }
    return chemblGet('/target.json', {
      pref_name__icontains: props.prefNameContains,
      target_components__accession: props.accession,
      target_type: props.targetType,
      organism__icontains: props.organism,
      ...pagination(props),
    })
  },
})

const listActivitiesAction = createAction({
  name: 'list_activities',
  displayName: 'List Activities',
  description: 'List assay activity records by molecule, target, assay, and measurement filters.',
  requireAuth: false,
  props: {
    moleculeChemblId: Property.ShortText({ displayName: 'Molecule ChEMBL ID', required: false }),
    targetChemblId: Property.ShortText({ displayName: 'Target ChEMBL ID', required: false }),
    assayChemblId: Property.ShortText({ displayName: 'Assay ChEMBL ID', required: false }),
    standardType: Property.ShortText({ displayName: 'Standard Type', description: 'Example: IC50, Ki, EC50.', required: false }),
    standardUnits: Property.ShortText({ displayName: 'Standard Units', description: 'Example: nM.', required: false }),
    pchemblMin: Property.Number({ displayName: 'Minimum pChEMBL Value', required: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      moleculeChemblId?: string
      targetChemblId?: string
      assayChemblId?: string
      standardType?: string
      standardUnits?: string
      pchemblMin?: number
      limit?: number
      offset?: number
    }
    return chemblGet('/activity.json', {
      molecule_chembl_id: props.moleculeChemblId,
      target_chembl_id: props.targetChemblId,
      assay_chembl_id: props.assayChemblId,
      standard_type: props.standardType,
      standard_units: props.standardUnits,
      pchembl_value__gte: props.pchemblMin,
      ...pagination(props),
    })
  },
})

const similaritySearchAction = createAction({
  name: 'similarity_search',
  displayName: 'Similarity Search',
  description: 'Find molecules similar to a canonical SMILES string using ChEMBL similarity search.',
  requireAuth: false,
  props: {
    smiles: Property.LongText({ displayName: 'Canonical SMILES', required: true }),
    similarity: Property.Number({ displayName: 'Minimum Similarity', description: 'Similarity threshold from 40 to 100.', required: false, defaultValue: 70 }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as unknown as { smiles: string; similarity?: number; limit?: number; offset?: number }
    return chemblGet(
      `/similarity/${encodeURIComponent(props.smiles)}/${clampInt(props.similarity, 70, 40, 100)}.json`,
      pagination(props),
    )
  },
})

const getMechanismsAction = createAction({
  name: 'get_mechanisms',
  displayName: 'Get Mechanisms',
  description: 'List mechanism-of-action records by molecule or target.',
  requireAuth: false,
  props: {
    moleculeChemblId: Property.ShortText({ displayName: 'Molecule ChEMBL ID', required: false }),
    targetChemblId: Property.ShortText({ displayName: 'Target ChEMBL ID', required: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      moleculeChemblId?: string
      targetChemblId?: string
      limit?: number
      offset?: number
    }
    return chemblGet('/mechanism.json', {
      molecule_chembl_id: props.moleculeChemblId,
      target_chembl_id: props.targetChemblId,
      ...pagination(props),
    })
  },
})

export const chembl = createPiece({
  displayName: 'ChEMBL',
  description: 'Open bioactivity data for molecules, targets, assays, mechanisms, and drug discovery research.',
  logoUrl: 'https://www.ebi.ac.uk/chembl/',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [
    getMoleculeAction,
    searchMoleculesAction,
    getTargetAction,
    searchTargetsAction,
    listActivitiesAction,
    similaritySearchAction,
    getMechanismsAction,
  ],
  triggers: [],
})
