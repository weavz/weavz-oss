import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { customAuthProps } from "../auth-helpers";
function id(v: string) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
  )
    throw new Error("Ticket ID must be a UUID.");
  return v;
}
async function request(
  auth: unknown,
  path: string,
  method = "GET",
  body?: object,
) {
  const a = customAuthProps<{ accountId: string; token: string }>(auth);
  if (
    typeof a.accountId !== "string" ||
    typeof a.token !== "string" ||
    !/^[\x21-\x39\x3b-\x7e]+$/.test(a.accountId) ||
    !/^[\x21-\x7e]+$/.test(a.token)
  )
    throw new Error("Account ID and personal access token are required.");
  const r = await fetch(`https://api.helpdesk.com/v1${path}`, {
    method,
    redirect: "manual",
    headers: {
      Authorization: `Basic ${btoa(`${a.accountId}:${a.token}`)}`,
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!r.ok) throw new Error(`HelpDesk request failed (${r.status}).`);
  const t = await r.text();
  return t ? JSON.parse(t) : { success: true };
}
const ticket = Property.ShortText({ displayName: "Ticket ID", required: true });
const list = createAction({
  name: "list_tickets",
  displayName: "List Tickets",
  description: "List the first page of open tickets without message events.",
  requireAuth: true,
  props: {},
  async run(c) {
    return request(c.auth, "/tickets?pageSize=25&eventsScope=none");
  },
});
const get = createAction({
  name: "get_ticket",
  displayName: "Get Ticket",
  description: "Retrieve a ticket and its events.",
  requireAuth: true,
  props: { ticket_id: ticket },
  async run(c) {
    return request(c.auth, `/tickets/${id(c.propsValue.ticket_id)}`);
  },
});
const status = createAction({
  name: "update_ticket_status",
  displayName: "Update Ticket Status",
  description:
    "Change a ticket status. Existing HelpDesk automations may respond to the change.",
  requireAuth: true,
  props: {
    ticket_id: ticket,
    status: Property.StaticDropdown({
      displayName: "Status",
      required: true,
      options: {
        options: ["open", "pending", "onhold", "solved", "closed"].map((v) => ({
          label: v,
          value: v,
        })),
      },
    }),
  },
  async run(c) {
    const p = c.propsValue;
    if (!["open", "pending", "onhold", "solved", "closed"].includes(p.status))
      throw new Error("Invalid ticket status.");
    return request(c.auth, `/tickets/${id(p.ticket_id)}`, "PATCH", {
      status: p.status,
    });
  },
});
export const helpdesk = createPiece({
  displayName: "HelpDesk",
  description: "Read and update HelpDesk tickets.",
  logoUrl: "https://weavz.io/integrations/helpdesk.svg",
  authors: [],
  categories: [PieceCategory.CUSTOMER_SUPPORT],
  auth: PieceAuth.CustomAuth({
    displayName: "Personal Access Token",
    description:
      "For development and testing; production OAuth is not yet implemented.",
    required: true,
    props: {
      accountId: Property.ShortText({
        displayName: "Account ID",
        required: true,
      }),
      token: PieceAuth.SecretText({
        displayName: "Personal Access Token",
        required: true,
      }),
    },
  }),
  actions: [list, get, status],
  triggers: [],
});
