import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";
function datasetId(v: string) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
  )
    throw new Error("Dataset ID must be a UUID.");
  return v;
}
async function request(
  auth: unknown,
  path: string,
  method = "GET",
  body?: object,
) {
  const r = await fetch(`https://api.faraday.ai/v1${path}`, {
    method,
    redirect: "manual",
    headers: {
      Authorization: `Bearer ${secretTextValue(auth)}`,
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!r.ok) throw new Error(`Faraday request failed (${r.status}).`);
  const t = await r.text();
  return t ? JSON.parse(t) : { success: true };
}
const prop = Property.ShortText({ displayName: "Dataset ID", required: true });
const list = createAction({
  name: "list_datasets",
  displayName: "List Datasets",
  description: "List datasets in the account.",
  requireAuth: true,
  props: {},
  async run(c) {
    return request(c.auth, "/datasets");
  },
});
const get = createAction({
  name: "get_dataset",
  displayName: "Get Dataset",
  description: "Get a dataset by ID.",
  requireAuth: true,
  props: { dataset_id: prop },
  async run(c) {
    return request(c.auth, `/datasets/${datasetId(c.propsValue.dataset_id)}`);
  },
});
const archive = createAction({
  name: "archive_dataset",
  displayName: "Archive Dataset",
  description:
    "Archive a dataset without cascading to dependent resources; the provider may reject it when dependencies exist.",
  requireAuth: true,
  props: { dataset_id: prop },
  async run(c) {
    return request(
      c.auth,
      `/datasets/${datasetId(c.propsValue.dataset_id)}/archive`,
      "POST",
      { cascade_to: [], cascade_to_all: false },
    );
  },
});
const unarchive = createAction({
  name: "unarchive_dataset",
  displayName: "Unarchive Dataset",
  description: "Unarchive a dataset without cascading to related resources.",
  requireAuth: true,
  props: { dataset_id: prop },
  async run(c) {
    return request(
      c.auth,
      `/datasets/${datasetId(c.propsValue.dataset_id)}/unarchive`,
      "POST",
      { cascade_to: [], cascade_to_all: false },
    );
  },
});
export const faraday = createPiece({
  displayName: "Faraday",
  description: "Manage Faraday datasets.",
  logoUrl: "https://weavz.io/integrations/faraday.svg",
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({ displayName: "API Key", required: true }),
  actions: [list, get, archive, unarchive],
  triggers: [],
});
