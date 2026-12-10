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
  path: string,
  method = "GET",
  body?: object,
) {
  const r = await fetch(`https://api.heyy.io/v2${path}`, {
    method,
    redirect: "manual",
    headers: {
      Authorization: `Bearer ${secretTextValue(auth)}`,
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!r.ok) throw new Error(`Heyy request failed (${r.status}).`);
  const t = await r.text();
  return t ? JSON.parse(t) : { success: true };
}
const contacts = createAction({
  name: "list_contacts",
  displayName: "List Contacts",
  description: "List contacts from the workspace.",
  requireAuth: true,
  props: {},
  async run(c) {
    return request(c.auth, "/contacts");
  },
});
const createContact = createAction({
  name: "create_contact",
  displayName: "Create Contact",
  description:
    "Create a contact. Workspace automations may react to contact changes.",
  requireAuth: true,
  props: {
    first_name: Property.ShortText({
      displayName: "First Name",
      required: false,
    }),
    last_name: Property.ShortText({
      displayName: "Last Name",
      required: false,
    }),
    email: Property.ShortText({ displayName: "Email", required: false }),
    phone: Property.ShortText({ displayName: "Phone Number", required: false }),
  },
  async run(c) {
    const p = c.propsValue;
    if (!p.first_name && !p.last_name && !p.email && !p.phone)
      throw new Error("Provide contact details.");
    return request(c.auth, "/contacts", "POST", {
      ...(p.first_name ? { firstName: p.first_name } : {}),
      ...(p.last_name ? { lastName: p.last_name } : {}),
      ...(p.email ? { email: p.email } : {}),
      ...(p.phone ? { phoneNumber: p.phone } : {}),
    });
  },
});
const labels = createAction({
  name: "list_labels",
  displayName: "List Labels",
  description: "List workspace labels.",
  requireAuth: true,
  props: {},
  async run(c) {
    return request(c.auth, "/labels");
  },
});
const createLabel = createAction({
  name: "create_label",
  displayName: "Create Label",
  description: "Create a workspace label.",
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: "Label Name", required: true }),
  },
  async run(c) {
    return request(c.auth, "/labels", "POST", { name: c.propsValue.name });
  },
});
const channels = createAction({
  name: "list_channels",
  displayName: "List Channels",
  description: "List connected channels.",
  requireAuth: true,
  props: {},
  async run(c) {
    return request(c.auth, "/channels");
  },
});
export const heyy = createPiece({
  displayName: "Heyy",
  description: "Manage contacts and labels.",
  logoUrl: "https://weavz.io/integrations/heyy.svg",
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({ displayName: "API Token", required: true }),
  actions: [contacts, createContact, labels, createLabel, channels],
  triggers: [],
});
