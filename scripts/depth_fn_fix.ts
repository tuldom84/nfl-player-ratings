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
