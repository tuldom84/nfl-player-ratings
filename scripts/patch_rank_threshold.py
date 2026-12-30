import re
from pathlib import Path

path = Path('src/features/PlayerDetail.tsx')
t = path.read_text()

NEW_HELPER = r'''/** Resolve team games played (never fall back to the player's own GP alone). */
function resolveTeamGames(p: Player, teamMates: Player[]): number {
  const s = (p.stats || {}) as Record<string, number | undefined>
  const f = p.fantasy
  const own = s.teamGamesPlayed || f?.teamGamesPlayed || 0
  if (own > 0) return own
  let maxTg = 0
  for (const m of teamMates) {
    const ms = (m.stats || {}) as Record<string, number | undefined>
    const mf = m.fantasy
    const tg = ms.teamGamesPlayed || mf?.teamGamesPlayed || 0
    const gp = ms.gamesPlayed || mf?.gamesPlayed || mf?.games || 0
    if (tg > maxTg) maxTg = tg
    if (gp > maxTg) maxTg = gp
  }
  return Math.max(1, maxTg)
}

function gamesPlayedOf(p: Player): number {
  const s = (p.stats || {}) as Record<string, number | undefined>
  const f = p.fantasy
  return Math.max(0, s.gamesPlayed || f?.gamesPlayed || f?.games || 0)
}

/**
 * Detail-page stat-rank eligibility:
 * - QB: primary per team (most GS, then GP) OR >=33% of team games
 * - Other positions: >=33% of team games only
 */
function eligibleForStatRank(p: Player, samePos: Player[]): boolean {
  const team = p.team || 'FA'
  const teamMates = samePos.filter((x) => (x.team || 'FA') === team)
  const gp = gamesPlayedOf(p)
  const teamGames = resolveTeamGames(p, teamMates.length ? teamMates : [p])
  if (teamGames > 0 && gp / teamGames >= 1 / 3) return true

  if (p.position !== 'QB') return false

  const score = (q: Player) => {
    const qs = (q.stats || {}) as Record<string, number | undefined>
    const gs = qs.gamesStarted || 0
    return gs * 1000 + gamesPlayedOf(q)
  }
  let best = teamMates[0] || p
  let bestScore = -1
  for (const q of teamMates) {
    const sc = score(q)
    if (sc > bestScore) {
      bestScore = sc
      best = q
    }
  }
  return best?.id === p.id
}

'''

if 'function eligibleForStatRank' in t and 'playerRankEligible' in t and "*N/A" in t:
    print('already patched')
    raise SystemExit(0)

m = re.search(
    r'/\*\* QBs eligible for detail-page stat ranks[\s\S]*?\nfunction qbEligibleForStatRank[\s\S]*?\n\}\n\n(?=function peerStatsForRank)',
    t,
)
if m:
    t = t[: m.start()] + NEW_HELPER + t[m.end() :]
elif 'function eligibleForStatRank' not in t:
    t = t.replace('function peerStatsForRank', NEW_HELPER + 'function peerStatsForRank', 1)

NEW_PEERS = '''  const samePosPlayers = useMemo(() => {
    if (!data || !player) return []
    return data.players.filter((p) => p.position === player.position)
  }, [data, player])

  const peers = useMemo(() => {
    return samePosPlayers.filter((p) => eligibleForStatRank(p, samePosPlayers))
  }, [samePosPlayers])

  const playerRankEligible = useMemo(() => {
    if (!player) return false
    return eligibleForStatRank(player, samePosPlayers)
  }, [player, samePosPlayers])

'''

t2, n = re.subn(
    r'  const peers = useMemo\(\(\) => \{[\s\S]*?\}, \[data, player\]\)\n',
    NEW_PEERS,
    t,
    count=1,
)
if n != 1 and 'samePosPlayers' not in t:
    raise SystemExit('peers block not replaced')
t = t2 if n == 1 else t

t3, n3 = re.subn(
    r'  const rpsRankMap = useMemo\(\(\) => \{[\s\S]*?\}, \[peers, player\]\)\n',
    '  const rpsRankMap = useMemo(() => {\n    return rankByField(peers, (p) => p.rps)\n  }, [peers])\n',
    t,
    count=1,
)
t = t3 if n3 else t

if 'playerRankEligible\n    ? withStatRanks' not in t:
    t = t.replace(
        '  const rankedRows = withStatRanks(baseRows, peerPayload, peers.length)\n',
        '  const rankedRows = playerRankEligible\n'
        '    ? withStatRanks(baseRows, peerPayload, peers.length)\n'
        '    : baseRows.map((row) => ({ ...row, rank: undefined, of: undefined }))\n',
        1,
    )

t = t.replace(
    "{row.rank != null ? `#${row.rank}` : '—'}",
    "{row.noRank ? '—' : row.rank != null ? `#${row.rank}` : '*N/A'}",
    1,
)

t4, n4 = re.subn(
    r"Season totals, per-game averages, and rank among \{posPool\}\{' '}\s*\n\s*\{player\.position === 'QB'[\s\S]*?: `\$\{player\.position\}s`\}",
    "Season totals, per-game averages, and rank among {posPool} qualifying{' '}\n"
    "        {player.position}s\n"
    "        {!playerRankEligible && (\n"
    "          <span className=\"text-amber-500/90\"> · this player is below the rank threshold (*N/A)</span>\n"
    "        )}",
    t,
    count=1,
)
t = t4 if n4 else t

t5, n5 = re.subn(
    r'<strong className="text-slate-400">Stat rank</strong> is among[\s\S]*?Lower is better for turnovers / points & yards allowed\.',
    '<strong className="text-slate-400">Stat rank</strong> only includes players who meet the\n'
    '        playing-time threshold: <strong className="text-slate-400">QBs</strong> — one primary\n'
    '        starter per team (most starts, then games played), or any QB with ≥33% of team games;{\' \'}\n'
    '        <strong className="text-slate-400">other positions</strong> — ≥33% of team games. Players\n'
    '        below the threshold show <strong className="text-slate-400">*N/A</strong>. Pool size for\n'
    '        this page: {posPool} {player.position}s. #1 = best; lower is better for turnovers / points\n'
    '        & yards allowed.',
    t,
    count=1,
)
t = t5 if n5 else t

path.write_text(t)
text = path.read_text()
assert 'eligibleForStatRank' in text
assert '*N/A' in text
assert 'playerRankEligible' in text
print('patched ok', path.stat().st_size)
