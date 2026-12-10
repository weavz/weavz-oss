import { useState, useEffect, useCallback, useRef, type ChangeEvent } from 'react'
import { Plus, Trash2, Loader2, Check, ChevronsUpDown, Upload, FileText, X, Mic, Square, Lock } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from '@/components/ui/command'
import { cn } from '@/lib/utils'
import { ApiError, api, type IntegrationProperty, type DropdownState } from '@/lib/api'
import {
  COMMON_FILE_ACCEPT,
  browserFileToValue,
  formatFileSize,
  type BrowserFileValue,
} from '@/lib/file-values'
import { toast } from 'sonner'

interface PropertyRendererProps {
  properties: Record<string, IntegrationProperty>
  values: Record<string, unknown>
  onChange: (key: string, value: unknown) => void
  mode?: 'required' | 'optional'
  integrationName?: string
  actionName?: string
  triggerName?: string
  connectionExternalId?: string
  workspaceId?: string
  workspaceIntegrationId?: string
  integrationAlias?: string
  partialIds?: string[]
  applyDefaultPartials?: boolean
  endUserId?: string
  disabledKeys?: string[]
  showVoiceInput?: boolean
}

export function PropertyRenderer({
  properties,
  values,
  onChange,
  mode = 'required',
  integrationName,
  actionName,
  triggerName,
  connectionExternalId,
  workspaceId,
  workspaceIntegrationId,
  integrationAlias,
  partialIds,
  applyDefaultPartials = true,
  endUserId,
  disabledKeys = [],
  showVoiceInput = false,
}: PropertyRendererProps) {
  const entries = Object.entries(properties)

  if (entries.length === 0) {
    return <p className="text-sm text-muted-foreground py-2">No properties to configure.</p>
  }

  return (
    <div className="space-y-4">
      {entries.map(([key, prop]) => {
        return (
          <PropertyField
            key={key}
            name={key}
            prop={prop}
            value={values[key]}
            onChange={v => onChange(key, v)}
            optional={mode === 'optional'}
            disabled={disabledKeys.includes(key)}
            integrationName={integrationName}
            actionName={actionName}
            triggerName={triggerName}
            connectionExternalId={connectionExternalId}
            workspaceId={workspaceId}
            workspaceIntegrationId={workspaceIntegrationId}
            integrationAlias={integrationAlias}
            partialIds={partialIds}
            applyDefaultPartials={applyDefaultPartials}
            endUserId={endUserId}
            allValues={values}
            showVoiceInput={showVoiceInput}
          />
        )
      })}
    </div>
  )
}

interface PropertyFieldProps {
  name: string
  prop: IntegrationProperty
  value: unknown
  onChange: (value: unknown) => void
  optional: boolean
  disabled?: boolean
  integrationName?: string
  actionName?: string
  triggerName?: string
  connectionExternalId?: string
  workspaceId?: string
  workspaceIntegrationId?: string
  integrationAlias?: string
  partialIds?: string[]
  applyDefaultPartials?: boolean
  endUserId?: string
  allValues: Record<string, unknown>
  showVoiceInput: boolean
}

function PropertyField({
  name,
  prop,
  value,
  onChange,
  optional,
  disabled = false,
  integrationName,
  actionName,
  triggerName,
  connectionExternalId,
  workspaceId,
  workspaceIntegrationId,
  integrationAlias,
  partialIds,
  applyDefaultPartials = true,
  endUserId,
  allValues,
  showVoiceInput,
}: PropertyFieldProps) {
  const isRequired = !optional && prop.required
  const label = prop.displayName || name
  const showVoiceForLongText = showVoiceInput && prop.type === 'LONG_TEXT'
  const appendVoiceText = (text: string) => onChange(appendTextValue(value ?? prop.defaultValue, text))

  switch (prop.type) {
    case 'SHORT_TEXT':
    case 'SECRET_TEXT':
      return (
        <div className="space-y-1.5">
          <Label htmlFor={`prop-${name}`}>
            <FieldLabel label={label} required={isRequired} locked={disabled} />
          </Label>
          {prop.description && (
            <p className="text-xs text-muted-foreground">{prop.description}</p>
          )}
          <Input
            id={`prop-${name}`}
            type={prop.type === 'SECRET_TEXT' ? 'password' : 'text'}
            value={(value as string) ?? prop.defaultValue ?? ''}
            onChange={e => onChange(e.target.value)}
            required={isRequired}
            placeholder={prop.description || `Enter ${label.toLowerCase()}`}
            disabled={disabled}
          />
        </div>
      )

    case 'LONG_TEXT':
      return (
        <div className="space-y-1.5">
          <Label htmlFor={`prop-${name}`}>
            <FieldLabel label={label} required={isRequired} locked={disabled} />
          </Label>
          {prop.description && (
            <p className="text-xs text-muted-foreground">{prop.description}</p>
          )}
          <div className="relative">
            <Textarea
              id={`prop-${name}`}
              value={(value as string) ?? prop.defaultValue ?? ''}
              onChange={e => onChange(e.target.value)}
              required={isRequired}
              rows={3}
              className={showVoiceForLongText ? 'pr-11' : undefined}
              disabled={disabled}
            />
            {showVoiceForLongText && (
              <div className="absolute right-2 top-2">
                <VoiceTranscribeButton onText={appendVoiceText} disabled={disabled} />
              </div>
            )}
          </div>
        </div>
      )

    case 'NUMBER':
      return (
        <div className="space-y-1.5">
          <Label htmlFor={`prop-${name}`}>
            <FieldLabel label={label} required={isRequired} locked={disabled} />
          </Label>
          {prop.description && (
            <p className="text-xs text-muted-foreground">{prop.description}</p>
          )}
          <Input
            id={`prop-${name}`}
            type="number"
            value={value !== undefined && value !== null ? String(value) : (prop.defaultValue !== undefined ? String(prop.defaultValue) : '')}
            onChange={e => onChange(e.target.value ? Number(e.target.value) : undefined)}
            required={isRequired}
            disabled={disabled}
          />
        </div>
      )

    case 'CHECKBOX':
      return (
        <div className="flex items-center justify-between gap-3 py-1">
          <div>
            <Label htmlFor={`prop-${name}`}><FieldLabel label={label} locked={disabled} /></Label>
            {prop.description && (
              <p className="text-xs text-muted-foreground mt-0.5">{prop.description}</p>
            )}
          </div>
          <Switch
            id={`prop-${name}`}
            checked={(value as boolean) ?? (prop.defaultValue as boolean) ?? false}
            onCheckedChange={onChange}
            disabled={disabled}
          />
        </div>
      )

    case 'STATIC_DROPDOWN':
      return (
        <StaticDropdownField
          name={name}
          prop={prop}
          value={value}
          onChange={onChange}
          isRequired={isRequired}
          disabled={disabled}
        />
      )

    case 'STATIC_MULTI_SELECT_DROPDOWN':
      return (
        <MultiSelectField
          name={name}
          prop={prop}
          value={value}
          onChange={onChange}
          isRequired={isRequired}
          disabled={disabled}
        />
      )

    case 'DROPDOWN':
    case 'MULTI_SELECT_DROPDOWN':
      return (
        <DynamicDropdownField
          name={name}
          prop={prop}
          value={value}
          onChange={onChange}
          isRequired={isRequired}
          integrationName={integrationName}
          actionName={actionName}
          triggerName={triggerName}
          connectionExternalId={connectionExternalId}
          workspaceId={workspaceId}
          workspaceIntegrationId={workspaceIntegrationId}
          integrationAlias={integrationAlias}
          partialIds={partialIds}
          applyDefaultPartials={applyDefaultPartials}
          endUserId={endUserId}
          allValues={allValues}
        />
      )

    case 'JSON':
      const jsonValue = value !== undefined ? value : prop.defaultValue
      return (
        <div className="space-y-1.5">
          <Label htmlFor={`prop-${name}`}>
            <FieldLabel label={label} required={isRequired} locked={disabled} />
          </Label>
          {prop.description && (
            <p className="text-xs text-muted-foreground">{prop.description}</p>
          )}
          <Textarea
            id={`prop-${name}`}
            className="font-mono text-sm"
            value={typeof jsonValue === 'string' ? jsonValue : (jsonValue !== undefined ? JSON.stringify(jsonValue, null, 2) : '')}
            onChange={e => {
              try {
                onChange(JSON.parse(e.target.value))
              } catch {
                onChange(e.target.value)
              }
            }}
            rows={4}
            placeholder="{}"
            disabled={disabled}
          />
        </div>
      )

    case 'OBJECT':
      return (
        <KeyValueField
          name={name}
          prop={prop}
          value={value}
          onChange={onChange}
          isRequired={isRequired}
          disabled={disabled}
        />
      )

    case 'ARRAY':
      return (
        <ArrayField
          name={name}
          prop={prop}
          value={value}
          onChange={onChange}
          isRequired={isRequired}
          disabled={disabled}
        />
      )

    case 'MARKDOWN':
      return (
        <div className="rounded-lg bg-muted/50 border border-border/50 px-3 py-2 text-sm text-muted-foreground">
          {prop.description || prop.displayName}
        </div>
      )

    case 'DATE_TIME':
      return (
        <div className="space-y-1.5">
          <Label htmlFor={`prop-${name}`}>
            <FieldLabel label={label} required={isRequired} locked={disabled} />
          </Label>
          {prop.description && (
            <p className="text-xs text-muted-foreground">{prop.description}</p>
          )}
          <Input
            id={`prop-${name}`}
            type="datetime-local"
            value={(value as string) ?? ''}
            onChange={e => onChange(e.target.value)}
            required={isRequired}
            disabled={disabled}
          />
        </div>
      )

    case 'FILE':
      return (
        <FileField
          name={name}
          label={label}
          prop={prop}
          value={value}
          onChange={onChange}
          isRequired={isRequired}
          disabled={disabled}
        />
      )

    case 'DYNAMIC':
      return (
        <DynamicPropertyField
          name={name}
          prop={prop}
          value={value}
          onChange={onChange}
          integrationName={integrationName}
          actionName={actionName}
          triggerName={triggerName}
          connectionExternalId={connectionExternalId}
          workspaceId={workspaceId}
          workspaceIntegrationId={workspaceIntegrationId}
          integrationAlias={integrationAlias}
          partialIds={partialIds}
          applyDefaultPartials={applyDefaultPartials}
          endUserId={endUserId}
          allValues={allValues}
          disabled={disabled}
          showVoiceInput={showVoiceInput}
        />
      )

    default:
      return (
        <div className="space-y-1.5">
          <Label htmlFor={`prop-${name}`}>
            <FieldLabel label={label} required={isRequired} locked={disabled} />
          </Label>
          <Input
            id={`prop-${name}`}
            value={(value as string) ?? ''}
            onChange={e => onChange(e.target.value)}
            required={isRequired}
            disabled={disabled}
          />
        </div>
      )
  }
}

function FieldLabel({ label, required = false, locked = false }: { label: string; required?: boolean; locked?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span>{label}{required && <span className="text-destructive ml-0.5">*</span>}</span>
      {locked && (
        <span className="inline-flex items-center gap-1 rounded-full border bg-muted/40 px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
          <Lock className="size-2.5" />
          Locked
        </span>
      )}
    </span>
  )
}

// ── Voice input ────────────────────────────────────────────────────────

const MAX_VOICE_RECORDING_MS = 60_000
const VOICE_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
]

function appendTextValue(current: unknown, text: string): string {
  const next = text.trim()
  if (!next) return typeof current === 'string' ? current : ''
  const existing = typeof current === 'string' ? current : ''
  if (!existing.trim()) return next
  return `${existing}${/\s$/.test(existing) ? '' : ' '}${next}`
}

function getSupportedVoiceMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined
  return VOICE_MIME_TYPES.find(type => MediaRecorder.isTypeSupported(type))
}

function VoiceTranscribeButton({
  onText,
  disabled,
}: {
  onText: (text: string) => void
  disabled?: boolean
}) {
  const [recording, setRecording] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const cleanup = useCallback(() => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current)
    timeoutRef.current = null
    streamRef.current?.getTracks().forEach(track => track.stop())
    streamRef.current = null
    recorderRef.current = null
    setRecording(false)
  }, [])

  const stopRecording = useCallback(() => {
    const recorder = recorderRef.current
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop()
    }
  }, [])

  const startRecording = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast.error('Voice input is not supported in this browser')
      return
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const mimeType = getSupportedVoiceMimeType()
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)

      streamRef.current = stream
      recorderRef.current = recorder
      chunksRef.current = []

      recorder.ondataavailable = event => {
        if (event.data.size > 0) chunksRef.current.push(event.data)
      }

      recorder.onstop = async () => {
        const type = recorder.mimeType || mimeType || 'audio/webm'
        const blob = new Blob(chunksRef.current, { type })
        cleanup()
        if (blob.size <= 0) return

        setTranscribing(true)
        try {
          const result = await api.playground.transcribeAudio(blob)
          onText(result.text)
        } catch (err) {
          toast.error(err instanceof ApiError ? err.message : 'Unable to transcribe audio')
        } finally {
          setTranscribing(false)
        }
      }

      recorder.onerror = () => {
        cleanup()
        toast.error('Unable to record audio')
      }

      recorder.start()
      setRecording(true)
      timeoutRef.current = setTimeout(() => {
        if (recorder.state !== 'inactive') recorder.stop()
      }, MAX_VOICE_RECORDING_MS)
    } catch (err) {
      cleanup()
      toast.error(err instanceof Error ? err.message : 'Microphone permission denied')
    }
  }, [cleanup, onText])

  useEffect(() => cleanup, [cleanup])

  const busy = disabled || transcribing

  return (
    <Button
      type="button"
      variant={recording ? 'destructive' : 'outline'}
      size="icon"
      className="size-9 shrink-0"
      onClick={recording ? stopRecording : startRecording}
      disabled={busy}
      title={recording ? 'Stop recording' : 'Record voice input'}
      aria-label={recording ? 'Stop recording' : 'Record voice input'}
    >
      {transcribing ? (
        <Loader2 className="size-4 animate-spin" />
      ) : recording ? (
        <Square className="size-4" />
      ) : (
        <Mic className="size-4" />
      )}
    </Button>
  )
}

// ── File input ─────────────────────────────────────────────────────────

function isBrowserFileValue(value: unknown): value is BrowserFileValue {
  return Boolean(
    value &&
    typeof value === 'object' &&
    typeof (value as BrowserFileValue).filename === 'string' &&
    typeof (value as BrowserFileValue).base64 === 'string',
  )
}

function FileField({
  name, label, prop, value, onChange, isRequired, disabled = false,
}: {
  name: string
  label: string
  prop: IntegrationProperty
  value: unknown
  onChange: (value: unknown) => void
  isRequired: boolean
  disabled?: boolean
}) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [loadingFile, setLoadingFile] = useState(false)
  const selectedFile = isBrowserFileValue(value) ? value : null
  const urlValue = typeof value === 'string' ? value : ''

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return

    setLoadingFile(true)
    try {
      onChange(await browserFileToValue(file))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to read file')
    } finally {
      setLoadingFile(false)
      event.target.value = ''
    }
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor={`prop-${name}`}>
        <FieldLabel label={label} required={isRequired} locked={disabled} />
      </Label>
      {prop.description && (
        <p className="text-xs text-muted-foreground">{prop.description}</p>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id={`prop-${name}`}
          value={urlValue}
          onChange={e => onChange(e.target.value)}
          required={isRequired && !selectedFile}
          placeholder="Paste file URL or select a file"
          className="min-w-0 flex-1"
          disabled={disabled}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept={COMMON_FILE_ACCEPT}
          className="sr-only"
          onChange={handleFileChange}
        />
        <Button
          type="button"
          variant="outline"
          className="shrink-0 gap-2"
          onClick={() => fileInputRef.current?.click()}
          disabled={loadingFile || disabled}
        >
          {loadingFile ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
          Select
        </Button>
      </div>

      {selectedFile && (
        <div className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <FileText className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate font-medium text-foreground">{selectedFile.filename}</span>
            <span className="shrink-0 text-muted-foreground">{formatFileSize(selectedFile.size)}</span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6 shrink-0"
            onClick={() => onChange('')}
            disabled={disabled}
            aria-label="Remove selected file"
          >
            <X className="size-3.5" />
          </Button>
        </div>
      )}
    </div>
  )
}

// ── Static Dropdown ────────────────────────────────────────────────────

function StaticDropdownField({
  name, prop, value, onChange, isRequired, disabled = false,
}: {
  name: string; prop: IntegrationProperty; value: unknown; onChange: (v: unknown) => void; isRequired: boolean; disabled?: boolean
}) {
  const options = prop.options?.options || []
  const selectedValue = value ?? prop.defaultValue

  return (
    <div className="space-y-1.5">
      <Label>
        <FieldLabel label={prop.displayName || name} required={isRequired} locked={disabled} />
      </Label>
      {prop.description && (
        <p className="text-xs text-muted-foreground">{prop.description}</p>
      )}
      <Select
        disabled={disabled}
        value={selectedValue !== undefined && selectedValue !== null ? String(selectedValue) : undefined}
        onValueChange={v => {
          const opt = options.find(o => String(o.value) === v)
          onChange(opt?.value ?? v)
        }}
      >
        <SelectTrigger>
          <SelectValue placeholder={`Select ${(prop.displayName || name).toLowerCase()}`} />
        </SelectTrigger>
        <SelectContent>
          {options.map((opt, i) => (
            <SelectItem key={i} value={String(opt.value)}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

// ── Multi-select (static) ──────────────────────────────────────────────

function MultiSelectField({
  name, prop, value, onChange, isRequired, disabled = false,
}: {
  name: string; prop: IntegrationProperty; value: unknown; onChange: (v: unknown) => void; isRequired: boolean; disabled?: boolean
}) {
  const options = prop.options?.options || []
  const selected = Array.isArray(value) ? value : (Array.isArray(prop.defaultValue) ? prop.defaultValue : [])

  const toggle = (optValue: unknown) => {
    const strVal = String(optValue)
    if (selected.some(s => String(s) === strVal)) {
      onChange(selected.filter(s => String(s) !== strVal))
    } else {
      onChange([...selected, optValue])
    }
  }

  return (
    <div className="space-y-1.5">
      <Label>
        <FieldLabel label={prop.displayName || name} required={isRequired} locked={disabled} />
      </Label>
      {prop.description && (
        <p className="text-xs text-muted-foreground">{prop.description}</p>
      )}
      <div className="border rounded-md p-2 max-h-40 overflow-y-auto space-y-1">
        {options.map((opt, i) => {
          const checked = selected.some(s => String(s) === String(opt.value))
          return (
            <label key={i} className={cn('flex items-center gap-2 px-2 py-1 rounded text-sm', disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-accent/50')}>
              <input
                type="checkbox"
                checked={checked}
                onChange={() => toggle(opt.value)}
                className="rounded border-input"
                disabled={disabled}
              />
              {opt.label}
            </label>
          )
        })}
      </div>
    </div>
  )
}

// ── Dynamic Dropdown ───────────────────────────────────────────────────

function DynamicDropdownField({
  name, prop, value, onChange, isRequired,
  integrationName, actionName, triggerName, connectionExternalId, workspaceId, workspaceIntegrationId, integrationAlias, partialIds, applyDefaultPartials = true, endUserId, allValues, disabled = false,
}: {
  name: string; prop: IntegrationProperty; value: unknown; onChange: (v: unknown) => void; isRequired: boolean
  integrationName?: string; actionName?: string; triggerName?: string
  connectionExternalId?: string; workspaceId?: string; workspaceIntegrationId?: string; integrationAlias?: string; partialIds?: string[]; applyDefaultPartials?: boolean; endUserId?: string
  allValues: Record<string, unknown>; disabled?: boolean
}) {
  const [dropdownState, setDropdownState] = useState<DropdownState | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refreshersMet = !prop.refreshers || prop.refreshers.length === 0 ||
    prop.refreshers.every(r => allValues[r] !== undefined && allValues[r] !== null && allValues[r] !== '')

  const allValuesJson = JSON.stringify(allValues)

  const fetchOptions = useCallback(async () => {
    if (!integrationName || (!actionName && !triggerName) || !refreshersMet) return

    const currentValues = JSON.parse(allValuesJson) as Record<string, unknown>

    setLoading(true)
    setError(null)
    try {
      const input: Record<string, unknown> = {}
      if (prop.refreshers) {
        for (const r of prop.refreshers) {
          if (currentValues[r] !== undefined) input[r] = currentValues[r]
        }
      }

      const effectivePartialIds = partialIds ?? (applyDefaultPartials ? undefined : [])
      const result = await api.integrations.getPropertyOptions({
        integrationName,
        actionName,
        triggerName,
        propertyName: name,
        connectionExternalId,
        workspaceId,
        workspaceIntegrationId,
        integrationAlias,
        partialIds: effectivePartialIds,
        endUserId,
        input: Object.keys(input).length > 0 ? input : undefined,
      })
      setDropdownState(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load options')
    } finally {
      setLoading(false)
    }
  }, [integrationName, actionName, triggerName, name, connectionExternalId, workspaceId, workspaceIntegrationId, integrationAlias, partialIds, applyDefaultPartials, endUserId, refreshersMet, allValuesJson, prop.refreshers])

  // Fetch options on mount and when refresher deps change
  useEffect(() => {
    fetchOptions()
  }, [fetchOptions])

  const options = dropdownState?.options || []
  const isMulti = prop.type === 'MULTI_SELECT_DROPDOWN'
  const missingActionContext = !integrationName || (!actionName && !triggerName)

  if (missingActionContext) {
    return (
      <div className="space-y-1.5">
        <Label>
          <FieldLabel label={prop.displayName || name} required={isRequired} locked={disabled} />
        </Label>
        {prop.description && (
          <p className="text-xs text-muted-foreground">{prop.description}</p>
        )}
        <Select disabled>
          <SelectTrigger>
            <SelectValue placeholder="Choose a specific action to load options" />
          </SelectTrigger>
          <SelectContent />
        </Select>
      </div>
    )
  }

  if (!refreshersMet) {
    const missing = prop.refreshers?.filter(r => !allValues[r]) || []
    return (
      <div className="space-y-1.5">
        <Label>
          <FieldLabel label={prop.displayName || name} required={isRequired} locked={disabled} />
        </Label>
        <Select disabled>
          <SelectTrigger>
            <SelectValue placeholder={`Select ${missing.join(', ')} first`} />
          </SelectTrigger>
          <SelectContent />
        </Select>
      </div>
    )
  }

  if (isMulti) {
    const selected = Array.isArray(value) ? value : (Array.isArray(prop.defaultValue) ? prop.defaultValue : [])
    return (
      <div className="space-y-1.5">
        <Label>
          <FieldLabel label={prop.displayName || name} required={isRequired} locked={disabled} />
        </Label>
        {prop.description && (
          <p className="text-xs text-muted-foreground">{prop.description}</p>
        )}
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground py-2">
            <Loader2 className="size-3.5 animate-spin" /> Loading options...
          </div>
        ) : error ? (
          <p className="text-xs text-destructive">{error}</p>
        ) : (
          <div className="border rounded-md p-2 max-h-40 overflow-y-auto space-y-1">
            {options.map((opt, i) => {
              const checked = selected.some(s => String(s) === String(opt.value))
              return (
              <label key={i} className={cn('flex items-center gap-2 px-2 py-1 rounded text-sm', disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-accent/50')}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => {
                      if (checked) {
                        onChange(selected.filter(s => String(s) !== String(opt.value)))
                      } else {
                        onChange([...selected, opt.value])
                      }
                    }}
                    className="rounded border-input"
                    disabled={disabled}
                  />
                  {opt.label}
                </label>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  // ── Searchable combobox for refreshOnSearch dropdowns ──────────────
  if (prop.refreshOnSearch) {
    return (
      <SearchableDropdownField
        name={name}
        prop={prop}
        value={value}
        onChange={onChange}
        isRequired={isRequired}
        options={options}
        loading={loading}
        error={error}
        dropdownState={dropdownState}
        integrationName={integrationName}
        actionName={actionName}
        triggerName={triggerName}
        connectionExternalId={connectionExternalId}
        workspaceId={workspaceId}
        workspaceIntegrationId={workspaceIntegrationId}
        integrationAlias={integrationAlias}
        partialIds={partialIds}
        applyDefaultPartials={applyDefaultPartials}
        endUserId={endUserId}
        allValues={allValues}
        disabled={disabled}
      />
    )
  }

  // ── Regular (non-searchable) Select ──────────────────────────────────
  return (
    <div className="space-y-1.5">
      <Label>
        <FieldLabel label={prop.displayName || name} required={isRequired} locked={disabled} />
      </Label>
      {prop.description && (
        <p className="text-xs text-muted-foreground">{prop.description}</p>
      )}
      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground py-2">
          <Loader2 className="size-3.5 animate-spin" /> Loading options...
        </div>
      ) : error ? (
        <p className="text-xs text-destructive">{error}</p>
      ) : dropdownState?.disabled ? (
        <p className="text-sm text-muted-foreground py-2">
          {dropdownState.placeholder || 'Options not available'}
        </p>
      ) : (
        <Select
          disabled={disabled}
          value={(value ?? prop.defaultValue) !== undefined && (value ?? prop.defaultValue) !== null ? String(value ?? prop.defaultValue) : undefined}
          onValueChange={v => {
            const opt = options.find(o => String(o.value) === v)
            onChange(opt?.value ?? v)
          }}
        >
          <SelectTrigger>
            <SelectValue placeholder={dropdownState?.placeholder || `Select ${(prop.displayName || name).toLowerCase()}`} />
          </SelectTrigger>
          <SelectContent>
            {options.map((opt, i) => (
              <SelectItem key={i} value={String(opt.value)}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  )
}

// ── Searchable Dropdown (Combobox) ────────────────────────────────────

function SearchableDropdownField({
  name, prop, value, onChange, isRequired,
  options: initialOptions, loading: initialLoading, error: initialError, dropdownState,
  integrationName, actionName, triggerName, connectionExternalId, workspaceId, workspaceIntegrationId, integrationAlias, partialIds, applyDefaultPartials = true, endUserId, allValues, disabled = false,
}: {
  name: string; prop: IntegrationProperty; value: unknown; onChange: (v: unknown) => void; isRequired: boolean
  options: Array<{ label: string; value: unknown }>; loading: boolean; error: string | null
  dropdownState: DropdownState | null
  integrationName?: string; actionName?: string; triggerName?: string
  connectionExternalId?: string; workspaceId?: string; workspaceIntegrationId?: string; integrationAlias?: string; partialIds?: string[]; applyDefaultPartials?: boolean; endUserId?: string
  allValues: Record<string, unknown>; disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [searchValue, setSearchValue] = useState('')
  const [searchOptions, setSearchOptions] = useState<Array<{ label: string; value: unknown }> | null>(null)
  const [searchLoading, setSearchLoading] = useState(false)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const label = prop.displayName || name
  const displayOptions = searchOptions ?? initialOptions
  const isLoading = initialLoading || searchLoading
  const selectedValue = value ?? prop.defaultValue

  // Find the label for the currently selected value
  const selectedLabel = (() => {
    if (selectedValue === undefined || selectedValue === null) return null
    const strVal = String(selectedValue)
    const fromDisplay = displayOptions.find(o => String(o.value) === strVal)
    if (fromDisplay) return fromDisplay.label
    const fromInitial = initialOptions.find(o => String(o.value) === strVal)
    if (fromInitial) return fromInitial.label
    return strVal
  })()

  // Debounced search
  const handleSearch = useCallback((query: string) => {
    setSearchValue(query)

    if (debounceRef.current) {
      clearTimeout(debounceRef.current)
    }

    if (!query.trim()) {
      // Empty search — revert to initial options
      setSearchOptions(null)
      setSearchLoading(false)
      return
    }

    setSearchLoading(true)
    debounceRef.current = setTimeout(async () => {
      try {
        if (!integrationName || (!actionName && !triggerName)) return

        const input: Record<string, unknown> = {}
        if (prop.refreshers) {
          for (const r of prop.refreshers) {
            if (allValues[r] !== undefined) input[r] = allValues[r]
          }
        }

        const effectivePartialIds = partialIds ?? (applyDefaultPartials ? undefined : [])
        const result = await api.integrations.getPropertyOptions({
          integrationName,
          actionName,
          triggerName,
          propertyName: name,
          connectionExternalId,
          workspaceId,
          workspaceIntegrationId,
          integrationAlias,
          partialIds: effectivePartialIds,
          endUserId,
          input: Object.keys(input).length > 0 ? input : undefined,
          searchValue: query.trim(),
        })
        setSearchOptions(result.options || [])
      } catch {
        // On error, keep the existing options
        setSearchOptions(null)
      } finally {
        setSearchLoading(false)
      }
    }, 300)
  }, [integrationName, actionName, triggerName, name, connectionExternalId, workspaceId, workspaceIntegrationId, integrationAlias, partialIds, applyDefaultPartials, endUserId, allValues, prop.refreshers])

  // Cleanup debounce timer
  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [])

  // Reset search when popover closes
  useEffect(() => {
    if (!open) {
      setSearchValue('')
      setSearchOptions(null)
      setSearchLoading(false)
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [open])

  if (initialLoading) {
    return (
      <div className="space-y-1.5">
        <Label>
          <FieldLabel label={label} required={isRequired} locked={disabled} />
        </Label>
        {prop.description && (
          <p className="text-xs text-muted-foreground">{prop.description}</p>
        )}
        <div className="flex items-center gap-2 text-sm text-muted-foreground py-2">
          <Loader2 className="size-3.5 animate-spin" /> Loading options...
        </div>
      </div>
    )
  }

  if (initialError) {
    return (
      <div className="space-y-1.5">
        <Label>
          <FieldLabel label={label} required={isRequired} locked={disabled} />
        </Label>
        <p className="text-xs text-destructive">{initialError}</p>
      </div>
    )
  }

  if (dropdownState?.disabled) {
    return (
      <div className="space-y-1.5">
        <Label>
          <FieldLabel label={label} required={isRequired} locked={disabled} />
        </Label>
        <p className="text-sm text-muted-foreground py-2">
          {dropdownState.placeholder || 'Options not available'}
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-1.5">
      <Label>
        <FieldLabel label={label} required={isRequired} locked={disabled} />
      </Label>
      {prop.description && (
        <p className="text-xs text-muted-foreground">{prop.description}</p>
      )}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            role="combobox"
            aria-expanded={open}
            className="w-full justify-between font-normal"
            disabled={disabled}
          >
            <span className="truncate">
              {selectedLabel ?? (dropdownState?.placeholder || `Select ${label.toLowerCase()}`)}
            </span>
            <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
          <Command shouldFilter={false}>
            <CommandInput
              placeholder={`Search ${label.toLowerCase()}...`}
              value={searchValue}
              onValueChange={handleSearch}
            />
            <CommandList>
              {isLoading ? (
                <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" /> Searching...
                </div>
              ) : (
                <>
                  <CommandEmpty>No results found.</CommandEmpty>
                  <CommandGroup>
                    {displayOptions.map((opt, i) => {
                      const isSelected = selectedValue !== undefined && selectedValue !== null && String(opt.value) === String(selectedValue)
                      return (
                        <CommandItem
                          key={i}
                          value={String(opt.value)}
                          onSelect={() => {
                            onChange(opt.value)
                            setOpen(false)
                          }}
                        >
                          <Check className={cn('mr-2 size-4', isSelected ? 'opacity-100' : 'opacity-0')} />
                          {opt.label}
                        </CommandItem>
                      )
                    })}
                  </CommandGroup>
                </>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  )
}

// ── Key-Value (OBJECT) ─────────────────────────────────────────────────

function KeyValueField({
  name, prop, value, onChange, isRequired, disabled = false,
}: {
  name: string; prop: IntegrationProperty; value: unknown; onChange: (v: unknown) => void; isRequired: boolean; disabled?: boolean
}) {
  const pairs = value && typeof value === 'object' && !Array.isArray(value)
    ? Object.entries(value as Record<string, string>)
    : []

  const update = (entries: [string, string][]) => {
    onChange(Object.fromEntries(entries))
  }

  return (
    <div className="space-y-1.5">
      <Label>
        <FieldLabel label={prop.displayName || name} required={isRequired} locked={disabled} />
      </Label>
      {prop.description && (
        <p className="text-xs text-muted-foreground">{prop.description}</p>
      )}
      <div className="space-y-2">
        {pairs.map(([k, v], i) => (
          <div key={i} className="flex gap-2">
            <Input
              placeholder="Key"
              value={k}
              onChange={e => {
                const next = [...pairs]
                next[i] = [e.target.value, v]
                update(next)
              }}
              className="flex-1"
              disabled={disabled}
            />
            <Input
              placeholder="Value"
              value={v}
              onChange={e => {
                const next = [...pairs]
                next[i] = [k, e.target.value]
                update(next)
              }}
              className="flex-1"
              disabled={disabled}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="shrink-0"
              onClick={() => update(pairs.filter((_, j) => j !== i))}
              disabled={disabled}
              aria-label="Remove"
            >
              <Trash2 className="size-3.5" />
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => update([...pairs, ['', '']])}
          disabled={disabled}
        >
          <Plus className="size-3 mr-1" /> Add entry
        </Button>
      </div>
    </div>
  )
}

// ── Array ──────────────────────────────────────────────────────────────

function ArrayField({
  name, prop, value, onChange, isRequired, disabled = false,
}: {
  name: string; prop: IntegrationProperty; value: unknown; onChange: (v: unknown) => void; isRequired: boolean; disabled?: boolean
}) {
  const items = Array.isArray(value) ? value : []

  return (
    <div className="space-y-1.5">
      <Label>
        <FieldLabel label={prop.displayName || name} required={isRequired} locked={disabled} />
      </Label>
      {prop.description && (
        <p className="text-xs text-muted-foreground">{prop.description}</p>
      )}
      <div className="space-y-2">
        {items.map((item, i) => (
          <div key={i} className="flex gap-2">
            <Input
              value={typeof item === 'string' ? item : JSON.stringify(item)}
              onChange={e => {
                const next = [...items]
                next[i] = e.target.value
                onChange(next)
              }}
              className="flex-1"
              disabled={disabled}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="shrink-0"
              onClick={() => onChange(items.filter((_, j) => j !== i))}
              disabled={disabled}
              aria-label="Remove"
            >
              <Trash2 className="size-3.5" />
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...items, ''])}
          disabled={disabled}
        >
          <Plus className="size-3 mr-1" /> Add item
        </Button>
      </div>
    </div>
  )
}

// ── Dynamic Property ───────────────────────────────────────────────────

function DynamicPropertyField({
  name, prop, value, onChange,
  integrationName, actionName, triggerName, connectionExternalId, workspaceId, workspaceIntegrationId, integrationAlias, partialIds, applyDefaultPartials = true, endUserId, allValues, disabled = false, showVoiceInput,
}: {
  name: string; prop: IntegrationProperty; value: unknown; onChange: (v: unknown) => void
  integrationName?: string; actionName?: string; triggerName?: string
  connectionExternalId?: string; workspaceId?: string; workspaceIntegrationId?: string; integrationAlias?: string; partialIds?: string[]; applyDefaultPartials?: boolean; endUserId?: string
  allValues: Record<string, unknown>; disabled?: boolean; showVoiceInput: boolean
}) {
  const [resolved, setResolved] = useState<Record<string, IntegrationProperty> | null>(null)
  const [loading, setLoading] = useState(false)

  const refreshersMet = !prop.refreshers || prop.refreshers.length === 0 ||
    prop.refreshers.every(r => allValues[r] !== undefined && allValues[r] !== null && allValues[r] !== '')
  const allValuesJson = JSON.stringify(allValues)

  useEffect(() => {
    if (!integrationName || (!actionName && !triggerName) || !refreshersMet) {
      setResolved(null)
      return
    }

    const currentValues = JSON.parse(allValuesJson) as Record<string, unknown>

    setLoading(true)
    const input: Record<string, unknown> = {}
    if (prop.refreshers) {
      for (const r of prop.refreshers) {
        if (currentValues[r] !== undefined) input[r] = currentValues[r]
      }
    }

    const effectivePartialIds = partialIds ?? (applyDefaultPartials ? undefined : [])
    api.integrations.resolveProperty({
      integrationName,
      actionName,
      triggerName,
      propertyName: name,
      connectionExternalId,
      workspaceId,
      workspaceIntegrationId,
      integrationAlias,
      partialIds: effectivePartialIds,
      endUserId,
      input: Object.keys(input).length > 0 ? input : undefined,
    })
      .then(result => setResolved(result.properties))
      .catch((err) => {
        const message = err instanceof Error ? err.message : 'Failed to load dynamic fields'
        toast.error(`Property "${name}": ${message}`)
        setResolved({})
      })
      .finally(() => setLoading(false))
  }, [integrationName, actionName, triggerName, name, connectionExternalId, workspaceId, workspaceIntegrationId, integrationAlias, partialIds, applyDefaultPartials, endUserId, allValuesJson, prop.refreshers, refreshersMet])

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground py-2">
        <Loader2 className="size-3.5 animate-spin" /> Loading dynamic fields...
      </div>
    )
  }

  if (!resolved) {
    if (!refreshersMet) {
      const missing = prop.refreshers?.filter(r => !allValues[r]) || []
      return (
        <div className="rounded-md border border-dashed bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
          Select {missing.join(', ')} first to load {prop.displayName || name}.
        </div>
      )
    }
    return null
  }

  const dynamicValues = (value && typeof value === 'object' && !Array.isArray(value))
    ? value as Record<string, unknown>
    : {}

  return (
    <div className="space-y-3 pl-3 border-l-2 border-border/50">
      <Label className="text-xs text-muted-foreground uppercase tracking-wider">
        {prop.displayName || name}
      </Label>
      <PropertyRenderer
        properties={resolved}
        values={dynamicValues}
        onChange={(key, val) => onChange({ ...dynamicValues, [key]: val })}
        mode="optional"
        integrationName={integrationName}
        actionName={actionName}
        triggerName={triggerName}
        connectionExternalId={connectionExternalId}
        workspaceId={workspaceId}
        workspaceIntegrationId={workspaceIntegrationId}
        integrationAlias={integrationAlias}
        partialIds={partialIds}
        endUserId={endUserId}
        disabledKeys={disabled ? Object.keys(resolved) : undefined}
        showVoiceInput={showVoiceInput}
      />
    </div>
  )
}
