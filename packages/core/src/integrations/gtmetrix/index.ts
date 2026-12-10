import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";
function id(v: string) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(v))
    throw new Error("Invalid GTmetrix ID.");
  return v;
}
async function request(
  auth: unknown,
  path: string,
  body?: object,
  allow303 = false,
) {
  const key = secretTextValue(auth);
  if (!/^[\x21-\x39\x3b-\x7e]+$/.test(key)) throw new Error("Invalid API key.");
  const r = await fetch(`https://gtmetrix.com/api/2.0/${path}`, {
    method: body ? "POST" : "GET",
    redirect: "manual",
    headers: {
      Authorization: `Basic ${btoa(`${key}:`)}`,
      Accept: "application/vnd.api+json",
      ...(body ? { "Content-Type": "application/vnd.api+json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!r.ok && !(allow303 && r.status === 303))
    throw new Error(`GTmetrix request failed (${r.status}).`);
  const d = (await r.json()) as {
    data?: { id?: unknown; attributes?: Record<string, unknown> };
    meta?: { credits_used?: unknown; credits_left?: unknown };
  };
  if (!d.data || typeof d.data.id !== "string")
    throw new Error("Unexpected GTmetrix response.");
  const attrs = d.data.attributes || {};
  const output: Record<string, unknown> = { id: d.data.id };
  for (const k of [
    "state",
    "report",
    "gtmetrix_grade",
    "performance_score",
    "structure_score",
    "created",
    "expires",
  ])
    if (typeof attrs[k] === "string" || typeof attrs[k] === "number")
      output[k] = attrs[k];
  if (d.meta && typeof d.meta.credits_used === "number")
    output.credits_used = d.meta.credits_used;
  if (d.meta && typeof d.meta.credits_left === "number")
    output.credits_left = d.meta.credits_left;
  return output;
}
const start = createAction({
  name: "start_test",
  displayName: "Start Test",
  description:
    "Queue a public page performance test. This sends the URL to GTmetrix and consumes API credits; provider fair-use limits apply.",
  requireAuth: true,
  props: {
    url: Property.ShortText({
      displayName: "Page URL",
      description:
        "Public HTTP(S) URL without query, fragment or embedded credentials.",
      required: true,
    }),
  },
  async run(c) {
    let u: URL;
    try {
      u = new URL(c.propsValue.url);
    } catch {
      throw new Error("Invalid page URL.");
    }
    if (
      !["http:", "https:"].includes(u.protocol) ||
      u.username ||
      u.password ||
      u.search ||
      u.hash
    )
      throw new Error(
        "Use an HTTP(S) URL without credentials, query or fragment.",
      );
    return request(c.auth, "tests", {
      data: { type: "test", attributes: { url: u.href } },
    });
  },
});
const get = createAction({
  name: "get_test",
  displayName: "Get Test",
  description:
    "Get a test status and report ID; completed tests can return HTTP 303 without following the redirect.",
  requireAuth: true,
  props: {
    test_id: Property.ShortText({ displayName: "Test ID", required: true }),
  },
  async run(c) {
    return request(
      c.auth,
      `tests/${id(c.propsValue.test_id)}`,
      undefined,
      true,
    );
  },
});
const report = createAction({
  name: "get_report",
  displayName: "Get Report Summary",
  description: "Get selected summary scores for a report.",
  requireAuth: true,
  props: {
    report_id: Property.ShortText({ displayName: "Report ID", required: true }),
  },
  async run(c) {
    return request(c.auth, `reports/${id(c.propsValue.report_id)}`);
  },
});
export const gtmetrix = createPiece({
  displayName: "GTmetrix",
  description: "Run page performance tests and read summary scores.",
  logoUrl: "https://weavz.io/integrations/gtmetrix.svg",
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({ displayName: "API Key", required: true }),
  actions: [start, get, report],
  triggers: [],
});
