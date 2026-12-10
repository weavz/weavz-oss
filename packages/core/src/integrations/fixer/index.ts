import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";
const base = Property.ShortText({
  displayName: "Base Currency",
  description: "Three-letter currency code; availability depends on your plan.",
  required: false,
});
const symbols = Property.ShortText({
  displayName: "Target Currencies",
  description: "Comma-separated three-letter currency codes.",
  required: false,
});
function query(b?: string, s?: string) {
  const q = new URLSearchParams();
  if (b) {
    if (!/^[A-Za-z]{3}$/.test(b)) throw new Error("Invalid base currency.");
    q.set("base", b.toUpperCase());
  }
  if (s) {
    if (!/^[A-Za-z]{3}(,[A-Za-z]{3})*$/.test(s))
      throw new Error("Invalid target currencies.");
    q.set("symbols", s.toUpperCase());
  }
  return q.toString();
}
async function request(auth: unknown, path: string) {
  const r = await fetch(`https://api.apilayer.com/fixer${path}`, {
    redirect: "manual",
    headers: { apikey: secretTextValue(auth), Accept: "application/json" },
  });
  if (!r.ok) throw new Error(`Fixer request failed (${r.status}).`);
  const data = (await r.json()) as { success?: boolean };
  if (data.success === false)
    throw new Error(
      "Fixer could not fulfill the request; check the requested currencies and plan.",
    );
  return data;
}
const getSymbols = createAction({
  name: "get_symbols",
  displayName: "Get Supported Currencies",
  description: "List supported currency symbols.",
  requireAuth: true,
  props: {},
  async run(c) {
    return request(c.auth, "/symbols");
  },
});
const latest = createAction({
  name: "get_latest_rates",
  displayName: "Get Latest Rates",
  description: "Get latest available exchange rates; plan limits apply.",
  requireAuth: true,
  props: { base, symbols },
  async run(c) {
    const q = query(c.propsValue.base, c.propsValue.symbols);
    return request(c.auth, `/latest${q ? `?${q}` : ""}`);
  },
});
const historical = createAction({
  name: "get_historical_rates",
  displayName: "Get Historical Rates",
  description: "Get exchange rates for a historical date; plan limits apply.",
  requireAuth: true,
  props: {
    date: Property.ShortText({
      displayName: "Date (YYYY-MM-DD)",
      required: true,
    }),
    base,
    symbols,
  },
  async run(c) {
    const p = c.propsValue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date))
      throw new Error("Date must be YYYY-MM-DD.");
    const q = query(p.base, p.symbols);
    return request(c.auth, `/${p.date}${q ? `?${q}` : ""}`);
  },
});
export const fixer = createPiece({
  displayName: "Fixer",
  description: "Get currency exchange rates from APILayer Fixer.",
  logoUrl: "https://weavz.io/integrations/fixer.svg",
  authors: [],
  categories: [PieceCategory.ACCOUNTING],
  auth: PieceAuth.SecretText({
    displayName: "APILayer API Key",
    required: true,
  }),
  actions: [getSymbols, latest, historical],
  triggers: [],
});
