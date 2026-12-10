import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const sessionId = Property.ShortText({ displayName: 'Session ID', description: 'Omit to use the current computer for this end user and alias.', required: false })
const point = {
  x: Property.Number({ displayName: 'X', description: 'Horizontal position in the 1280 × 800 desktop.', required: true }),
  y: Property.Number({ displayName: 'Y', description: 'Vertical position in the 1280 × 800 desktop.', required: true }),
}
const path = Property.ShortText({ displayName: 'Path', description: 'A relative path inside /workspace. This is the folder saved between sessions.', required: true })
type ActionProps = Parameters<typeof createAction>[0]['props']
function action(name: string, displayName: string, description: string, props: ActionProps = {}) {
  return createAction({ name, displayName, description, requireAuth: false, props: { sessionId, ...props }, async run(context) {
    const config = (context.propsValue as Record<string, unknown>).__hostedComputerConfig as { result?: Record<string, unknown> } | undefined
    if (!config?.result) throw new Error('Computer Control requires a configured workspace alias and end user. Start the computer from Weavz before running actions.')
    return config.result
  } })
}

export const computerControl = createPiece({
  displayName: 'Computer Control',
  description: 'Give an agent a cloud computer with a browser, desktop applications, files and a terminal. Watch live, take over, and explicitly return control.',
  auth: PieceAuth.None(),
  logoUrl: 'https://cdn.weavz.io/logos/computer-control.svg',
  categories: [PieceCategory.PRODUCTIVITY], authors: ['weavz'],
  actions: [
    action('start_session', 'Start computer', 'Start or reuse this end user’s computer. Files in /workspace persist; browser sign-ins and running applications end when the session stops.', {
      durationSeconds: Property.Number({ displayName: 'Maximum session length', description: 'Up to 600 seconds by default, adjusted to available computer time. An explicit duration must fit your available time; maximum 1800 seconds. Unused time is returned after the computer stops.', required: false }),
    }),
    action('session_status', 'Computer status', 'Read availability, current control, remaining session time and file checkpoint status.'),
    action('show_live_view', 'Show live computer', 'Return a short-lived watch link. Watching does not grant control. Human control is granted separately by your application or a signed-in workspace member.'),
    action('request_human', 'Request human takeover', 'Pause agent operations and show a watch link so a person can sign in and take over. The agent cannot grant itself human control.'),
    action('resume', 'Check returned control', 'Continue only after a person explicitly returns control from the viewer. This action cannot override human control or a paused session.'),
    action('screenshot', 'Screenshot', 'Capture the current desktop as an image.'),
    action('click', 'Click', 'Click a position on the desktop.', { ...point, button: Property.StaticDropdown({ displayName: 'Mouse button', required: false, defaultValue: 'left', options: { options: [{ label: 'Left', value: 'left' }, { label: 'Middle', value: 'middle' }, { label: 'Right', value: 'right' }] } }) }),
    action('move_mouse', 'Move mouse', 'Move the pointer to a desktop position.', point),
    action('drag', 'Drag', 'Hold the left mouse button while moving between two desktop positions.', { ...point, toX: Property.Number({ displayName: 'Destination X', required: true }), toY: Property.Number({ displayName: 'Destination Y', required: true }) }),
    action('type', 'Type text', 'Type text into the focused application. Take a screenshot first to confirm focus.', { text: Property.LongText({ displayName: 'Text', required: true }) }),
    action('press_key', 'Press key', 'Press a key or key combination, such as Return, Tab, ctrl+l or ctrl+s.', { key: Property.ShortText({ displayName: 'Key', required: true }) }),
    action('scroll', 'Scroll', 'Scroll the focused desktop application. Positive values scroll down.', { deltaY: Property.Number({ displayName: 'Vertical distance', required: true }) }),
    action('wait', 'Wait', 'Wait up to 10 seconds before observing the desktop again.', { milliseconds: Property.Number({ displayName: 'Milliseconds', required: true }) }),
    action('file_list', 'List workspace files', 'List a directory inside the persistent /workspace folder.', { path: Property.ShortText({ displayName: 'Path', required: false, defaultValue: '.' }) }),
    action('file_read', 'Read workspace file', 'Read a UTF-8 file of up to 1 MiB inside /workspace.', { path }),
    action('file_write', 'Write workspace file', 'Write a UTF-8 file of up to 1 MiB and save a workspace checkpoint. Workspace checkpoints hold up to 256 files and 8 MiB.', { path, content: Property.LongText({ displayName: 'Content', required: true }) }),
    action('shell_exec', 'Run terminal command', 'Run a Linux shell command starting in /workspace. Commands stop on takeover, lease expiry, timeout or session end. Save durable output in /workspace.', { command: Property.LongText({ displayName: 'Command', required: true }), timeoutSeconds: Property.Number({ displayName: 'Timeout in seconds', required: false, defaultValue: 30 }) }),
    action('end_session', 'End computer session', 'Save the current /workspace files and stop the computer. Browser sign-ins, unsaved application state and running programs are discarded.'),
  ], triggers: [],
})

export default computerControl
