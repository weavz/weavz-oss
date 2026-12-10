import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

// ============================================================================
// Datetime — Date parsing, formatting, math, and business hours
// ============================================================================

const timezoneProp = Property.ShortText({
  displayName: 'Timezone',
  description: 'IANA timezone name (e.g., "America/New_York", "Europe/London", "UTC"). Defaults to UTC.',
  required: false,
  defaultValue: 'UTC',
})

// Relative time helper (e.g., "2 hours ago", "5 days ago")
function getRelativeTime(date: Date, now: Date): string {
  const diffMs = now.getTime() - date.getTime()
  const diffSec = Math.floor(diffMs / 1000)
  const diffMin = Math.floor(diffSec / 60)
  const diffHr = Math.floor(diffMin / 60)
  const diffDay = Math.floor(diffHr / 24)

  if (diffSec < 60) return `${diffSec} second${diffSec !== 1 ? 's' : ''} ago`
  if (diffMin < 60) return `${diffMin} minute${diffMin !== 1 ? 's' : ''} ago`
  if (diffHr < 24) return `${diffHr} hour${diffHr !== 1 ? 's' : ''} ago`
  return `${diffDay} day${diffDay !== 1 ? 's' : ''} ago`
}

const parseDateAction = createAction({
  name: 'parse_date',
  displayName: 'Parse Date',
  description: 'Parse a date string and extract date components (year, month, day, hour, minute, second, timestamp).',
  requireAuth: false,
  props: {
    dateString: Property.ShortText({
      displayName: 'Date String',
      description: 'Date string to parse (supports ISO 8601, common formats, and timestamps)',
      required: true,
    }),
    timezone: timezoneProp,
  },
  async run(context) {
    const dateString = context.propsValue.dateString as string
    const timezone = (context.propsValue.timezone as string) || 'UTC'

    let date: Date

    // Try parsing as timestamp (milliseconds or seconds)
    const timestamp = Number(dateString)
    if (!isNaN(timestamp)) {
      // Assume seconds if less than 10 digits, otherwise milliseconds
      date = new Date(timestamp < 10000000000 ? timestamp * 1000 : timestamp)
    } else {
      date = new Date(dateString)
    }

    if (isNaN(date.getTime())) {
      return { success: false, error: 'Invalid date string' }
    }

    // Extract components in the specified timezone
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })

    const parts = formatter.formatToParts(date)
    const get = (type: string) => parts.find((p) => p.type === type)?.value || ''

    return {
      success: true,
      iso: date.toISOString(),
      timestamp: date.getTime(),
      year: parseInt(get('year')),
      month: parseInt(get('month')),
      day: parseInt(get('day')),
      hour: parseInt(get('hour')),
      minute: parseInt(get('minute')),
      second: parseInt(get('second')),
      timezone,
    }
  },
})

const formatDateAction = createAction({
  name: 'format_date',
  displayName: 'Format Date',
  description: 'Format a date using preset formats (ISO, US, EU, long, short, time, datetime, relative) with timezone support.',
  requireAuth: false,
  props: {
    date: Property.ShortText({
      displayName: 'Date',
      description: 'Date to format (ISO 8601 string or timestamp)',
      required: true,
    }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      description: 'Output format preset',
      required: true,
      options: {
        options: [
          { label: 'ISO 8601 (2024-02-16T10:00:00.000Z)', value: 'iso' },
          { label: 'US (02/16/2024)', value: 'us' },
          { label: 'EU (16/02/2024)', value: 'eu' },
          { label: 'Long (February 16, 2024)', value: 'long' },
          { label: 'Short (Feb 16, 2024)', value: 'short' },
          { label: 'Time (10:00 AM)', value: 'time' },
          { label: 'DateTime (Feb 16, 2024, 10:00 AM)', value: 'datetime' },
          { label: 'Relative (2 hours ago)', value: 'relative' },
        ],
      },
      defaultValue: 'iso',
    }),
    timezone: timezoneProp,
  },
  async run(context) {
    const dateString = context.propsValue.date as string
    const format = context.propsValue.format as string
    const timezone = (context.propsValue.timezone as string) || 'UTC'

    let date: Date

    const timestamp = Number(dateString)
    if (!isNaN(timestamp)) {
      date = new Date(timestamp < 10000000000 ? timestamp * 1000 : timestamp)
    } else {
      date = new Date(dateString)
    }

    if (isNaN(date.getTime())) {
      return { success: false, error: 'Invalid date' }
    }

    let formatted: string

    switch (format) {
      case 'iso':
        formatted = date.toISOString()
        break
      case 'us':
        formatted = new Intl.DateTimeFormat('en-US', { timeZone: timezone, dateStyle: 'short' }).format(date)
        break
      case 'eu':
        formatted = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, dateStyle: 'short' }).format(date)
        break
      case 'long':
        formatted = new Intl.DateTimeFormat('en-US', { timeZone: timezone, dateStyle: 'long' }).format(date)
        break
      case 'short':
        formatted = new Intl.DateTimeFormat('en-US', { timeZone: timezone, dateStyle: 'medium' }).format(date)
        break
      case 'time':
        formatted = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeStyle: 'short' }).format(date)
        break
      case 'datetime':
        formatted = new Intl.DateTimeFormat('en-US', {
          timeZone: timezone,
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(date)
        break
      case 'relative':
        formatted = getRelativeTime(date, new Date())
        break
      default:
        return { success: false, error: `Unknown format: ${format}` }
    }

    return { success: true, formatted, timezone }
  },
})

const dateMathAction = createAction({
  name: 'date_math',
  displayName: 'Date Math',
  description: 'Add or subtract time from a date (supports seconds, minutes, hours, days, weeks, months, years).',
  requireAuth: false,
  props: {
    date: Property.ShortText({
      displayName: 'Date',
      description: 'Starting date (ISO 8601 string or timestamp)',
      required: true,
    }),
    operation: Property.StaticDropdown({
      displayName: 'Operation',
      description: 'Add or subtract',
      required: true,
      options: {
        options: [
          { label: 'Add', value: 'add' },
          { label: 'Subtract', value: 'subtract' },
        ],
      },
      defaultValue: 'add',
    }),
    amount: Property.Number({
      displayName: 'Amount',
      description: 'Amount to add or subtract',
      required: true,
    }),
    unit: Property.StaticDropdown({
      displayName: 'Unit',
      description: 'Time unit',
      required: true,
      options: {
        options: [
          { label: 'Seconds', value: 'seconds' },
          { label: 'Minutes', value: 'minutes' },
          { label: 'Hours', value: 'hours' },
          { label: 'Days', value: 'days' },
          { label: 'Weeks', value: 'weeks' },
          { label: 'Months', value: 'months' },
          { label: 'Years', value: 'years' },
        ],
      },
      defaultValue: 'days',
    }),
    timezone: timezoneProp,
  },
  async run(context) {
    const dateString = context.propsValue.date as string
    const operation = context.propsValue.operation as string
    const amount = context.propsValue.amount as number
    const unit = context.propsValue.unit as string
    const timezone = (context.propsValue.timezone as string) || 'UTC'

    let date: Date

    const timestamp = Number(dateString)
    if (!isNaN(timestamp)) {
      date = new Date(timestamp < 10000000000 ? timestamp * 1000 : timestamp)
    } else {
      date = new Date(dateString)
    }

    if (isNaN(date.getTime())) {
      return { success: false, error: 'Invalid date' }
    }

    const multiplier = operation === 'add' ? 1 : -1
    const value = amount * multiplier

    switch (unit) {
      case 'seconds':
        date.setSeconds(date.getSeconds() + value)
        break
      case 'minutes':
        date.setMinutes(date.getMinutes() + value)
        break
      case 'hours':
        date.setHours(date.getHours() + value)
        break
      case 'days':
        date.setDate(date.getDate() + value)
        break
      case 'weeks':
        date.setDate(date.getDate() + value * 7)
        break
      case 'months':
        date.setMonth(date.getMonth() + value)
        break
      case 'years':
        date.setFullYear(date.getFullYear() + value)
        break
      default:
        return { success: false, error: `Unknown unit: ${unit}` }
    }

    return {
      success: true,
      result: date.toISOString(),
      timestamp: date.getTime(),
      operation,
      amount,
      unit,
      timezone,
    }
  },
})

const isBusinessHoursAction = createAction({
  name: 'is_business_hours',
  displayName: 'Is Business Hours',
  description: 'Check if a date falls within business hours. Configurable work days and hours.',
  requireAuth: false,
  props: {
    date: Property.ShortText({
      displayName: 'Date',
      description: 'Date to check (ISO 8601 string or timestamp). Defaults to current time if omitted.',
      required: false,
    }),
    timezone: timezoneProp,
    startHour: Property.Number({
      displayName: 'Start Hour',
      description: 'Business hours start (0-23, default: 9)',
      required: false,
      defaultValue: 9,
    }),
    endHour: Property.Number({
      displayName: 'End Hour',
      description: 'Business hours end (0-23, default: 17)',
      required: false,
      defaultValue: 17,
    }),
    workDays: Property.Array({
      displayName: 'Work Days',
      description: 'Array of work day numbers (0=Sunday, 1=Monday, ..., 6=Saturday). Defaults to Mon-Fri.',
      required: false,
    }),
  },
  async run(context) {
    const dateString = (context.propsValue.date as string) || new Date().toISOString()
    const timezone = (context.propsValue.timezone as string) || 'UTC'
    const startHour = (context.propsValue.startHour as number) || 9
    const endHour = (context.propsValue.endHour as number) || 17
    const workDaysInput = context.propsValue.workDays as unknown
    const workDays = Array.isArray(workDaysInput) ? (workDaysInput as number[]) : [1, 2, 3, 4, 5]

    let date: Date

    const timestamp = Number(dateString)
    if (!isNaN(timestamp)) {
      date = new Date(timestamp < 10000000000 ? timestamp * 1000 : timestamp)
    } else {
      date = new Date(dateString)
    }

    if (isNaN(date.getTime())) {
      return { success: false, error: 'Invalid date' }
    }

    // Get day and hour in the specified timezone
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: 'numeric',
      hour12: false,
      weekday: 'short',
    })

    const parts = formatter.formatToParts(date)
    const hour = parseInt(parts.find((p) => p.type === 'hour')?.value || '0')
    const weekdayStr = parts.find((p) => p.type === 'weekday')?.value || ''

    // Map weekday to number (0=Sunday, 1=Monday, ..., 6=Saturday)
    const weekdayMap: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    }
    const day = weekdayMap[weekdayStr] ?? 0

    const isWorkDay = workDays.includes(day)
    const isWorkHour = hour >= startHour && hour < endHour
    const isBusinessHours = isWorkDay && isWorkHour

    return {
      success: true,
      isBusinessHours,
      day,
      hour,
      timezone,
      config: {
        startHour,
        endHour,
        workDays,
      },
    }
  },
})

export const datetime = createPiece({
  displayName: 'Datetime',
  description: 'Date and time utilities with timezone support. Parse, format, add/subtract time, and check business hours.',
  logoUrl: 'https://cdn.activepieces.com/pieces/new-core/clock.svg',
  authors: [],
  categories: [PieceCategory.CORE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [parseDateAction, formatDateAction, dateMathAction, isBusinessHoursAction],
  triggers: [],
})
