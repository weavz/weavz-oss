interface BrandIconProps {
  className?: string
}

// Text badges identify compatible clients without embedding their artwork.
function ClientBadge({ className, name, letters }: BrandIconProps & { name: string; letters: string }) {
  return <span aria-hidden="true" data-brand-icon={name} className={`inline-grid place-items-center rounded border font-mono text-[0.58rem] font-bold ${className ?? ''}`}>{letters}</span>
}

export function ClaudeIcon(props: BrandIconProps) { return <ClientBadge {...props} name="claude" letters="CL" /> }
export function CursorIcon(props: BrandIconProps) { return <ClientBadge {...props} name="cursor" letters="CU" /> }
export function OpenCodeIcon(props: BrandIconProps) { return <ClientBadge {...props} name="opencode" letters="OC" /> }
export function OpenAIIcon(props: BrandIconProps) { return <ClientBadge {...props} name="openai" letters="OA" /> }
