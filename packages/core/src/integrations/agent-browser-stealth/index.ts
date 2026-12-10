import { createPiece, PieceAuth } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { agentBrowserActions } from '../agent-browser'

export const agentBrowserStealth = createPiece({
  displayName: 'Agent Browser (Stealth)',
  description:
    'Use a hosted browser tuned for tougher web workflows where standard automation is often challenged. Agents get the same governed navigation, screenshots, session persistence, live supervision, and human handoff as Agent Browser, without exposing site credentials to the agent.',
  logoUrl: 'https://cdn.activepieces.com/pieces/new-core/browser.svg',
  authors: [],
  categories: [PieceCategory.CORE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: agentBrowserActions,
  triggers: [],
})
