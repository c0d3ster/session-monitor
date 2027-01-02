import { isRecord, num, str } from './util'

export const LIMIT_NAMES: { [kind: string]: string } = { five_hour: '5h limit', seven_day: 'week limit', spend_limit: 'spend limit' }

// What the last scan of every transcript on this machine put each usage window
// at, in dollars at list prices. Worked out by scripts/window-cost.cjs, which
// streams the files, so a transcript over the 4 MiB read limit counts too.
export const PLAN_COST_EVERY_MS = 60 * 1000
export const planCost: { usd: { [kind: string]: number }; at: number; running: boolean; error: string } = { usd: {}, at: 0, running: false, error: '' }

export type LimitRow = { kind: string; pct: number; resetsAt?: number }

// Claude Code learns the 5-hour and weekly figures only from an API response,
// so a chat that has not sent one yet has none. Until it does, the pane asks
// Anthropic for them with the chat's own login (the same figures /usage shows),
// and keeps the last reading in the plugin's store, where every chat on this
// machine can pick it up at launch.
export const PLAN_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'
export const PLAN_USAGE_EVERY_MS = 5 * 60 * 1000
export const PLAN_STORE_KEY = 'planLimits'
// `limits` and `at`: the newest reading this chat knows of, fetched, saved by
// another chat, or its own live one. `live`: this chat has figures from its own
// responses, so nothing is fetched. `liveJson`: the live figures last saved, so
// they are saved again only when a response changes them.
export const fetchedLimits: { limits: LimitRow[]; at: number; triedAt: number; running: boolean; error: string; live: boolean; liveJson: string } = {
  limits: [],
  at: 0,
  triedAt: 0,
  running: false,
  error: '',
  live: false,
  liveJson: '',
}

// What the API organization has actually been billed this calendar month (UTC),
// from the Usage and Cost Analytics API. Needs an Admin API key in
// ANTHROPIC_ADMIN_KEY. Anthropic refreshes the data every few hours, so the
// figure is as of `refreshedAt`, not this minute.
export const BILLED_URL = 'https://api.anthropic.com/v1/organizations/analytics/cost'
export const BILLED_EVERY_MS = 15 * 60 * 1000
export const BILLED_STORE_KEY = 'apiBilled'
export const BILLED_MAX_PAGES = 10
export type Billed = { usd: number; since: number; refreshedAt?: number; at: number }
export const billed: { value?: Billed; triedAt: number; running: boolean; error: string; hasKey: boolean } = { triedAt: 0, running: false, error: '', hasKey: false }

// The windows the plan usage reply holds, by the names the pane uses
const PLAN_KINDS = ['five_hour', 'seven_day']

// The plan usage reply: `{ five_hour: { utilization, resets_at }, seven_day: ... }`,
// utilization a percent. A window missing or not shaped like that is skipped.
export const parsePlanUsage = (body: Record<string, unknown>): LimitRow[] => {
  const rows: LimitRow[] = []
  PLAN_KINDS.forEach(kind => {
    const w = body[kind]
    if (!isRecord(w) || typeof w.utilization !== 'number' || !isFinite(w.utilization)) return
    const resetsAt = Date.parse(str(w.resets_at))
    rows.push({ kind, pct: Math.round(w.utilization * 10) / 10, resetsAt: isFinite(resetsAt) ? resetsAt : undefined })
  })
  return rows
}

// A saved reading, checked field by field: the store is a file on disk
export const parseSavedLimits = (saved: unknown): { limits: LimitRow[]; at: number } | undefined => {
  if (!isRecord(saved) || !Array.isArray(saved.limits)) return undefined
  const limits: LimitRow[] = []
  saved.limits.forEach((l: unknown) => {
    if (!isRecord(l) || typeof l.kind !== 'string' || typeof l.pct !== 'number') return
    limits.push({ kind: l.kind, pct: num(l.pct), resetsAt: typeof l.resetsAt === 'number' ? l.resetsAt : undefined })
  })
  return limits.length > 0 ? { limits, at: num(saved.at) } : undefined
}

export const parseSavedBilled = (saved: unknown): Billed | undefined => {
  if (!isRecord(saved) || typeof saved.usd !== 'number') return undefined
  return {
    usd: num(saved.usd),
    since: num(saved.since),
    refreshedAt: typeof saved.refreshedAt === 'number' ? saved.refreshedAt : undefined,
    at: num(saved.at),
  }
}

// A reading goes stale once any of its windows has reset: the old percent no
// longer says anything about the new window
export const limitsStale = (limits: LimitRow[], at: number, now: number): boolean =>
  limits.length === 0 || now - at >= PLAN_USAGE_EVERY_MS || limits.some(l => l.resetsAt !== undefined && l.resetsAt <= now)

// Midnight UTC on the first of the month `now` falls in
export const monthStart = (now: number): number => {
  const d = new Date(now)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)
}

// One page of the cost reply: rows of `{ cost: { amount } }`, amounts decimal
// strings in cents, after discounts and before credits
export const sumCostPage = (body: Record<string, unknown>): { cents: number; refreshedAt?: number; next?: string } => {
  const rows = Array.isArray(body.data) ? body.data : []
  const cents = rows.reduce((sum: number, row: unknown) => {
    const cost = isRecord(row) ? row.cost : undefined
    const amount = isRecord(cost) ? parseFloat(str(cost.amount)) : NaN
    return sum + (isFinite(amount) ? amount : 0)
  }, 0)
  const refreshed = Date.parse(str(body.data_refreshed_at))
  const next = body.has_more === true && typeof body.next_page === 'string' && body.next_page ? body.next_page : undefined
  return { cents, refreshedAt: isFinite(refreshed) ? refreshed : undefined, next }
}
