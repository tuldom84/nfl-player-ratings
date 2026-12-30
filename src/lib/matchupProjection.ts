/**
 * Weekly fantasy projections from matchup context.
 *
 * Offense (QB/RB/WR/TE):
 *   - Yards factor = opponent DST yards-allowed/g ÷ league avg YA/g
 *   - TD factor    = opponent DST points-allowed/g ÷ league avg PA/g
 *   Apply yards factor to rush+rec (and pass for QB) yards/game
 *   Apply TD factor to rush+rec (and pass for QB) TDs/game
 *   Score adjusted components with user scoring settings
 *
 * Depth chart (same team + position):
 *   When a higher player is limited/out, teammates inherit that player's
 *   pass/touch/target volume. Efficiency from the backup; no sample uses
 *   starter projection minus 25%. No projection multipliers.
 *
 * DST:
 *   - Inverse of opponent offense PPG and net YPG vs league averages
 *   Harder offense → lower DST projection
 */

import type { DataLake, Player, TeamDefense, Position } from './types'
import type { ScoringSettings } from './scoringSettings'

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
const safe = (v: unknown) => (typeof v === 'number' && !Number.isNaN(v) ? v : 0)
const pg = (total: number, games: number) => total / Math.max(games, 1)

function normStatus(status?: string): string {
  return (status || 'Active').trim()
}

/** Own availability for this week's projection (1 = full, 0 = out). */
function injuryFactor(status?: string): number {
  const s = normStatus(status)
  if (!s || s === 'Active' || s === 'Unknown') return 1
  if (s === 'Questionable' || s === 'Day-To-Day' || s === 'Day-to-Day' || s === 'Day To Day')
    return 0.85
  if (s === 'Doubtful') return 0.4
  if (
    s === 'Out' ||
    s === 'Injured Reserve' ||
    s === 'Suspension' ||
    s === 'Free Agent' ||
    s === 'Practice Squad'
  )
    return 0
  return 1
}

/**
 * Share of this player's usual workload that is released to teammates.
 * Full for Out/IR; large for Doubtful; small for Q / day-to-day.
 */
function releasedWorkloadShare(status?: string): number {
  const s = normStatus(status)
  if (
    s === 'Out' ||
    s === 'Injured Reserve' ||
    s === 'Suspension' ||
    s === 'Free Agent' ||
    s === 'Practice Squad'
  )
    return 1
  if (s === 'Doubtful') return 0.7
  if (s === 'Questionable' || s === 'Day-To-Day' || s === 'Day-to-Day' || s === 'Day To Day')
    return 0.2
  return 0
}

function isRosterCandidate(status?: string): boolean {
  const s = normStatus(status)
  return s !== 'Free Agent' && s !== 'Practice Squad'
}

/**
 * Expected touches / targets per game — proxy for depth-chart role.
 * RB: carries + targets; WR/TE: targets (fallback receptions); QB: pass attempts.
 */
function touchWorkload(p: Player): number {
  const st = p.stats || {}
  const f = p.fantasy
  const g = Math.max(1, st.gamesPlayed || f?.gamesPlayed || f?.games || 1)
  const pos = p.position
  if (pos === 'QB') return pg(safe(st.passAtt), g)
  if (pos === 'RB') return pg(safe(st.carries), g) + pg(safe(st.targets), g)
  if (pos === 'WR' || pos === 'TE') {
    const tgt = pg(safe(st.targets), g)
    if (tgt > 0) return tgt
    return pg(safe(st.receptions), g)
  }
  return 0
}

function leagueDstAverages(defenses: TeamDefense[]): { yaPg: number; paPg: number } {
  let ya = 0
  let pa = 0
  let n = 0
  for (const d of defenses) {
    const s = d.stats || {}
    const g = Math.max(1, s.gamesPlayed || s.gameLogs?.length || 1)
    const y = safe(s.yardsAllowed)
    const p = safe(s.ptsAllowed)
    if (y <= 0 && p <= 0) continue
    ya += y / g
    pa += p / g
    n++
  }
  if (!n) return { yaPg: 340, paPg: 22 }
  return { yaPg: ya / n, paPg: pa / n }
}

function leagueOffenseAverages(
  offenses: Array<{
    stats?: {
      pointsPerGame?: number
      yardsPerGame?: number
      totalPoints?: number
      gamesPlayed?: number
    }
  }>
): { ppg: number; ypg: number } {
  let ppg = 0
  let ypg = 0
  let n = 0
  for (const o of offenses) {
    const s = o.stats || {}
    const g = Math.max(1, s.gamesPlayed || 1)
    const p = s.pointsPerGame ?? (s.totalPoints != null ? s.totalPoints / g : 0)
    const y = s.yardsPerGame ?? 0
    if (!p && !y) continue
    ppg += p
    ypg += y
    n++
  }
  if (!n) return { ppg: 22, ypg: 340 }
  return { ppg: ppg / n, ypg: ypg / n }
}

function dstRates(d: TeamDefense | undefined): { yaPg: number; paPg: number } | null {
  if (!d?.stats) return null
  const s = d.stats
  const g = Math.max(1, s.gamesPlayed || s.gameLogs?.length || 1)
  return {
    yaPg: safe(s.yardsAllowed) / g,
    paPg: safe(s.ptsAllowed) / g,
  }
}

/** Score adjusted skill-position rates with league settings. */
function scoreSkillRates(
  rates: {
    rushYds: number
    rushTDs: number
    rec: number
    recYds: number
    recTDs: number
    passYds?: number
    passTDs?: number
    ints?: number
  },
  pos: Position,
  settings: ScoringSettings
): number {
  const o = settings.offense
  let pts = 0
  if (pos === 'QB') {
    pts +=
      (rates.passYds || 0) * o.passYd +
      (rates.passTDs || 0) * o.passTD +
      (rates.ints || 0) * o.int +
      rates.rushYds * o.rushYd +
      rates.rushTDs * o.rushTD
  } else if (pos === 'RB' || pos === 'WR' || pos === 'TE') {
    pts +=
      rates.rushYds * o.rushYd +
      rates.rushTDs * o.rushTD +
      rates.rec * o.rec +
      rates.recYds * o.recYd +
      rates.recTDs * o.recTD
  }
  return Math.round(pts * 10) / 10
}

function projectPlayer(
  p: Player,
  oppDst: TeamDefense | undefined,
  league: { yaPg: number; paPg: number },
  settings: ScoringSettings
): { projectedPts: number; mult: number; note?: string } {
  const f = p.fantasy
  if (!f) return { projectedPts: 0, mult: 1 }
  if (f.homeAway === 'bye' || f.opponent === 'BYE') {
    return { projectedPts: 0, mult: 0, note: 'BYE week' }
  }

  const inj = injuryFactor(f.injuryStatus)
  if (inj === 0) {
    return {
      projectedPts: 0,
      mult: 0,
      note: f.injuryStatus ? `${f.injuryStatus}` : 'Out',
    }
  }

  const pos = p.position
  if (pos === 'K') {
    const rates = dstRates(oppDst)
    const ydsF = rates ? clamp(rates.yaPg / league.yaPg, 0.85, 1.15) : 1
    const pts = Math.round((f.avgPts || 0) * ydsF * inj * 10) / 10
    const note = rates
      ? `K vs ${f.opponent} DST (YA ${Math.round(rates.yaPg)}/g, ${(ydsF >= 1 ? '+' : '')}${Math.round((ydsF - 1) * 100)}% yds env)`
      : undefined
    return { projectedPts: pts, mult: ydsF, note }
  }

  if (pos !== 'QB' && pos !== 'RB' && pos !== 'WR' && pos !== 'TE') {
    return { projectedPts: Math.round((f.avgPts || 0) * inj * 10) / 10, mult: 1 }
  }

  const st = p.stats || {}
  const g = Math.max(1, st.gamesPlayed || f.gamesPlayed || f.games || 1)

  const rates = dstRates(oppDst)
  const ydsFactor = rates ? clamp(rates.yaPg / Math.max(league.yaPg, 1), 0.7, 1.35) : 1
  const tdFactor = rates ? clamp(rates.paPg / Math.max(league.paPg, 1), 0.7, 1.35) : 1

  const base = {
    passYds: pg(safe(st.passYds), g),
    passTDs: pg(safe(st.passTDs), g),
    ints: pg(safe(st.interceptions), g),
    rushYds: pg(safe(st.rushYds), g),
    rushTDs: pg(safe(st.rushTDs), g),
    rec: pg(safe(st.receptions), g),
    recYds: pg(safe(st.recYds), g),
    recTDs: pg(safe(st.recTDs), g),
  }

  const adj = {
    passYds: base.passYds * ydsFactor,
    passTDs: base.passTDs * tdFactor,
    ints: base.ints,
    rushYds: base.rushYds * ydsFactor,
    rushTDs: base.rushTDs * tdFactor,
    rec: base.rec,
    recYds: base.recYds * ydsFactor,
    recTDs: base.recTDs * tdFactor,
  }

  let pts = scoreSkillRates(adj, pos, settings) * inj
  pts = Math.round(pts * 10) / 10

  const baseline = scoreSkillRates(base, pos, settings) || f.avgPts || 1
  const mult = baseline > 0 ? Math.round((pts / (baseline * inj || baseline)) * 1000) / 1000 : 1

  let note: string | undefined
  if (rates && f.opponent) {
    const yPct = Math.round((ydsFactor - 1) * 100)
    const tPct = Math.round((tdFactor - 1) * 100)
    const ySign = yPct >= 0 ? '+' : ''
    const tSign = tPct >= 0 ? '+' : ''
    note = `vs ${f.opponent} DST: YA ${Math.round(rates.yaPg)}/g (${ySign}${yPct}% yds), PA ${Math.round(rates.paPg)}/g (${tSign}${tPct}% TDs)`
  }

  return { projectedPts: pts, mult, note }
}

function projectDst(
  d: TeamDefense,
  oppOffense: { ppg: number; ypg: number; abbr: string; label?: string } | null,
  league: { ppg: number; ypg: number }
): { projectedPts: number; mult: number; note?: string } {
  const f = d.fantasy
  if (!f) return { projectedPts: 0, mult: 1 }
  if (f.homeAway === 'bye' || f.opponent === 'BYE') {
    return { projectedPts: 0, mult: 0, note: 'BYE week' }
  }

  const avg = f.avgPts || 0
  if (!oppOffense) {
    return { projectedPts: Math.round(avg * 10) / 10, mult: 1 }
  }

  const ptsF = clamp(league.ppg / Math.max(oppOffense.ppg, 1), 0.7, 1.35)
  const ydsF = clamp(league.ypg / Math.max(oppOffense.ypg, 1), 0.7, 1.35)
  const mult = Math.round(((ptsF + ydsF) / 2) * 1000) / 1000
  const projectedPts = Math.round(avg * mult * 10) / 10

  const note = `vs ${oppOffense.abbr} OFF: ${oppOffense.ppg.toFixed(1)} PPG / ${Math.round(oppOffense.ypg)} net YPG (league ${league.ppg.toFixed(1)}/${Math.round(league.ypg)}) · proj ×${mult.toFixed(2)}`

  return { projectedPts, mult, note }
}

function gamesOf(p: Player): number {
  const st = p.stats || {}
  const f = p.fantasy
  return Math.max(1, st.gamesPlayed || f?.gamesPlayed || f?.games || 1)
}

function hasOwnEfficiencySample(p: Player): boolean {
  const st = p.stats || {}
  const g = safe(st.gamesPlayed) || safe(p.fantasy?.gamesPlayed) || 0
  if (g < 1) return false
  const pos = p.position
  if (pos === 'QB') return safe(st.passAtt) >= 20
  if (pos === 'RB') return safe(st.carries) + safe(st.targets) + safe(st.receptions) >= 15
  if (pos === 'WR' || pos === 'TE') return safe(st.targets) + safe(st.receptions) >= 10
  return false
}

type VolumeRates = {
  passAtt: number
  passYds: number
  passTDs: number
  ints: number
  carries: number
  rushYds: number
  rushTDs: number
  targets: number
  rec: number
  recYds: number
  recTDs: number
}

function volumeRatesPg(p: Player): VolumeRates {
  const st = p.stats || {}
  const g = gamesOf(p)
  return {
    passAtt: pg(safe(st.passAtt), g),
    passYds: pg(safe(st.passYds), g),
    passTDs: pg(safe(st.passTDs), g),
    ints: pg(safe(st.interceptions), g),
    carries: pg(safe(st.carries), g),
    rushYds: pg(safe(st.rushYds), g),
    rushTDs: pg(safe(st.rushTDs), g),
    targets: pg(safe(st.targets), g),
    rec: pg(safe(st.receptions), g),
    recYds: pg(safe(st.recYds), g),
    recTDs: pg(safe(st.recTDs), g),
  }
}

function scaleVolume(v: VolumeRates, factor: number): VolumeRates {
  return {
    passAtt: v.passAtt * factor,
    passYds: v.passYds * factor,
    passTDs: v.passTDs * factor,
    ints: v.ints * factor,
    carries: v.carries * factor,
    rushYds: v.rushYds * factor,
    rushTDs: v.rushTDs * factor,
    targets: v.targets * factor,
    rec: v.rec * factor,
    recYds: v.recYds * factor,
    recTDs: v.recTDs * factor,
  }
}

function addVolume(a: VolumeRates, b: VolumeRates): VolumeRates {
  return {
    passAtt: a.passAtt + b.passAtt,
    passYds: a.passYds + b.passYds,
    passTDs: a.passTDs + b.passTDs,
    ints: a.ints + b.ints,
    carries: a.carries + b.carries,
    rushYds: a.rushYds + b.rushYds,
    rushTDs: a.rushTDs + b.rushTDs,
    targets: a.targets + b.targets,
    rec: a.rec + b.rec,
    recYds: a.recYds + b.recYds,
    recTDs: a.recTDs + b.recTDs,
  }
}

function applyEfficiencyToVolume(
  volume: VolumeRates,
  backup: Player,
  fallback: Player | undefined
): {
  passYds: number
  passTDs: number
  ints: number
  rushYds: number
  rushTDs: number
  rec: number
  recYds: number
  recTDs: number
} {
  const stB = backup.stats || {}
  const stF = fallback?.stats || {}

  const ypa =
    safe(stB.passAtt) >= 10
      ? safe(stB.passYds) / Math.max(safe(stB.passAtt), 1)
      : safe(stF.passAtt) > 0
        ? safe(stF.passYds) / Math.max(safe(stF.passAtt), 1)
        : 7.0
  const passTdRate =
    safe(stB.passAtt) >= 10
      ? safe(stB.passTDs) / Math.max(safe(stB.passAtt), 1)
      : safe(stF.passAtt) > 0
        ? safe(stF.passTDs) / Math.max(safe(stF.passAtt), 1)
        : 0.04
  const intRate =
    safe(stB.passAtt) >= 10
      ? safe(stB.interceptions) / Math.max(safe(stB.passAtt), 1)
      : safe(stF.passAtt) > 0
        ? safe(stF.interceptions) / Math.max(safe(stF.passAtt), 1)
        : 0.025
  const ypc =
    safe(stB.carries) >= 8
      ? safe(stB.rushYds) / Math.max(safe(stB.carries), 1)
      : safe(stF.carries) > 0
        ? safe(stF.rushYds) / Math.max(safe(stF.carries), 1)
        : 4.2
  const rushTdRate =
    safe(stB.carries) >= 8
      ? safe(stB.rushTDs) / Math.max(safe(stB.carries), 1)
      : safe(stF.carries) > 0
        ? safe(stF.rushTDs) / Math.max(safe(stF.carries), 1)
        : 0.03
  const catchRate =
    safe(stB.targets) >= 5
      ? safe(stB.receptions) / Math.max(safe(stB.targets), 1)
      : safe(stF.targets) > 0
        ? safe(stF.receptions) / Math.max(safe(stF.targets), 1)
        : 0.65
  const ypr =
    safe(stB.receptions) >= 5
      ? safe(stB.recYds) / Math.max(safe(stB.receptions), 1)
      : safe(stF.receptions) > 0
        ? safe(stF.recYds) / Math.max(safe(stF.receptions), 1)
        : 11
  const recTdRate =
    safe(stB.receptions) >= 5
      ? safe(stB.recTDs) / Math.max(safe(stB.receptions), 1)
      : safe(stF.receptions) > 0
        ? safe(stF.recTDs) / Math.max(safe(stF.receptions), 1)
        : 0.05

  const passAtt = volume.passAtt > 0.1 ? volume.passAtt : 0
  const carries = volume.carries > 0.05 ? volume.carries : 0
  const targets =
    volume.targets > 0.05
      ? volume.targets
      : volume.rec > 0.05
        ? volume.rec / Math.max(catchRate, 0.4)
        : 0
  const rec = targets * Math.min(0.95, Math.max(0.35, catchRate))

  return {
    passYds: passAtt > 0 ? passAtt * ypa : volume.passYds,
    passTDs: passAtt > 0 ? passAtt * passTdRate : volume.passTDs,
    ints: passAtt > 0 ? passAtt * intRate : volume.ints,
    rushYds: carries > 0 ? carries * ypc : volume.rushYds,
    rushTDs: carries > 0 ? carries * rushTdRate : volume.rushTDs,
    rec,
    recYds: rec > 0 ? rec * ypr : volume.recYds,
    recTDs: rec > 0 ? rec * recTdRate : volume.recTDs,
  }
}

type DepthOverride = { projectedPts: number; note: string }

function depthOverridesByPlayer(
  players: Player[],
  settings: ScoringSettings,
  dstByAbbr: Map<string, TeamDefense>,
  league: { yaPg: number; paPg: number }
): Map<string, DepthOverride> {
  const out = new Map<string, DepthOverride>()
  const groups = new Map<string, Player[]>()

  for (const p of players) {
    if (p.position !== 'QB' && p.position !== 'RB' && p.position !== 'WR' && p.position !== 'TE')
      continue
    if (!p.team || p.team === 'FA') continue
    const key = `${p.team}|${p.position}`
    const list = groups.get(key) || []
    list.push(p)
    groups.set(key, list)
  }

  for (const [, group] of groups) {
    const sources: { p: Player; share: number; vol: VolumeRates; label: string; units: number }[] =
      []
    for (const p of group) {
      const share = releasedWorkloadShare(p.fantasy?.injuryStatus)
      if (share <= 0) continue
      const vol = scaleVolume(volumeRatesPg(p), share)
      const units = touchWorkload(p) * share
      if (units <= 0.05 && vol.passAtt < 0.5 && vol.carries < 0.5 && vol.targets < 0.5) continue
      sources.push({
        p,
        share,
        vol,
        units,
        label: `${p.name.split(' ').pop() || p.name} ${normStatus(p.fantasy?.injuryStatus)}`,
      })
    }
    if (!sources.length) continue

    // Only the primary starter being replaced — do NOT sum every inactive
    // teammate's season rates (that double/triple-counted volume for backups).
    const primarySource = [...sources].sort((a, b) => b.units - a.units)[0]
    let releasedVol = primarySource.vol

    // QB full-game attempt ceiling (prevents absurd inherited pass volume)
    if (group[0]?.position === 'QB' && releasedVol.passAtt > 38) {
      releasedVol = scaleVolume(releasedVol, 38 / releasedVol.passAtt)
    }

    const recipients = group.filter((p) => {
      if (!isRosterCandidate(p.fantasy?.injuryStatus)) return false
      return injuryFactor(p.fantasy?.injuryStatus) > 0
    })
    if (!recipients.length) continue

    // Prefer established backups; still give true handcuffs a floor share
    const weights = recipients.map((p) => Math.max(touchWorkload(p), 0.5))
    const wSum = weights.reduce((a, b) => a + b, 0) || 1
    const srcNote = primarySource.label

    const starterExpected =
      typeof primarySource.p.fantasy?.projectedPts === 'number' &&
      primarySource.p.fantasy.projectedPts > 0
        ? primarySource.p.fantasy.projectedPts
        : primarySource.p.fantasy?.avgPts || 0

    recipients.forEach((p, i) => {
      const alloc = weights[i] / wSum
      let inherited = scaleVolume(releasedVol, alloc)
      const hasVolume =
        inherited.passAtt > 0.5 ||
        inherited.carries > 0.5 ||
        inherited.targets > 0.5 ||
        inherited.rec > 0.5
      if (!hasVolume) return

      const f = p.fantasy
      if (!f || f.homeAway === 'bye' || f.opponent === 'BYE') return
      const inj = injuryFactor(f.injuryStatus)
      if (inj === 0) return

      // Soft ceiling: backup should not exceed ~90% of the starter they replace
      const posCapMult = p.position === 'QB' ? 0.9 : 0.95
      const depthCap =
        starterExpected > 0 ? Math.round(starterExpected * posCapMult * alloc * inj * 10) / 10 : 0

      if (!hasOwnEfficiencySample(p)) {
        if (starterExpected <= 0) return
        const projectedPts = Math.round(starterExpected * 0.75 * alloc * inj * 10) / 10
        if (projectedPts <= 0.1) return
        out.set(p.id, {
          projectedPts,
          note: `depth: ${srcNote} (no sample → starter proj −25%)`,
        })
        return
      }

      const scored = applyEfficiencyToVolume(inherited, p, primarySource.p)
      const oppAbbr = f.opponent
      const oppDst = oppAbbr && oppAbbr !== 'BYE' ? dstByAbbr.get(oppAbbr) : undefined
      const rates = dstRates(oppDst)
      const ydsFactor = rates ? clamp(rates.yaPg / Math.max(league.yaPg, 1), 0.7, 1.35) : 1
      const tdFactor = rates ? clamp(rates.paPg / Math.max(league.paPg, 1), 0.7, 1.35) : 1

      const adj = {
        passYds: scored.passYds * ydsFactor,
        passTDs: scored.passTDs * tdFactor,
        ints: scored.ints,
        rushYds: scored.rushYds * ydsFactor,
        rushTDs: scored.rushTDs * tdFactor,
        rec: scored.rec,
        recYds: scored.recYds * ydsFactor,
        recTDs: scored.recTDs * tdFactor,
      }

      let pts = scoreSkillRates(adj, p.position, settings) * inj
      pts = Math.round(pts * 10) / 10

      // Cap runaway efficiency×volume (e.g. backup TD rate on full starter attempts)
      if (depthCap > 0 && pts > depthCap) pts = depthCap

      const own = f.projectedPts || 0
      if (pts < own) pts = own

      const volBits: string[] = []
      if (inherited.passAtt >= 1) volBits.push(`${inherited.passAtt.toFixed(0)} att`)
      if (inherited.carries >= 1) volBits.push(`${inherited.carries.toFixed(0)} car`)
      if (inherited.targets >= 1) volBits.push(`${inherited.targets.toFixed(0)} tgt`)

      out.set(p.id, {
        projectedPts: pts,
        note: `depth vol ${volBits.join('/')} from ${srcNote} (own efficiency)`,
      })
    })
  }

  return out
}

/** Recompute projectedPts for all players and DST from matchup rates + depth. */
export function applyMatchupProjections(lake: DataLake, settings: ScoringSettings): DataLake {
  const defenses = lake.defenses || []
  const offenses = lake.teamOffenses || []
  const dstLeague = leagueDstAverages(defenses)
  const offLeague = leagueOffenseAverages(offenses)

  const dstByAbbr = new Map(defenses.map((d) => [d.abbreviation, d]))
  const offByAbbr = new Map(
    offenses.map((o) => {
      const s = o.stats || {}
      const g = Math.max(1, s.gamesPlayed || 1)
      const ppg = s.pointsPerGame ?? (s.totalPoints != null ? s.totalPoints / g : 0)
      const ypg = s.yardsPerGame ?? 0
      return [
        o.abbreviation,
        {
          ppg,
          ypg,
          abbr: o.abbreviation,
          label: o.rpsLabel,
        },
      ] as const
    })
  )

  // First pass: matchup + own injury
  let players: Player[] = (lake.players || []).map((p) => {
    const f = p.fantasy
    if (!f) return p
    const oppAbbr = f.opponent
    const oppDst = oppAbbr && oppAbbr !== 'BYE' ? dstByAbbr.get(oppAbbr) : undefined
    const { projectedPts, mult, note } = projectPlayer(p, oppDst, dstLeague, settings)
    return {
      ...p,
      fantasy: {
        ...f,
        projectedPts,
        matchupMultiplier: mult,
        matchupNote: note ?? f.matchupNote,
        oppDstGrade: oppDst?.grade ?? f.oppDstGrade,
      },
    }
  })

  // Depth input: out players carry full-health expectation for -25% fallback
  const depthInput = players.map((p) => {
    const f = p.fantasy
    if (!f || injuryFactor(f.injuryStatus) !== 0) return p
    const oppAbbr = f.opponent
    const oppDst = oppAbbr && oppAbbr !== 'BYE' ? dstByAbbr.get(oppAbbr) : undefined
    const fake = { ...p, fantasy: { ...f, injuryStatus: 'Active' as const } }
    const { projectedPts } = projectPlayer(fake, oppDst, dstLeague, settings)
    return { ...p, fantasy: { ...f, projectedPts } }
  })

  const depth = depthOverridesByPlayer(depthInput, settings, dstByAbbr, dstLeague)
  if (depth.size) {
    players = players.map((p) => {
      const over = depth.get(p.id)
      const f = p.fantasy
      if (!over || !f) return p
      if (injuryFactor(f.injuryStatus) === 0) return p
      return {
        ...p,
        fantasy: {
          ...f,
          projectedPts: over.projectedPts,
          matchupNote: [f.matchupNote, over.note].filter(Boolean).join(' · '),
        },
      }
    })
  }

  const nextDefenses: TeamDefense[] = defenses.map((d) => {
    const f = d.fantasy
    if (!f) return d
    const oppAbbr = f.opponent
    const opp = oppAbbr && oppAbbr !== 'BYE' ? offByAbbr.get(oppAbbr) ?? null : null
    const { projectedPts, mult, note } = projectDst(d, opp, offLeague)
    return {
      ...d,
      fantasy: {
        ...f,
        projectedPts,
        matchupMultiplier: mult,
        matchupNote: note ?? f.matchupNote,
        oppOffenseRps: f.oppOffenseRps,
      },
    }
  })

  return { ...lake, players, defenses: nextDefenses }
}
