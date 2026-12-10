import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatDate(date: string | Date): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(date))
}

export function formatRelativeDate(date: string | Date): string {
  const now = Date.now()
  const then = new Date(date).getTime()
  const diff = now - then
  const future = diff < 0

  const minutes = Math.floor(Math.abs(diff) / 60000)
  if (minutes < 1) return future ? 'in less than a minute' : 'just now'
  const relative = (value: number, unit: string) => future ? `in ${value}${unit}` : `${value}${unit} ago`
  if (minutes < 60) return relative(minutes, 'm')

  const hours = Math.floor(minutes / 60)
  if (hours < 24) return relative(hours, 'h')

  const days = Math.floor(hours / 24)
  if (days < 7) return relative(days, 'd')

  return formatDate(date)
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
