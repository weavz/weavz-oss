import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";
async function request(
  auth: unknown,
  endpoint: string,
  payload: Record<string, unknown>,
) {
  const r = await fetch(`https://api.fraudlabspro.com/v2/order/${endpoint}`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      ...payload,
      format: "json",
      key: secretTextValue(auth),
    }),
  });
  if (!r.ok) throw new Error(`FraudLabs Pro request failed (${r.status}).`);
  const d = (await r.json()) as Record<string, unknown>;
  if (
    !d ||
    typeof d !== "object" ||
    typeof d.fraudlabspro_id !== "string" ||
    !d.fraudlabspro_id
  )
    throw new Error("FraudLabs Pro did not return a transaction ID.");
  const output: Record<string, string | number | boolean> = {};
  for (const k of [
    "fraudlabspro_id",
    "fraudlabspro_score",
    "fraudlabspro_status",
    "remaining_credits",
  ]) {
    const v = d[k];
    if (
      typeof v === "string" ||
      typeof v === "number" ||
      typeof v === "boolean"
    )
      output[k] = v;
  }
  return output;
}
const screen = createAction({
  name: "screen_order",
  displayName: "Screen Order",
  description:
    "Send transaction IP and optional email to FraudLabs Pro for fraud screening; consumes credits and creates a provider transaction.",
  requireAuth: true,
  props: {
    ip: Property.ShortText({
      displayName: "Transaction IP Address",
      required: true,
    }),
    email: Property.ShortText({
      displayName: "Customer Email",
      required: false,
    }),
    order_id: Property.ShortText({ displayName: "Order ID", required: false }),
  },
  async run(c) {
    const p = c.propsValue;
    return request(c.auth, "screen", {
      ip: p.ip,
      ...(p.email ? { email: p.email } : {}),
      ...(p.order_id ? { user_order_id: p.order_id } : {}),
    });
  },
});
const feedback = createAction({
  name: "feedback_order",
  displayName: "Submit Order Feedback",
  description:
    "Approve or reject a transaction pending manual review. FraudLabs Pro uses this feedback to improve its scoring.",
  requireAuth: true,
  props: {
    id: Property.ShortText({
      displayName: "FraudLabs Pro Transaction ID",
      required: true,
    }),
    action: Property.StaticDropdown({
      displayName: "Decision",
      required: true,
      options: {
        options: [
          { label: "Approve", value: "APPROVE" },
          { label: "Reject", value: "REJECT" },
        ],
      },
    }),
  },
  async run(c) {
    const p = c.propsValue;
    if (!["APPROVE", "REJECT"].includes(p.action))
      throw new Error("Unsupported feedback decision.");
    return request(c.auth, "feedback", { id: p.id, action: p.action });
  },
});
export const fraudlabsPro = createPiece({
  displayName: "FraudLabs Pro",
  description: "Screen orders and submit review feedback.",
  logoUrl: "https://weavz.io/integrations/fraudlabs-pro.svg",
  authors: [],
  categories: [PieceCategory.ACCOUNTING],
  auth: PieceAuth.SecretText({
    displayName: "API License Key",
    required: true,
  }),
  actions: [screen, feedback],
  triggers: [],
});
