import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";
async function request(auth: unknown, path: string) {
  const r = await fetch(`https://geocode.googleapis.com/v4/geocode/${path}`, {
    redirect: "manual",
    headers: {
      "X-Goog-Api-Key": secretTextValue(auth),
      Accept: "application/json",
    },
  });
  if (!r.ok) throw new Error(`Google Maps request failed (${r.status}).`);
  return r.json();
}
const forward = createAction({
  name: "geocode_address",
  displayName: "Geocode Address",
  description:
    "Find coordinates for an address; this is a billable Google Maps Platform request and data restrictions apply.",
  requireAuth: true,
  props: {
    address: Property.ShortText({ displayName: "Address", required: true }),
  },
  async run(c) {
    const v = c.propsValue.address.trim();
    if (!v || v === "." || v === ".." || v.length > 500)
      throw new Error("Provide a valid address.");
    return request(c.auth, `address/${encodeURIComponent(v)}`);
  },
});
const place = createAction({
  name: "geocode_place",
  displayName: "Geocode Place",
  description:
    "Find the address and coordinates for a Google Place ID; this request is billable.",
  requireAuth: true,
  props: {
    place_id: Property.ShortText({ displayName: "Place ID", required: true }),
  },
  async run(c) {
    const v = c.propsValue.place_id;
    if (!/^[A-Za-z0-9_-]{1,256}$/.test(v)) throw new Error("Invalid place ID.");
    return request(c.auth, `places/${v}`);
  },
});
export const googleMaps = createPiece({
  displayName: "Google Maps",
  description: "Geocode addresses and places.",
  logoUrl: "https://weavz.io/integrations/google-maps.svg",
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: "Google Maps Platform API Key",
    required: true,
  }),
  actions: [forward, place],
  triggers: [],
});
