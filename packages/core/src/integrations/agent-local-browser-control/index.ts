import { createPiece, PieceAuth } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { agentBrowserActions } from '../agent-browser'

export const agentLocalBrowserControl = createPiece({
  displayName: 'Local Browser for Agents',
  description:
    "Let agents work through a user-approved Chrome session on the user's own device and network. Use it for logged-in portals, device-trust flows, password-manager handoffs, and sensitive web work that should remain visible and under the user's control.",
  logoUrl: 'https://cdn.activepieces.com/pieces/new-core/browser.svg',
  authors: [],
  categories: [PieceCategory.CORE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: agentBrowserActions,
  triggers: [],
})
