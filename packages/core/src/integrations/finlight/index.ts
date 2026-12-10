import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";
async function request(auth: unknown, path: string, body?: object) {
  const r = await fetch(`https://api.finlight.me/v2${path}`, {
    method: body ? "POST" : "GET",
    redirect: "manual",
    headers: {
      "X-API-KEY": secretTextValue(auth),
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!r.ok) throw new Error(`Finlight request failed (${r.status}).`);
  return r.json();
}
const sources = createAction({
  name: "list_sources",
  displayName: "List Sources",
  description: "List available news sources.",
  requireAuth: true,
  props: {},
  async run(c) {
    return request(c.auth, "/sources");
  },
});
const search = createAction({
  name: "search_articles",
  displayName: "Search Articles",
  description:
    "Search financial news; coverage and freshness depend on the connected plan.",
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: "Search Query", required: true }),
    page: Property.Number({ displayName: "Page", required: false }),
  },
  async run(c) {
    const p = c.propsValue.page ?? 1;
    if (!Number.isInteger(p) || p < 1 || p > 500)
      throw new Error("Page must be an integer between 1 and 500.");
    return request(c.auth, "/articles", {
      query: c.propsValue.query,
      page: p,
      pageSize: 20,
    });
  },
});
const article = createAction({
  name: "get_article",
  displayName: "Get Article by Link",
  description: "Retrieve an indexed article by its original URL.",
  requireAuth: true,
  props: {
    link: Property.ShortText({ displayName: "Article URL", required: true }),
  },
  async run(c) {
    const q = new URLSearchParams({ link: c.propsValue.link });
    return request(c.auth, `/articles/by-link?${q}`);
  },
});
export const finlight = createPiece({
  displayName: "Finlight",
  description: "Search financial news.",
  logoUrl: "https://weavz.io/integrations/finlight.svg",
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({ displayName: "API Key", required: true }),
  actions: [sources, search, article],
  triggers: [],
});
