import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";
const environment = Property.StaticDropdown({
  displayName: "Environment",
  required: true,
  options: {
    options: [
      { label: "Production", value: "production" },
      { label: "Sandbox", value: "sandbox" },
    ],
  },
});
async function request(auth: unknown, env: string, path: string) {
  if (!["production", "sandbox"].includes(env))
    throw new Error("Invalid environment.");
  const host =
    env === "sandbox" ? "api.sandbox.ongoody.com" : "api.ongoody.com";
  const r = await fetch(`https://${host}/v1${path}`, {
    redirect: "manual",
    headers: {
      Authorization: `Bearer ${secretTextValue(auth)}`,
      Accept: "application/json",
    },
  });
  if (!r.ok) throw new Error(`Goody request failed (${r.status}).`);
  return r.json();
}
const products = createAction({
  name: "list_products",
  displayName: "List Products",
  description: "List a page of products for a shipping country.",
  requireAuth: true,
  props: {
    environment,
    page: Property.Number({ displayName: "Page", required: false }),
    country: Property.ShortText({
      displayName: "Shipping Country Code",
      description: "Two-letter country code; defaults to US.",
      required: false,
    }),
  },
  async run(c) {
    const p = c.propsValue.page ?? 1;
    const country = (c.propsValue.country || "US").toUpperCase();
    if (
      !Number.isSafeInteger(p) ||
      p < 1 ||
      p > 100000 ||
      !/^[A-Z]{2}$/.test(country)
    )
      throw new Error("Invalid page or country.");
    return request(
      c.auth,
      c.propsValue.environment,
      `/products?${new URLSearchParams({ page: String(p), per_page: "20", country_code: country })}`,
    );
  },
});
const product = createAction({
  name: "get_product",
  displayName: "Get Product",
  description: "Retrieve a product from the selected shipping country catalog.",
  requireAuth: true,
  props: {
    environment,
    product_id: Property.ShortText({
      displayName: "Product ID",
      required: true,
    }),
    country: Property.ShortText({
      displayName: "Shipping Country Code",
      required: false,
    }),
  },
  async run(c) {
    const p = c.propsValue;
    const country = (p.country || "US").toUpperCase();
    if (
      !/^[A-Za-z0-9_-]{1,128}$/.test(p.product_id) ||
      !/^[A-Z]{2}$/.test(country)
    )
      throw new Error("Invalid product ID or country.");
    return request(
      c.auth,
      p.environment,
      `/products/${p.product_id}?${new URLSearchParams({ country_code: country })}`,
    );
  },
});
const cards = createAction({
  name: "list_cards",
  displayName: "List Cards",
  description: "List the first page of available greeting cards.",
  requireAuth: true,
  props: { environment },
  async run(c) {
    return request(c.auth, c.propsValue.environment, "/cards");
  },
});
const workspaces = createAction({
  name: "list_workspaces",
  displayName: "List Workspaces",
  description: "List workspaces available to the connected key.",
  requireAuth: true,
  props: { environment },
  async run(c) {
    return request(c.auth, c.propsValue.environment, "/workspaces");
  },
});
export const goody = createPiece({
  displayName: "Goody",
  description: "Browse Goody gifting products and workspaces.",
  logoUrl: "https://weavz.io/integrations/goody.svg",
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({ displayName: "Goody API Key", required: true }),
  actions: [products, product, cards, workspaces],
  triggers: [],
});
