/**
 * On-demand ESPN game logs → week / opponent / fantasy points.
 * Always scores with the user's current saved scoring settings (loadScoringSettings).
 */
import type { Position } from './types'
import {
  loadScoringSettings,
  type ScoringSettings,
  type BracketRow,
} from './scoringSettings'

export type GameLogRow = {
  eventId?: string
  week: number
  opponent: string
  homeAway: 'home' | 'away' | 'neutral'
  fantasyPts: number
  result?: string
}

export type GameBoxScore = {
  teams: Array<{
    name: string
    statistics: Array<{ name: string; value: string }>
  }>
  playerGroups: Array<{
    teamName: string
    sections: Array<{
      name: string
      headers: string[]
      players: Array<{ name: string; athleteId?: string; stats: string[] }>
    }>
  }>
}

const SEASON = 2026

function num(v: unknown): number {
  if (v == null || v === '-' || v === '') return 0
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0
  const s = String(v).trim()
  if (s.includes('-') && !s.startsWith('-')) {
    const made = Number(s.split('-')[0])
    return Number.isFinite(made) ? made : 0
  }
  const n = Number(s.replace(/,/g, ''))
  return Number.isFinite(n) ? n : 0
}

function scoreValue(v: unknown): number {
  if (v == null) return 0
  if (typeof v === 'object') {
    const o = v as { value?: unknown; displayValue?: unknown }
    return num(o.value ?? o.displayValue)
  }
  return num(v)
}

function parseMadeAtt(v: unknown): { made: number; att: number } {
  const s = String(v ?? '').trim()
  if (!s || s === '-') return { made: 0, att: 0 }
  if (s.includes('-')) {
    const [a, b] = s.split('-')
    return { made: num(a), att: num(b) }
  }
  const n = num(s)
  return { made: n, att: n }
}

function bracketPts(table: BracketRow[], value: number): number {
  for (const row of table) {
    if (value <= row.max) return row.pts
  }
  return 0
}

function mapStats(names: string[], values: string[]): Record<string, number> {
  const out: Record<string, number> = {}
  names.forEach((name, i) => {
    const raw = values[i]
    if (raw == null || raw === '-') return
    if (name.includes('-') && String(raw).includes('-')) {
      const { made, att } = parseMadeAtt(raw)
      const [madeKey, attKey] = name.split('-')
      if (madeKey) out[madeKey] = made
      if (attKey) out[attKey] = att
      out[name] = made
    } else {
      out[name] = num(raw)
    }
  })
  return out
}
