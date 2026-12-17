// Economy + difficulty simulation for Tank Duels (Phase 1: duels only).
//
//   node tools/economy-sim.mjs              (median player, 40 runs)
//   node tools/economy-sim.mjs --skill 0.4  (hit rate 0..1: 0.4 casual, 0.5 typical, 0.6 sharp)
//   node tools/economy-sim.mjs --runs 100 --hours 60 --trace
//   node tools/economy-sim.mjs --table      (duel win chance: every line at level N vs duel level L)
//
// It uses the game's own numbers and code: config.js (ECONOMY, UPGRADES, BOTS, BOT_SCALING,
// MATCH, GAME), loadout.js (statsFor, botStats, powerRating, tierOf) and economy.js (prices,
// payouts). Only the fighting is a model: each round the player focuses one bot at a time
// while every live bot shoots back; damage per second = cannon damage / reload x hit rate x
// zone factor, plus a napalm share; each side gets a random "how well this round went"
// factor. Bot hit rate rises with the duel level as their aim error shrinks (BOTS.aimError).
// The simulated player picks its duel level like a sensible player (see choose()), then
// spends everything on the upgrade with the best Power gain per coin (respecting the Wins
// gates), and repeats.
import { BOTS, BOT_SCALING, ECONOMY, GAME, MATCH, UPGRADES } from '../src/config.js'
import { botCount, botStats, powerRating, statsFor, tierOf } from '../src/loadout.js'
import { duelReward, upgradeCost } from '../src/economy.js'

// --- Options ---------------------------------------------------------------------------------
const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? Number(process.argv[i + 1]) : def
}
const SKILL = arg('skill', 0.5) // the player's hit rate
const RUNS = arg('runs', 40)
const MAX_HOURS = arg('hours', 40)
const TRACE = process.argv.includes('--trace')
// Try values without editing config (they patch the live config objects the game code reads):
//   --duelWin 40 --growth 1.1 --costGrowth 1.13 --botGrowth 1.12 --extra 0.6 --gates 0,3,10,25,50 --costScale 1
const set = (obj, key, name) => {
  const v = arg(name, null)
  if (v !== null) obj[key] = v
}
set(ECONOMY, 'duelWin', 'duelWin')
set(ECONOMY, 'growth', 'growth')
set(UPGRADES, 'costGrowth', 'costGrowth')
set(BOT_SCALING, 'growth', 'botGrowth')
set(BOT_SCALING, 'perExtraBot', 'extra')
{
  const i = process.argv.indexOf('--gates')
  if (i > 0) UPGRADES.tierWins = process.argv[i + 1].split(',').map(Number)
  const scale = arg('costScale', 1)
  if (scale !== 1) for (const l of Object.values(UPGRADES.lines)) l.baseCost = Math.round(l.baseCost * scale)
}

// --- Model constants ---------------------------------------------------------------------------
const ZONE = 0.9 // average hit-location multiplier (damage.js zones, ricochets) seen in play
const NAPALM_SHARE = 0.15 // napalm adds about this share of cannon DPS in a real fight
const BOT_HIT = (level) => {
  // Aim error shrinks from BOTS.aimError.start to .end over its rounds: map to a hit rate.
  const k = Math.min(1, (level - 1) / BOTS.aimError.rounds)
  return 0.24 + 0.26 * k
}
const LUCK_PLAYER = 0.35 // log-normal spread of a round's performance
const LUCK_BOT = 0.25
const OVERHEAD = { perRound: GAME.roundIntro + GAME.roundOutro, perDuel: 25, perPurchase: 2.5 } // s: intros, results, Launch Pad trip, shopping

const LINES = Object.keys(UPGRADES.lines)
// In a fight with several bots, cover and line of sight mean they are not all firing all
// the time: a second bot adds this share of a bot's fire, a third the same again.
const CROSSFIRE = 0.55

function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const gauss = (r) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r())

function dps(stats, hit) {
  const c = stats.weapons.cannon
  return (c.damage / c.reload) * hit * ZONE * (1 + NAPALM_SHARE)
}

// One round: { won, time, kills }.
function round(P, L, r) {
  const B = botStats(L)
  const n = botCount(L)
  const fp = Math.exp(gauss(r) * LUCK_PLAYER)
  const fb = Math.exp(gauss(r) * LUCK_BOT)
  const myDps = dps(P, SKILL) * fp
  const botDps = dps(B, BOT_HIT(L)) * fb
  let hp = P.hp
  const bots = Array.from({ length: n }, () => B.hp)
  let t = 0
  let kills = 0
  const dt = 0.25
  while (t < MATCH.roundTime) {
    const alive = bots.filter((h) => h > 0).length
    if (!alive || hp <= 0) break
    const i = bots.findIndex((h) => h > 0)
    bots[i] -= myDps * dt
    if (bots[i] <= 0) kills++
    hp -= botDps * (1 + (alive - 1) * CROSSFIRE) * dt
    t += dt
  }
  const left = bots.filter((h) => h > 0)
  let won
  if (!left.length) won = true
  else if (hp <= 0) won = false
  else won = hp / P.hp > left.reduce((a, h) => a + h / B.hp, 0) / n // time up: more armour left
  return { won, time: t, kills }
}

function duel(P, L, r) {
  let you = 0
  let foe = 0
  let time = OVERHEAD.perDuel
  let coins = 0
  const R = duelReward(L)
  while (you < MATCH.pointsToWin && foe < MATCH.pointsToWin) {
    const o = round(P, L, r)
    time += o.time + OVERHEAD.perRound
    coins += Math.round(R * ECONOMY.kill) * o.kills
    if (o.won) {
      you++
      coins += Math.round(R * ECONOMY.roundWin)
    } else foe++
  }
  const won = you > foe
  coins += won ? R : Math.round(R * ECONOMY.lossShare)
  return { won, time, coins }
}

// Spend everything: best Power per coin first, until nothing is affordable.
function shop(st) {
  let bought = 0
  for (;;) {
    const base = powerRating(statsFor(st.levels))
    let best = null
    for (const line of LINES) {
      const lv = st.levels[line]
      const cost = upgradeCost(line, lv)
      if (cost === null || cost > st.coins) continue
      if (st.wins < UPGRADES.tierWins[tierOf(lv + 1)]) continue
      const gain = powerRating(statsFor({ ...st.levels, [line]: lv + 1 })) - base
      const value = (gain + 0.5) / cost // +0.5: lines with a tiny Power effect still get bought
      if (!best || value > best.value) best = { line, cost, value }
    }
    if (!best) return bought
    st.coins -= best.cost
    st.levels[best.line]++
    bought++
  }
}

// Which duel level to fight ({ level, p }), re-chosen whenever the tank or the top level
// changes: push the top level while the win chance there is at least PUSH, otherwise farm
// the unlocked level that pays the most coins per hour (the Launch Pad lets you replay any).
const PUSH = 0.45
function choose(st, r) {
  const P = statsFor(st.levels)
  const est = (L) => {
    let w = 0
    let coins = 0
    let time = 0
    for (let i = 0; i < 24; i++) {
      const d = duel(P, L, r)
      if (d.won) w++
      coins += d.coins
      time += d.time
    }
    return { level: L, p: w / 24, rate: coins / time }
  }
  const top = est(st.top)
  if (top.p >= PUSH) return top
  let best = top
  for (let L = st.top - 1; L >= Math.max(1, st.top - 10); L--) {
    const e = est(L)
    if (e.rate > best.rate) best = e
  }
  return best
}

function play(seed) {
  const r = rng(seed)
  // top: the highest duel level unlocked (the game's saved round).
  const st = { coins: ECONOMY.tutorialReward, wins: 0, top: 1, levels: Object.fromEntries(LINES.map((l) => [l, 1])), t: 0 }
  const log = [] // per hour
  const tierAt = {} // 'Mk II' -> hours when every line reached it
  let hourStats = { duels: 0, wins: 0, coins: 0 }
  let nextHour = 3600
  let maxedAt = null
  let pick = null
  while (st.t < MAX_HOURS * 3600) {
    pick ??= choose(st, r)
    const P = statsFor(st.levels)
    const d = duel(P, pick.level, r)
    st.t += d.time
    st.coins += d.coins
    hourStats.duels++
    hourStats.coins += d.coins
    if (d.won) {
      st.wins++ // every duel won counts toward the Mk gates, replays included
      hourStats.wins++
      if (pick.level === st.top) {
        st.top++
        pick = null
      }
    }
    const bought = shop(st)
    st.t += bought * OVERHEAD.perPurchase
    if (bought) pick = null
    const minTier = Math.min(...LINES.map((l) => tierOf(st.levels[l])))
    for (let k = 1; k <= minTier; k++) tierAt[UPGRADES.tierNames[k]] ??= st.t / 3600
    if (maxedAt === null && LINES.every((l) => st.levels[l] >= UPGRADES.maxLevel)) maxedAt = st.t / 3600
    while (st.t >= nextHour) {
      log.push({ hour: nextHour / 3600, level: `${pick?.level ?? st.top}/${st.top}`, wins: st.wins, power: powerRating(statsFor(st.levels)), botPower: powerRating(botStats(st.top)), sumLevels: LINES.reduce((a, l) => a + st.levels[l], 0), ...hourStats })
      hourStats = { duels: 0, wins: 0, coins: 0 }
      nextHour += 3600
    }
    if (maxedAt !== null && st.t > (maxedAt + 1) * 3600) break
  }
  return { maxedAt, tierAt, log, final: st }
}

// --- Win-chance table ----------------------------------------------------------------------------
if (process.argv.includes('--table')) {
  const r = rng(7)
  const levels = [1, 5, 6, 10, 11, 15, 16, 20, 21, 25]
  const duels = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 14, 16, 18, 20, 22, 25, 28, 31, 35]
  console.log(`\nDuel win % (hit rate ${SKILL}), rows: every line at level N (Mk), columns: duel level`)
  console.log('lvl(Mk)  power | ' + duels.map((L) => String(L).padStart(4)).join(''))
  for (const lv of levels) {
    const P = statsFor(Object.fromEntries(LINES.map((l) => [l, lv])))
    let row = `${String(lv).padStart(3)}(${UPGRADES.tierNames[tierOf(lv)].slice(3)})`.padEnd(8) + String(powerRating(P)).padStart(6) + ' | '
    for (const L of duels) {
      let w = 0
      for (let i = 0; i < 200; i++) if (duel(P, L, r).won) w++
      row += String(Math.round(w / 2)).padStart(4)
    }
    console.log(row)
  }
  console.log('bots/power       | ' + duels.map((L) => String(botCount(L)).padStart(4)).join(''))
  process.exit(0)
}

// --- Run -----------------------------------------------------------------------------------------
const runs = Array.from({ length: RUNS }, (_, i) => play(1000 + i))
const q = (arr, p) => {
  const s = arr.filter((x) => x !== null && x !== undefined).sort((a, b) => a - b)
  if (!s.length) return null
  return s[Math.min(s.length - 1, Math.floor(p * s.length))]
}
const fmt = (h) => (h === null || h === undefined ? `>${MAX_HOURS}h` : `${h.toFixed(1)}h`)
const maxed = runs.map((r) => r.maxedAt)
console.log(`\nTank Duels economy sim · ${RUNS} players · hit rate ${SKILL} · duelWin ${ECONOMY.duelWin} x${ECONOMY.growth}/lvl · costGrowth ${UPGRADES.costGrowth} · bots x${BOT_SCALING.growth}/lvl, x${BOT_SCALING.perExtraBot}/extra bot · gates ${UPGRADES.tierWins}`)
console.log(`Everything maxed: median ${fmt(q(maxed, 0.5))} (fastest 10% ${fmt(q(maxed, 0.1))}, slowest 10% ${fmt(q(maxed, 0.9))}; ${maxed.filter((x) => x === null).length} never within ${MAX_HOURS}h)`)
for (const name of UPGRADES.tierNames.slice(1)) console.log(`  every line at ${name.padEnd(6)}: median ${fmt(q(runs.map((r) => r.tierAt[name]), 0.5))}`)

// The median-ish player's hour-by-hour view.
const mid = runs.slice().sort((a, b) => (a.maxedAt ?? 1e9) - (b.maxedAt ?? 1e9))[Math.floor(RUNS / 2)]
console.log('\n hour | duel play/top | wins | win%  | coins/h | power | bot power (top) | levels')
for (const h of mid.log) {
  console.log(` ${String(h.hour).padStart(4)} | ${String(h.level).padStart(13)} | ${String(h.wins).padStart(4)} | ${String(Math.round((100 * h.wins) / Math.max(1, h.duels))).padStart(4)}% | ${String(h.coins).padStart(7)} | ${String(h.power).padStart(5)} | ${String(h.botPower).padStart(17)} | ${h.sumLevels}/125`)
}
if (TRACE) console.log(JSON.stringify(mid.final, null, 1))
