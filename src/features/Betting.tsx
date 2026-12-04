import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useDataLake } from '../hooks/useDataLake'
import { projectWeekGames } from '../lib/scoreProjection'
import BettingLog from './BettingLog'
import DataLoadError from '../components/DataLoadError'

/**
 * Model line from scores rounded to the nearest point.
 * Raw margin stays in parentheses. e.g. NO -2(+2.7)
 */
function formatSpread(home: string, away: string, homeScore: number, awayScore: number): string {
  const margin = Math.round(homeScore) - Math.round(awayScore)
  const raw = homeScore - awayScore
  if (margin === 0) return `PICK(+${raw.toFixed(1)})`
  const fav = margin > 0 ? home : away
  return `${fav} -${Math.abs(margin)}(+${Math.abs(raw).toFixed(1)})`
}

export default function Betting() {
  const { data, loading, error } = useDataLake()

  const games = useMemo(() => (data ? projectWeekGames(data) : []), [data])
  const week = data?.meta.projectionWeek || data?.meta.week

  if (loading) {
    return <div className="p-6 text-slate-400">Loading projections…</div>
  }
  if (error) {
    return <DataLoadError message={error} />
  }

  return (
    <div className="px-4 lg:px-6 pt-4 pb-8">
      <h1 className="text-2xl font-bold mb-1">Betting</h1>
      <p className="text-xs text-slate-500 mb-4">
        Week {week} projected scores · tap a game for full breakdown
      </p>

      <details className="rounded-xl border border-slate-800 bg-slate-900/50 mb-4 text-[11px] text-slate-400 leading-relaxed">
        <summary className="cursor-pointer px-3 py-2.5 text-slate-300">
          <strong>Model:</strong> TD/FG/XP scoring with matchup, QB, and turnover adjustments
        </summary>
        <p className="border-t border-slate-800 px-3 py-2.5">
        Team score = matchup-adjusted
        offensive TDs × 6 + FG × 3 + XP × 1 + DST safeties × 2, then{' '}
        <strong className="text-slate-300">−1 conversion friction</strong> (missed XP /
        2PT noise), then{' '}
        <strong className="text-slate-300">+2.5 home-field</strong>, plus a small{' '}
        <strong className="text-slate-300">QB quality boost</strong>{' '}
        of (RPS/100) × (pass TD/g − INT/g), then{' '}
        <strong className="text-slate-300">net TO differential</strong>:{' '}
        (team TOD/g − opponent TOD/g) × 1.75 is added to that team and subtracted from the
        opponent. TOD/g = takeaways/g − giveaways/g. Injury on TD/FG rates only:
        Questionable or day-to-day −10%, Doubtful −30%. Out, IR, and suspension are not
        penalized. RB/WR/TE TDs/g are multiplied by availability (games played / team
        games). The QB is not — only the 10% (questionable or day-to-day) or 30% (doubtful)
        injury cut. If the player TD sum is under 85% of the team's offensive TDs/g, raw TDs
        is the average of those two before the matchup factor. XP equals adjusted TDs (1 per TD).
        Pass/rec TDs counted once (no double-count of QB pass TDs).
        Spreads shown from each score rounded to the nearest point, with the raw margin in parentheses.
        </p>
      </details>

      {/* Weekly history first so it is not buried under this week's card list */}
      <BettingLog predictions={data?.gamePredictions || []} />

      <h2 className="text-sm font-semibold text-slate-400 uppercase tracking-wide mt-8 mb-3">
        Week {week} projections
      </h2>

      {!games.length && (
        <p className="text-sm text-slate-500 text-center py-8">No games found for this week</p>
      )}

      <ul className="space-y-3">
        {games.map((g) => {
          const homeWin = g.winner === g.home
          const awayWin = g.winner === g.away
          const pick = g.winner === 'TIE' ? 'TIE' : g.winner
          const spreadLabel = formatSpread(g.home, g.away, g.homeScore, g.awayScore)
          return (
            <li key={`${g.away}@${g.home}`}>
              <Link
                to={`/betting/${g.away}/${g.home}`}
                className="block rounded-xl border border-slate-800 bg-slate-900/80 overflow-hidden active:border-emerald-700/50"
              >
                <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800/80 bg-slate-950/40">
                  <span className="text-[10px] uppercase tracking-wide text-slate-500">
                    {g.away} @ {g.home}
                  </span>
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                      g.winner === 'TIE'
                        ? 'bg-slate-800 text-slate-300'
                        : 'bg-emerald-900/50 text-emerald-300'
                    }`}
                  >
                    Pick {pick}
                  </span>
                </div>

                <div className="px-3 pt-3 pb-2">
                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                    <div
                      className={`text-base font-semibold ${
                        awayWin ? 'text-emerald-300' : 'text-slate-100'
                      }`}
                    >
                      {g.away}
                    </div>
                    <div className="text-center min-w-[6.5rem]">
                      <div className="text-2xl font-bold tabular-nums leading-tight">
                        <span className={awayWin ? 'text-emerald-300' : 'text-slate-100'}>
                          {g.awayScore.toFixed(1)}
                        </span>
                        <span className="text-slate-600 mx-1">–</span>
                        <span className={homeWin ? 'text-emerald-300' : 'text-slate-100'}>
                          {g.homeScore.toFixed(1)}
                        </span>
                      </div>
                    </div>
                    <div
                      className={`text-base font-semibold text-right ${
                        homeWin ? 'text-emerald-300' : 'text-slate-100'
                      }`}
                    >
                      {g.home}
                    </div>
                  </div>
                  <div className="text-center mt-1.5 text-xs text-slate-300 tabular-nums">
                    O/U {g.total.toFixed(1)}
                    {' · '}
                    {spreadLabel}
                  </div>
                </div>

                <div className="border-t border-slate-800/80 px-3 py-2 grid grid-cols-[auto_repeat(4,minmax(0,1fr))] gap-x-2 gap-y-0.5 text-[11px] tabular-nums">
                  <span className="text-slate-500" />
                  <span className="text-center text-slate-500">TD</span>
                  <span className="text-center text-slate-500">FG</span>
                  <span className="text-center text-slate-500">XP</span>
                  <span className="text-center text-slate-500" title="Safeties">Safeties</span>
                  <span className={awayWin ? 'text-emerald-400 font-medium' : 'text-slate-400'}>
                    {g.away}
                  </span>
                  <span className="text-center text-slate-300">{g.awayTds.toFixed(1)}</span>
                  <span className="text-center text-slate-300">{g.awayFg.toFixed(1)}</span>
                  <span className="text-center text-slate-300">{g.awayXp.toFixed(1)}</span>
                  <span className="text-center text-slate-300">{g.awaySafeties.toFixed(2)}</span>
                  <span className={homeWin ? 'text-emerald-400 font-medium' : 'text-slate-400'}>
                    {g.home}
                  </span>
                  <span className="text-center text-slate-300">{g.homeTds.toFixed(1)}</span>
                  <span className="text-center text-slate-300">{g.homeFg.toFixed(1)}</span>
                  <span className="text-center text-slate-300">{g.homeXp.toFixed(1)}</span>
                  <span className="text-center text-slate-300">{g.homeSafeties.toFixed(2)}</span>
                </div>
              </Link>
            </li>
          )
        })}
      </ul>

    </div>
  )
}
