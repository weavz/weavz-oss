# Human approval for MCP tool calls in Weavz

A Weavz approval policy can pause a matching MCP tool call before it executes. Use this for actions your team wants a person to review, such as changing a record or sending a message. A call that does not match such a policy is not automatically held for approval.

![The MCP client requests a tool call, Weavz returns approval_required for a matching policy, a person reviews it, and the client retries the same call only after approval.](assets/weavz-approval-flow.png)

## What should an MCP client do with an approval request?

1. Check the tool result for `status: approval_required`. The action has not run. Do not tell the user it succeeded.
2. Surface the approval link privately, if the result provides one. The configured policy determines how a person can review the request. Approval links may contain sensitive tokens; do not post them publicly.
3. After approval, retry the same tool call with the same input and the supplied idempotency key when present. Treat a decline or expiry as a stop; do not try to bypass it by switching endpoints or altering inputs.
4. Inspect the final tool result before reporting whether the action actually succeeded.

## Does approval replace authentication or access control?

No. Authenticate clients and configure workspace connections and exposed tools separately. Approval is a policy decision for an otherwise available action, not a way to grant access to a workspace or integration.

See [Connect an MCP client](../README.md#connect-an-mcp-client), [the API reference](../api/openapi.yaml) and [reporting security issues](../SECURITY.md).
