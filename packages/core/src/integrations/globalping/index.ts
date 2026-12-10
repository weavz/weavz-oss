import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";
async function request(auth: unknown, path: string, body?: object) {
  const r = await fetch(`https://api.globalping.io/v1${path}`, {
    method: body ? "POST" : "GET",
    redirect: "manual",
    headers: {
      Authorization: `Bearer ${secretTextValue(auth)}`,
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!r.ok) throw new Error(`Globalping request failed (${r.status}).`);
  return r.json();
}
const ping = createAction({
  name: "create_ping",
  displayName: "Create Ping Measurement",
  description:
    "Run a ping from up to five public probes. Measurement targets and results may be publicly accessible; requests can consume account credits.",
  requireAuth: true,
  props: {
    target: Property.ShortText({
      displayName: "Public Target Host",
      required: true,
    }),
  },
  async run(c) {
    const target = c.propsValue.target.trim();
    if (!target || target.length > 253 || /[\s/?#@]/.test(target))
      throw new Error("Provide a public host or IP address.");
    return request(c.auth, "/measurements", {
      type: "ping",
      target,
      limit: 5,
      locations: [],
    });
  },
});
const get = createAction({
  name: "get_measurement",
  displayName: "Get Measurement",
  description: "Retrieve an existing measurement and its results.",
  requireAuth: true,
  props: {
    measurement_id: Property.ShortText({
      displayName: "Measurement ID",
      required: true,
    }),
  },
  async run(c) {
    const v = c.propsValue.measurement_id;
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(v))
      throw new Error("Invalid measurement ID.");
    return request(c.auth, `/measurements/${v}`);
  },
});
export const globalping = createPiece({
  displayName: "Globalping",
  description: "Create and retrieve network measurements.",
  logoUrl: "https://weavz.io/integrations/globalping.svg",
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({ displayName: "API Token", required: true }),
  actions: [ping, get],
  triggers: [],
});
