import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import type { Workspace } from '@/lib/api'

interface WorkspaceSelectorProps {
  workspaces: Workspace[]
  value: string
  onValueChange: (value: string) => void
  /** "filter" mode includes an "All workspaces" option; "required" mode requires selection */
  mode?: 'filter' | 'required'
  placeholder?: string
  className?: string
}

export function WorkspaceSelector({
  workspaces,
  value,
  onValueChange,
  mode = 'required',
  placeholder,
  className,
}: WorkspaceSelectorProps) {
  return (
    <Select value={value} onValueChange={onValueChange}>
      <SelectTrigger className={className ?? 'h-8 text-xs w-[160px]'}>
        <SelectValue placeholder={placeholder ?? 'Select workspace'} />
      </SelectTrigger>
      <SelectContent>
        {mode === 'filter' && (
          <SelectItem value="all">All Workspaces</SelectItem>
        )}
        {workspaces.map(ws => (
          <SelectItem key={ws.id} value={ws.id}>{ws.name}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
