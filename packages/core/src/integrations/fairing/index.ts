import {
  createAction,
  createPiece,
  PieceAuth,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";
async function request(auth: unknown, path: string) {
  const r = await fetch(`https://app.fairing.co/api/${path}`, {
    redirect: "manual",
    headers: {
      Authorization: secretTextValue(auth),
      Accept: "application/json",
    },
  });
  if (!r.ok) throw new Error(`Fairing request failed (${r.status}).`);
  return r.json();
}
const questions = createAction({
  name: "list_questions",
  displayName: "List Questions",
  description: "List survey questions for the connected shop.",
  requireAuth: true,
  props: {},
  async run(c) {
    return request(c.auth, "questions");
  },
});
const responses = createAction({
  name: "list_responses",
  displayName: "List Responses",
  description:
    "List the first page of survey responses for the connected shop.",
  requireAuth: true,
  props: {},
  async run(c) {
    return request(c.auth, "responses?limit=50");
  },
});
export const fairing = createPiece({
  displayName: "Fairing",
  description: "Read survey questions and responses.",
  logoUrl: "https://weavz.io/integrations/fairing.svg",
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({ displayName: "API Key", required: true }),
  actions: [questions, responses],
  triggers: [],
});
