import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";
async function request(auth: unknown, path: string, body: object) {
  const r = await fetch(`https://api.heyreach.io/api/public/${path}`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "X-API-KEY": secretTextValue(auth),
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`HeyReach request failed (${r.status}).`);
  const t = await r.text();
  return t ? JSON.parse(t) : { success: true };
}
const offset = Property.Number({ displayName: "Offset", required: false });
function page(v?: number) {
  const n = v ?? 0;
  if (!Number.isSafeInteger(n) || n < 0 || n > 1000000)
    throw new Error("Invalid offset.");
  return n;
}
const campaigns = createAction({
  name: "list_campaigns",
  displayName: "List Campaigns",
  description: "List campaigns with offset pagination.",
  requireAuth: true,
  props: { offset },
  async run(c) {
    return request(c.auth, "campaign/GetAll", {
      offset: page(c.propsValue.offset),
      keyword: "",
      statuses: [],
      accountIds: [],
      limit: 25,
    });
  },
});
const lists = createAction({
  name: "list_lead_lists",
  displayName: "List Lead Lists",
  description: "List lead lists with offset pagination.",
  requireAuth: true,
  props: { offset },
  async run(c) {
    return request(c.auth, "list/GetAll", {
      offset: page(c.propsValue.offset),
      keyword: "",
      listType: "USER_LIST",
      campaignIds: [],
      limit: 25,
    });
  },
});
const create = createAction({
  name: "create_list",
  displayName: "Create Empty List",
  description: "Create an empty lead or company list.",
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: "List Name", required: true }),
    type: Property.StaticDropdown({
      displayName: "List Type",
      required: true,
      options: {
        options: [
          { label: "Leads", value: "USER_LIST" },
          { label: "Companies", value: "COMPANY_LIST" },
        ],
      },
    }),
  },
  async run(c) {
    const p = c.propsValue;
    if (!["USER_LIST", "COMPANY_LIST"].includes(p.type))
      throw new Error("Invalid list type.");
    return request(c.auth, "list/CreateEmptyList", {
      name: p.name,
      type: p.type,
    });
  },
});
export const heyreach = createPiece({
  displayName: "HeyReach",
  description: "Browse outreach campaigns and manage lists.",
  logoUrl: "https://weavz.io/integrations/heyreach.svg",
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({ displayName: "API Key", required: true }),
  actions: [campaigns, lists, create],
  triggers: [],
});
