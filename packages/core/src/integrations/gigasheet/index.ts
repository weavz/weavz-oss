import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";
function id(v: string) {
  if (!/^[a-f0-9_]{1,128}$/.test(v))
    throw new Error("Invalid Gigasheet handle.");
  return v;
}
function obj(v: unknown) {
  if (!v || typeof v !== "object" || Array.isArray(v))
    throw new Error("Filter model must be an object.");
  return v;
}
const unknownExport = { status: 'unknown', message: 'The export may have been queued. Check Gigasheet before retrying.' } as const;
async function request(auth: unknown, path: string, body?: object, isExport = false) {
  const key = secretTextValue(auth);
  let r: Response;
  try {
    r = await fetch(`https://api.gigasheet.com${path}`, {
      method: body ? 'POST' : 'GET', redirect: 'manual',
      headers: { 'X-GIGASHEET-TOKEN': key, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch { if (isExport) return unknownExport; throw new Error('Gigasheet request failed.'); }
  if (isExport && r.status >= 500) return unknownExport;
  if (!r.ok) throw new Error(`Gigasheet request failed (${r.status}).`);
  try { return await r.json(); } catch { if (isExport) return unknownExport; throw new Error('Unexpected Gigasheet response.'); }
}
const handle = Property.ShortText({
  displayName: "Sheet Handle",
  required: true,
});
const filter = Property.Json({
  displayName: "Filter Model",
  description: 'Gigasheet filter model, for example {"_cnf_":[]}.',
  required: true,
});
const status = createAction({
  name: "get_dataset_status",
  displayName: "Get Dataset Status",
  description: "Get processing status of a sheet or export.",
  requireAuth: true,
  props: { handle },
  async run(c) {
    const d = (await request(
      c.auth,
      `/dataset/${id(c.propsValue.handle)}`,
    )) as Record<string, unknown>;
    if (typeof d.Status !== "string")
      throw new Error("Gigasheet did not return a status.");
    return { status: d.Status };
  },
});
const rows = createAction({
  name: "filter_rows",
  displayName: "Filter Rows",
  description:
    "Return up to 100 rows matching the supplied filter model. API usage may incur charges.",
  requireAuth: true,
  props: {
    handle,
    filter_model: filter,
    start_row: Property.Number({ displayName: "Start Row", required: false }),
  },
  async run(c) {
    const start = c.propsValue.start_row ?? 0;
    if (!Number.isSafeInteger(start) || start < 0 || start > 100000000)
      throw new Error("Start row must be a nonnegative integer.");
    return request(c.auth, `/file/${id(c.propsValue.handle)}/filter`, {
      startRow: start,
      endRow: start + 100,
      filterModel: obj(c.propsValue.filter_model),
    });
  },
});
const exportAction = createAction({
  name: "create_export",
  displayName: "Create Export",
  description:
    "Queue a filtered export in Gigasheet; export usage may incur charges.",
  requireAuth: true,
  props: { handle, filter_model: filter },
  async run(c) {
    const data = (await request(
      c.auth,
      `/dataset/${id(c.propsValue.handle)}/export`,
      { gridState: { filterModel: obj(c.propsValue.filter_model) }, skipNotification: true },
      true,
    )) as Record<string, unknown>;
    if (
      typeof data.handle !== "string" ||
      !/^[a-f0-9_]{1,128}$/.test(data.handle)
    )
      return unknownExport;
    return { handle: data.handle };
  },
});
export const gigasheet = createPiece({
  displayName: "Gigasheet",
  description: "Filter sheets and queue exports.",
  logoUrl: "https://weavz.io/integrations/gigasheet.svg",
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({ displayName: "API Key", required: true }),
  actions: [status, rows, exportAction],
  triggers: [],
});
