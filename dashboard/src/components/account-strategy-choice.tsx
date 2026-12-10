import { useId } from 'react'
import { Users, UserRound } from 'lucide-react'

type Strategy = 'fixed' | 'per_user' | 'per_user_with_fallback'
export function AccountStrategyChoice({ value, onChange, disabled = false }: { value: Strategy; onChange: (value: Strategy) => void; disabled?: boolean }) {
  const name = useId()
  return <fieldset className="space-y-3" disabled={disabled}>
    <legend className="mb-2 text-sm font-medium">Which account should each person use?</legend>
    {([
      ['per_user', UserRound, 'Everyone uses their own account', 'Each person connects a private account. Their AI acts through their account; credentials are not shared.'],
      ['fixed', Users, 'One shared account for the team', 'Every authorized caller uses the same account and its permissions. An owner or admin connects and manages it.'],
    ] as const).map(([strategy, Icon, title, description]) => <label key={strategy} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-4 ${value === strategy ? 'border-primary bg-primary/5' : 'hover:bg-muted/40'}`}>
      <input type="radio" name={name} value={strategy} checked={value === strategy} onChange={() => onChange(strategy)} className="mt-1 accent-primary" />
      <span><span className="flex items-center gap-2 text-sm font-medium"><Icon className="size-4 shrink-0" />{title}</span><span className="mt-1 block text-xs leading-5 text-muted-foreground">{description}</span></span>
    </label>)}
    <details open={value === 'per_user_with_fallback' || undefined} className="rounded-lg border p-3">
      <summary className="cursor-pointer text-sm text-muted-foreground">Advanced: shared fallback</summary>
      <label className="mt-3 flex items-start gap-3 text-sm"><input type="checkbox" checked={value === 'per_user_with_fallback'} onChange={event => onChange(event.target.checked ? 'per_user_with_fallback' : 'per_user')} className="mt-1 accent-primary" /><span>Use each person’s account when connected; otherwise use a shared account.<span className="mt-1 block text-xs leading-5 text-muted-foreground">Callers without a private connection will act through the shared account and its permissions. Select that fallback account explicitly.</span></span></label>
    </details>
  </fieldset>
}
