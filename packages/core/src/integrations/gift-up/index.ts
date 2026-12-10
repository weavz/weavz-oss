import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";
function id(v: string) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
  )
    throw new Error("Group ID must be a UUID.");
  return v;
}
async function request(
  auth: unknown,
  path: string,
  method = "GET",
  body?: unknown,
) {
  const r = await fetch(`https://api.giftup.app${path}`, {
    method,
    redirect: "manual",
    headers: {
      Authorization: `Bearer ${secretTextValue(auth)}`,
      Accept: "application/json",
      ...(body
        ? {
            "Content-Type":
              method === "PATCH"
                ? "application/json-patch+json"
                : "application/json",
          }
        : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!r.ok) throw new Error(`Gift Up request failed (${r.status}).`);
  const t = await r.text();
  return t ? JSON.parse(t) : { success: true };
}
const groupId = Property.ShortText({ displayName: "Group ID", required: true });
const name = Property.ShortText({ displayName: "Name", required: true });
const company = createAction({
  name: "get_company",
  displayName: "Get Company",
  description: "Get the connected company details.",
  requireAuth: true,
  props: {},
  async run(c) {
    return request(c.auth, "/company");
  },
});
const locations = createAction({
  name: "list_locations",
  displayName: "List Locations",
  description: "List locations in the connected account.",
  requireAuth: true,
  props: {},
  async run(c) {
    return request(c.auth, "/locations");
  },
});
const groups = createAction({
  name: "list_groups",
  displayName: "List Item Groups",
  description: "List checkout item groups.",
  requireAuth: true,
  props: {},
  async run(c) {
    return request(c.auth, "/groups");
  },
});
const create = createAction({
  name: "create_group",
  displayName: "Create Item Group",
  description: "Create an item group shown in checkout.",
  requireAuth: true,
  props: { name },
  async run(c) {
    return request(c.auth, "/groups", "POST", { name: c.propsValue.name });
  },
});
const rename = createAction({
  name: "rename_group",
  displayName: "Rename Item Group",
  description: "Rename a checkout item group.",
  requireAuth: true,
  props: { group_id: groupId, name },
  async run(c) {
    return request(c.auth, `/groups/${id(c.propsValue.group_id)}`, "PATCH", [
      { op: "replace", path: "/name", value: c.propsValue.name },
    ]);
  },
});
export const giftUp = createPiece({
  displayName: "Gift Up",
  description: "Manage checkout item groups.",
  logoUrl: "https://weavz.io/integrations/gift-up.svg",
  authors: [],
  categories: [PieceCategory.ACCOUNTING],
  auth: PieceAuth.SecretText({ displayName: "API Key", required: true }),
  actions: [company, locations, groups, create, rename],
  triggers: [],
});
