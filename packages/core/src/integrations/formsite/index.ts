import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";
const server = Property.ShortText({
  displayName: "Server",
  description:
    "The server prefix shown in your form API URL, for example fs18.",
  required: true,
});
const user = Property.ShortText({
  displayName: "User Directory",
  required: true,
});
const form = Property.ShortText({
  displayName: "Form Directory",
  required: true,
});
function segment(v: string) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(v))
    throw new Error("Invalid Formsite directory.");
  return v;
}
function host(v: string) {
  if (!/^fs[0-9]{1,4}$/i.test(v))
    throw new Error("Server must be an fs-number Formsite server prefix.");
  return v.toLowerCase();
}
async function request(auth: unknown, srv: string, dir: string, path: string, includePagination = false) {
  const r = await fetch(
    `https://${host(srv)}.formsite.com/api/v2/${segment(dir)}/forms${path}`,
    {
      redirect: "manual",
      headers: {
        Authorization: `bearer ${secretTextValue(auth)}`,
        Accept: "application/json",
      },
    },
  );
  if (!r.ok) throw new Error(`Formsite request failed (${r.status}).`);
  const data = await r.json();
  if (!includePagination || !data || typeof data !== "object" || Array.isArray(data)) return data;
  const pagination: Record<string, number> = {};
  for (const [header, key] of [["Pagination-Limit", "limit"], ["Pagination-Page-Current", "page"], ["Pagination-Page-Last", "lastPage"]] as const) {
    const raw = r.headers.get(header);
    if (raw && /^\d+$/.test(raw) && Number.isSafeInteger(Number(raw))) pagination[key] = Number(raw);
  }
  return Object.keys(pagination).length ? { ...data, pagination } : data;
}
const list = createAction({
  name: "list_forms",
  displayName: "List Forms",
  description: "List forms in the selected account directory.",
  requireAuth: true,
  props: { server, user_directory: user },
  async run(c) {
    return request(
      c.auth,
      c.propsValue.server,
      c.propsValue.user_directory,
      "",
    );
  },
});
const get = createAction({
  name: "get_form",
  displayName: "Get Form",
  description: "Retrieve form details.",
  requireAuth: true,
  props: { server, user_directory: user, form_directory: form },
  async run(c) {
    return request(
      c.auth,
      c.propsValue.server,
      c.propsValue.user_directory,
      `/${segment(c.propsValue.form_directory)}`,
    );
  },
});
const items = createAction({
  name: "get_form_items",
  displayName: "Get Form Items",
  description: "Retrieve the items for a form.",
  requireAuth: true,
  props: { server, user_directory: user, form_directory: form },
  async run(c) {
    return request(
      c.auth,
      c.propsValue.server,
      c.propsValue.user_directory,
      `/${segment(c.propsValue.form_directory)}/items`,
    );
  },
});
const results = createAction({
  name: "get_form_results",
  displayName: "Get Form Results",
  description:
    "Retrieve one page of form results, which may contain personal information.",
  requireAuth: true,
  props: {
    server,
    user_directory: user,
    form_directory: form,
    page: Property.Number({ displayName: "Page", required: false }),
  },
  async run(c) {
    const p = c.propsValue.page ?? 1;
    if (!Number.isInteger(p) || p < 1 || p > 1000000)
      throw new Error("Page must be a positive integer.");
    return request(
      c.auth,
      c.propsValue.server,
      c.propsValue.user_directory,
      `/${segment(c.propsValue.form_directory)}/results?${new URLSearchParams({ page: String(p), limit: "100" })}`,
      true,
    );
  },
});
export const formsite = createPiece({
  displayName: "Formsite",
  description: "Read forms and form results.",
  logoUrl: "https://weavz.io/integrations/formsite.svg",
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({ displayName: "Access Token", required: true }),
  actions: [list, get, items, results],
  triggers: [],
});
