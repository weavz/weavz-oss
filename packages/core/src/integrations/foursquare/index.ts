import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";
function id(v: string) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(v)) throw new Error("Invalid place ID.");
  return v;
}
async function request(auth: unknown, path: string) {
  const r = await fetch(`https://places-api.foursquare.com${path}`, {
    redirect: "manual",
    headers: {
      Authorization: `Bearer ${secretTextValue(auth)}`,
      "X-Places-Api-Version": "2025-06-17",
      Accept: "application/json",
    },
  });
  if (!r.ok) throw new Error(`Foursquare request failed (${r.status}).`);
  return r.json();
}
const place = Property.ShortText({ displayName: "Place ID", required: true });
const search = createAction({
  name: "search_places",
  displayName: "Search Places",
  description:
    "Search places near a locality. Place data is subject to Foursquare use and attribution terms.",
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: "Search Query", required: true }),
    near: Property.ShortText({ displayName: "Locality", required: true }),
  },
  async run(c) {
    const q = new URLSearchParams({
      query: c.propsValue.query,
      near: c.propsValue.near,
      limit: "10",
    });
    return request(c.auth, `/places/search?${q}`);
  },
});
const get = createAction({
  name: "get_place",
  displayName: "Get Place",
  description:
    "Get place details. Place data is subject to Foursquare use and attribution terms.",
  requireAuth: true,
  props: { place_id: place },
  async run(c) {
    return request(c.auth, `/places/${id(c.propsValue.place_id)}`);
  },
});
const photos = createAction({
  name: "get_place_photos",
  displayName: "Get Place Photos",
  description:
    "Get photos for a place; use is subject to Foursquare and content-owner terms.",
  requireAuth: true,
  props: { place_id: place },
  async run(c) {
    return request(c.auth, `/places/${id(c.propsValue.place_id)}/photos`);
  },
});
const tips = createAction({
  name: "get_place_tips",
  displayName: "Get Place Tips",
  description:
    "Get tips for a place; use is subject to Foursquare and content-owner terms.",
  requireAuth: true,
  props: { place_id: place },
  async run(c) {
    return request(c.auth, `/places/${id(c.propsValue.place_id)}/tips`);
  },
});
export const foursquare = createPiece({
  displayName: "Foursquare",
  description: "Search and retrieve place information.",
  logoUrl: "https://weavz.io/integrations/foursquare.svg",
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: "Places Service API Key",
    required: true,
  }),
  actions: [search, get, photos, tips],
  triggers: [],
});
