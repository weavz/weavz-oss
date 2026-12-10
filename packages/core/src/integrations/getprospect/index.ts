import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";
function id(v: string) {
  if (!/^[0-9a-f]{24}$/i.test(v))
    throw new Error("List ID must contain 24 hexadecimal characters.");
  return v;
}
async function request(
  auth: unknown,
  path: string,
  method = "GET",
  body?: object,
) {
  const r = await fetch(`https://api.getprospect.com/v2${path}`, {
    method,
    redirect: "manual",
    headers: {
      "x-api-key": secretTextValue(auth),
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!r.ok) throw new Error(`GetProspect request failed (${r.status}).`);
  const result = (await r.json()) as { success?: boolean };
  if (result.success === false)
    throw new Error("GetProspect request was not successful.");
  return result;
}
const listId = Property.ShortText({ displayName: "List ID", required: true });
const name = Property.ShortText({ displayName: "Name", required: true });
const lists = createAction({
  name: "list_lists",
  displayName: "List Lists",
  description: "List the first page of workspace lists.",
  requireAuth: true,
  props: {},
  async run(c) {
    return request(c.auth, "/lists");
  },
});
const create = createAction({
  name: "create_list",
  displayName: "Create List",
  description: "Create an empty people or company list in the workspace.",
  requireAuth: true,
  props: {
    name,
    type: Property.StaticDropdown({
      displayName: "List Type",
      required: true,
      options: {
        options: [
          { label: "People", value: "people" },
          { label: "Companies", value: "companies" },
        ],
      },
    }),
  },
  async run(c) {
    const p = c.propsValue;
    if (!["people", "companies"].includes(p.type))
      throw new Error("Invalid list type.");
    return request(c.auth, "/lists", "POST", { name: p.name, type: p.type });
  },
});
const rename = createAction({
  name: "rename_list",
  displayName: "Rename List",
  description: "Rename a workspace list.",
  requireAuth: true,
  props: { list_id: listId, name },
  async run(c) {
    return request(c.auth, `/lists/${id(c.propsValue.list_id)}`, "PATCH", {
      name: c.propsValue.name,
    });
  },
});
const searchPeople = createAction({
  name: "search_people",
  displayName: "Search People",
  description:
    "Search people using GetProspect v2 filters. Results and their use are subject to provider terms.",
  requireAuth: true,
  props: {
    filters: Property.Json({ displayName: "Search Filters", required: true }),
  },
  async run(c) {
    const filters = c.propsValue.filters;
    if (!filters || typeof filters !== "object" || Array.isArray(filters))
      throw new Error("Filters must be an object.");
    return request(c.auth, "/people/search", "POST", { filters, per_page: 25 });
  },
});
export const getprospect = createPiece({
  displayName: "GetProspect",
  description: "Manage workspace lists.",
  logoUrl: "https://weavz.io/integrations/getprospect.svg",
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({ displayName: "API Key", required: true }),
  actions: [lists, create, rename, searchPeople],
  triggers: [],
});
