import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";
const organization = Property.ShortText({
  displayName: "Organization ID",
  required: true,
});
const resource = (label: string) =>
  Property.ShortText({ displayName: label, required: true });
const org = (v: string) => {
  if (!/^\d+$/.test(v)) throw new Error("Organization ID must be an integer.");
  return v;
};
const id = (v: string) => {
  if (!/^[a-zA-Z0-9_-]+$/.test(v)) throw new Error("Invalid record ID.");
  return v;
};
type Data = Record<string, unknown>;
async function request(
  auth: unknown,
  organizationId: string,
  path: string,
  method = "GET",
  body?: Data,
) {
  const r = await fetch(`https://api.elorus.com/v1.2${path}`, {
    method,
    redirect: "manual",
    headers: {
      Authorization: `Token ${secretTextValue(auth)}`,
      "X-Elorus-Organization": org(organizationId),
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!r.ok) throw new Error(`Elorus request failed (${r.status}).`);
  if (r.status === 204) return {};
  return r.json();
}
function safeRecord(v: unknown) {
  if (!v || typeof v !== "object" || Array.isArray(v))
    throw new Error("Unexpected record response.");
  const x = v as Data;
  return {
    id: x.id,
    display_name: x.display_name,
    representation: x.representation,
    status: x.status,
    draft: x.draft,
    number: x.number,
    date: x.date,
    currency_code: x.currency_code,
    total: x.total,
    payable: x.payable,
    paid: x.paid,
  };
}
function list(name: string, displayName: string, path: string) {
  return createAction({
    name,
    displayName,
    description: "List a page of records.",
    requireAuth: true,
    props: {
      organization_id: organization,
      page: Property.Number({ displayName: "Page", required: false }),
    },
    async run(c) {
      const q = new URLSearchParams({ page_size: "100" });
      if (c.propsValue.page != null) q.set("page", String(c.propsValue.page));
      const data = (await request(
        c.auth,
        c.propsValue.organization_id,
        `/${path}/?${q}`,
      )) as { count?: number; results?: unknown[] };
      if (!Array.isArray(data.results))
        throw new Error("Unexpected list response.");
      return { count: data.count, results: data.results.map(safeRecord) };
    },
  });
}
function get(name: string, displayName: string, path: string) {
  return createAction({
    name,
    displayName,
    description: "Retrieve a record summary.",
    requireAuth: true,
    props: { organization_id: organization, record_id: resource("Record ID") },
    async run(c) {
      const p = c.propsValue;
      return safeRecord(
        await request(
          c.auth,
          p.organization_id,
          `/${path}/${id(p.record_id)}/`,
        ),
      );
    },
  });
}
const createContact = createAction({
  name: "create_contact",
  displayName: "Create Contact",
  description: "Create a contact.",
  requireAuth: true,
  props: {
    organization_id: organization,
    first_name: Property.ShortText({
      displayName: "First Name",
      required: false,
    }),
    last_name: Property.ShortText({
      displayName: "Last Name",
      required: false,
    }),
    company: Property.ShortText({ displayName: "Company", required: false }),
    email: Property.ShortText({ displayName: "Email", required: false }),
  },
  async run(c) {
    const p = c.propsValue;
    if (!p.first_name && !p.last_name && !p.company)
      throw new Error("A name or company is required.");
    return safeRecord(
      await request(c.auth, p.organization_id, "/contacts/", "POST", {
        ...(p.first_name ? { first_name: p.first_name } : {}),
        ...(p.last_name ? { last_name: p.last_name } : {}),
        ...(p.company ? { company: p.company } : {}),
        ...(p.email ? { email: [{ email: p.email, primary: true }] } : {}),
      }),
    );
  },
});
const draft = createAction({
  name: "create_draft_invoice",
  displayName: "Create Draft Invoice",
  description:
    "Create a draft invoice without issuing it. Supply provider invoice line objects.",
  requireAuth: true,
  props: {
    organization_id: organization,
    client_id: resource("Client Contact ID"),
    date: resource("Date (YYYY-MM-DD)"),
    items: Property.Json({ displayName: "Invoice Lines", required: true }),
  },
  async run(c) {
    const p = c.propsValue;
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(p.date) ||
      !Array.isArray(p.items) ||
      !p.items.length
    )
      throw new Error("Provide a valid date and at least one invoice line.");
    return safeRecord(
      await request(c.auth, p.organization_id, "/invoices/", "POST", {
        client: id(p.client_id),
        date: p.date,
        items: p.items,
        draft: true,
      }),
    );
  },
});
const removeDraft = createAction({
  name: "delete_draft_invoice",
  displayName: "Delete Draft Invoice",
  description: "Delete a draft invoice; issued invoices cannot be deleted.",
  requireAuth: true,
  props: { organization_id: organization, invoice_id: resource("Invoice ID") },
  async run(c) {
    const p = c.propsValue;
    await request(
      c.auth,
      p.organization_id,
      `/invoices/${id(p.invoice_id)}/`,
      "DELETE",
    );
    return { deleted: true };
  },
});
export const elorus = createPiece({
  displayName: "Elorus",
  description: "Manage contacts and draft invoices.",
  logoUrl: "https://weavz.io/integrations/elorus.svg",
  authors: [],
  categories: [PieceCategory.ACCOUNTING],
  auth: PieceAuth.SecretText({ displayName: "API Key", required: true }),
  actions: [
    list("list_contacts", "List Contacts", "contacts"),
    get("get_contact", "Get Contact", "contacts"),
    createContact,
    list("list_invoices", "List Invoices", "invoices"),
    get("get_invoice", "Get Invoice", "invoices"),
    draft,
    removeDraft,
  ],
  triggers: [],
});
