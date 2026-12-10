import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";
const validate = createAction({
  name: "validate_address",
  displayName: "Validate Address",
  description:
    "Validate a postal address using Google Maps Platform; the request is billable and data use restrictions apply.",
  requireAuth: true,
  props: {
    address: Property.LongText({ displayName: "Address", required: true }),
    region_code: Property.ShortText({
      displayName: "Region Code",
      description: "Optional two-letter region code.",
      required: false,
    }),
  },
  async run(c) {
    const p = c.propsValue;
    if (
      !p.address.trim() ||
      (p.region_code && !/^[a-z]{2}$/i.test(p.region_code))
    )
      throw new Error("Provide an address and valid region code.");
    const r = await fetch(
      "https://addressvalidation.googleapis.com/v1:validateAddress",
      {
        method: "POST",
        redirect: "manual",
        headers: {
          "X-Goog-Api-Key": secretTextValue(c.auth),
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          address: {
            addressLines: [p.address],
            ...(p.region_code
              ? { regionCode: p.region_code.toUpperCase() }
              : {}),
          },
        }),
      },
    );
    if (!r.ok)
      throw new Error(
        `Google Address Validation request failed (${r.status}).`,
      );
    return r.json();
  },
});
export const googleAddressValidation = createPiece({
  displayName: "Google Address Validation",
  description: "Validate postal addresses.",
  logoUrl: "https://weavz.io/integrations/google-address-validation.svg",
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: "Google Maps Platform API Key",
    required: true,
  }),
  actions: [validate],
  triggers: [],
});
