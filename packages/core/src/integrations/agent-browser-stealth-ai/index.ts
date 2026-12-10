import { createPiece, PieceAuth } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { agentBrowserActions } from '../agent-browser'
import { agentBrowserAiActions } from '../agent-browser-ai'
import { aiApiKeyProp, aiModelAuthProp, aiProviderProp } from '../ai-model-catalog'

export const agentBrowserStealthAi = createPiece({
  displayName: 'Agent Browser (Stealth AI)',
  description:
    'Run goal-level browser tasks in the tougher hosted browser. Agents can act, extract, and observe through a model-assisted loop while Weavz keeps session persistence, live supervision, human handoff, and credential boundaries in place.',
  logoUrl: 'https://cdn.activepieces.com/pieces/new-core/browser.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    description: 'Connect the model provider this browser agent should use.',
    required: true,
    props: {
      provider: aiProviderProp,
      apiKey: aiApiKeyProp,
      model: aiModelAuthProp,
    },
  }),
  actions: [...agentBrowserActions, ...agentBrowserAiActions],
  triggers: [],
})
