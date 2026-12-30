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
    const sources: { p: Player; share: number; vol: VolumeRates; label: string }[] = []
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
        label: `${p.name.split(' ').pop() || p.name} ${normStatus(p.fantasy?.injuryStatus)}`,
      })
    }
    if (!sources.length) continue

    let releasedVol = sources[0].vol
    for (let i = 1; i < sources.length; i++) releasedVol = addVolume(releasedVol, sources[i].vol)
    const primarySource = [...sources].sort(
      (a, b) => touchWorkload(b.p) * b.share - touchWorkload(a.p) * a.share
    )[0]

    const recipients = group.filter((p) => {
      if (!isRosterCandidate(p.fantasy?.injuryStatus)) return false
      return injuryFactor(p.fantasy?.injuryStatus) > 0
    })
    if (!recipients.length) continue

    const weights = recipients.map((p) => Math.max(touchWorkload(p), 0.35))
    const wSum = weights.reduce((a, b) => a + b, 0) || 1
    const srcNote =
      sources.length <= 2
        ? sources.map((s) => s.label).join(', ')
        : `${sources.slice(0, 2).map((s) => s.label).join(', ')} +${sources.length - 2}`

    recipients.forEach((p, i) => {
      const alloc = weights[i] / wSum
      const inherited = scaleVolume(releasedVol, alloc)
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

      if (!hasOwnEfficiencySample(p)) {
        const base =
          typeof primarySource.p.fantasy?.projectedPts === 'number' &&
          primarySource.p.fantasy.projectedPts > 0
            ? primarySource.p.fantasy.projectedPts
            : primarySource.p.fantasy?.avgPts || 0
        if (base <= 0) return
        const projectedPts = Math.round(base * 0.75 * alloc * inj * 10) / 10
        if (projectedPts <= 0.1) return
        out.set(p.id, {
          projectedPts,
          note: `depth: ${srcNote} (no sample -> starter proj -25%)`,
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
