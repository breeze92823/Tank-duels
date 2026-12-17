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
import { BOSS, BOTS, BOT_SCALING, DEFAULT_LOADOUT, ECONOMY, GAME, HUNT, MATCH, PAINTS, UPGRADES, WEAPONS } from '../src/config.js'
import { botCount, botStats, duelLineup, huntStage, isBossLevel, powerRating, statsFor, tierOf } from '../src/loadout.js'
import { duelReward, huntReward, upgradeCost } from '../src/economy.js'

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
set(BOSS, 'hp', 'bossHp')
set(BOSS, 'damage', 'bossDamage')
set(HUNT, 'growth', 'huntGrowth')
set(HUNT, 'start', 'huntStart')
set(HUNT.reward, 'stage', 'huntPay')
set(HUNT.reward, 'growth', 'huntPayGrowth')
// Which modes the simulated player plays: duel (default) | hunt | best (each time it
// re-chooses: whichever pays more coins per hour, pushing new levels / stages preferred).
// Collecting: spare coins (upgrades gated or maxed) buy unowned Arsenal items, then paints.
// Off with --noCollect (upgrades and the best support item only).
const COLLECT = !process.argv.includes('--noCollect')
const ARSENAL = Object.entries(WEAPONS).filter(([, w]) => w.price > 0).sort((a, b) => a[1].price - b[1].price)
const PAINT_LIST = Object.entries(PAINTS).filter(([, p]) => p.cost > 0).sort((a, b) => a[1].cost - b[1].cost)
const loadoutOf = (st) => ({ ...DEFAULT_LOADOUT, support: st.support })
const MODE = (() => {
  const i = process.argv.indexOf('--mode')
  return i > 0 ? process.argv[i + 1] : 'duel'
})()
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
  const c = stats.weapons[DEFAULT_LOADOUT.main]
  return (c.damage / c.reload) * hit * ZONE * (1 + NAPALM_SHARE)
}

// One round: { won, time, kills }. The duel's lineup (loadout.js duelLineup): bot types
// have their own armour and a cannon damage that stands for their weapons (their Power
// matches a standard bot's). The boss: its phase shields add armour, its rage (last phase)
// shortens its reload.
function round(P, L, r) {
  const lineup = duelLineup(L).bots
  const fp = Math.exp(gauss(r) * LUCK_PLAYER)
  const fb = Math.exp(gauss(r) * LUCK_BOT)
  const myDps = dps(P, SKILL) * fp
  const bots = lineup.map((b) => {
    const max = b.stats.hp * (b.boss ? 1 + BOSS.shieldShare * BOSS.phases.length : 1)
    return { hp: max, max, dps: dps(b.stats, BOT_HIT(L)) * fb, boss: b.boss }
  })
  let hp = P.hp
  let t = 0
  let kills = 0
  const dt = 0.25
  while (t < MATCH.roundTime) {
    const alive = bots.filter((b) => b.hp > 0)
    if (!alive.length || hp <= 0) break
    alive[0].hp -= myDps * dt
    if (alive[0].hp <= 0) kills++
    alive.forEach((b, i) => {
      const rage = b.boss && b.hp < b.max * BOSS.phases[BOSS.phases.length - 1] ? 1 / BOSS.rage.reload : 1
      hp -= b.dps * rage * (i === 0 ? 1 : CROSSFIRE) * dt
    })
    t += dt
  }
  const left = bots.filter((b) => b.hp > 0)
  let won
  if (!left.length) won = true
  else if (hp <= 0) won = false
  else won = hp / P.hp > left.reduce((a, b) => a + b.hp / b.max, 0) / bots.length // time up: more armour left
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
  coins += won ? R * (isBossLevel(L) ? BOSS.reward : 1) : Math.round(R * ECONOMY.lossShare)
  return { won, time, coins }
}

// One Bot Hunt stage: { won, time, coins }. Waves in order, at most HUNT.maxAlive bots in
// play (the rest come in every spawnGap), each bot needs APPROACH s to drive in before it
// fights; the player focuses the oldest; armour carries over, the crate heals between
// waves, one revive; the boss wave adds the boss's shields, rage and summons.
const APPROACH = 4
function hunt(P, S, r) {
  const h = huntStage(S)
  const R = huntReward(S)
  const hit = BOT_HIT(1 + Math.min(1, (S - 1) / 6) * BOTS.aimError.rounds)
  let hp = P.hp
  let revive = 1
  let t = OVERHEAD.perDuel + GAME.roundIntro + GAME.roundOutro
  let coins = 0
  const dt = 0.25
  for (let w = 0; w < h.waves.length; w++) {
    const fp = Math.exp(gauss(r) * LUCK_PLAYER)
    const fb = Math.exp(gauss(r) * LUCK_BOT)
    const myDps = dps(P, SKILL) * fp
    const mk = (b) => {
      const max = b.stats.hp * (b.boss ? 1 + BOSS.shieldShare * BOSS.phases.length : 1)
      return { hp: max, max, dps: dps(b.stats, hit) * fb, boss: b.boss, bounty: HUNT.bounty[b.boss ? 'boss' : b.type] ?? 1, ready: 0 }
    }
    const queue = [...h.waves[w], ...(h.boss && w === h.waves.length - 1 ? h.summon : [])].map(mk)
    const alive = []
    let spawnT = 0
    while ((queue.length || alive.length) && t < 3600) {
      spawnT -= dt
      if (queue.length && alive.length < HUNT.maxAlive && spawnT <= 0) {
        const b = queue.shift()
        b.ready = t + APPROACH
        alive.push(b)
        spawnT = HUNT.spawnGap
      }
      const live = alive.filter((b) => b.ready <= t)
      if (live.length) {
        live[0].hp -= myDps * dt
        live.forEach((b, i) => {
          const rage = b.boss && b.hp < b.max * BOSS.phases[BOSS.phases.length - 1] ? 1 / BOSS.rage.reload : 1
          hp -= b.dps * rage * (i === 0 ? 1 : CROSSFIRE) * dt
        })
        if (live[0].hp <= 0) {
          coins += Math.round(R * HUNT.reward.kill * live[0].bounty) + (live[0].boss ? Math.round(R * HUNT.reward.boss) : 0)
          alive.splice(alive.indexOf(live[0]), 1)
        }
      }
      t += dt
      if (hp <= 0) {
        if (!revive) return { won: false, time: t, coins }
        revive--
        hp = P.hp * HUNT.revive.hp
        t += HUNT.revive.delay
      }
    }
    coins += Math.round(R * HUNT.reward.wave)
    if (w < h.waves.length - 1) {
      t += HUNT.breakTime
      hp = Math.min(P.hp, hp + P.hp * HUNT.crateHeal)
    }
  }
  return { won: true, time: t, coins: coins + R }
}

// Spend everything: best Power per coin first, until nothing is affordable.
function shop(st) {
  let bought = 0
  // The first support item (a new slot): once one is unlocked by Wins, save up for it.
  if (!st.support) {
    const want = ARSENAL.find(([, w]) => w.slot === 'support' && st.wins >= w.wins)
    if (want) {
      if (st.coins < want[1].price) return 0
      st.coins -= want[1].price
      st.owned.add(want[0])
      st.support = want[0]
      bought++
    }
  }
  for (;;) {
    const stats = statsFor(st.levels)
    const base = powerRating(stats, loadoutOf(st))
    let best = null
    for (const line of LINES) {
      const lv = st.levels[line]
      const cost = upgradeCost(line, lv)
      if (cost === null || cost > st.coins) continue
      if (st.wins < UPGRADES.tierWins[tierOf(lv + 1)]) continue
      if (UPGRADES.lines[line].slot === 'support' && !st.support) continue // nothing to upgrade yet
      const gain = powerRating(statsFor({ ...st.levels, [line]: lv + 1 }), loadoutOf(st)) - base
      const value = (gain + 0.5) / cost // +0.5: lines with a tiny Power effect still get bought
      if (!best || value > best.value) best = { line, cost, value }
    }
    if (!best) break
    st.coins -= best.cost
    st.levels[best.line]++
    bought++
  }
  // Collecting with what's left: the cheapest unowned Arsenal item it may buy, then paints.
  if (!COLLECT) return bought
  for (;;) {
    const next = ARSENAL.find(([id, w]) => !st.owned.has(id) && st.wins >= w.wins) ?? PAINT_LIST.find(([id]) => !st.owned.has(id))
    if (!next) break
    const price = next[1].price ?? next[1].cost
    if (price > st.coins) break
    st.coins -= price
    st.owned.add(next[0])
    bought++
  }
  return bought
}

// Which duel level to fight ({ level, p }), re-chosen whenever the tank or the top level
// changes: push the top level while the win chance there is at least PUSH, otherwise farm
// the unlocked level that pays the most coins per hour (the Launch Pad lets you replay any).
const PUSH = 0.45
function chooseIn(mode, st, r) {
  const P = statsFor(st.levels)
  const top = mode === 'hunt' ? st.htop : st.top
  const est = (L) => {
    let w = 0
    let coins = 0
    let time = 0
    for (let i = 0; i < 24; i++) {
      const d = mode === 'hunt' ? hunt(P, L, r) : duel(P, L, r)
      if (d.won) w++
      coins += d.coins
      time += d.time
    }
    return { mode, level: L, p: w / 24, rate: coins / time, push: L === top }
  }
  const t = est(top)
  if (t.p >= PUSH) return t
  let best = t
  for (let L = top - 1; L >= Math.max(1, top - 10); L--) {
    const e = est(L)
    if (e.rate > best.rate) best = e
  }
  return best
}
function choose(st, r) {
  if (MODE !== 'best') return chooseIn(MODE, st, r)
  // Coins waiting on a Mk gate: go win duels (every duel won counts, replays too).
  const gated = LINES.some((l) => {
    const c = upgradeCost(l, st.levels[l])
    return c !== null && c <= st.coins && st.wins < UPGRADES.tierWins[tierOf(st.levels[l] + 1)]
  })
  if (gated) return chooseIn('duel', st, r)
  // Both modes: a push (new level / stage, Wins) counts 30% more than its coins alone.
  const a = chooseIn('duel', st, r)
  const b = chooseIn('hunt', st, r)
  const v = (c) => c.rate * (c.push && c.p >= PUSH ? 1.3 : 1)
  return v(b) > v(a) ? b : a
}

function play(seed) {
  const r = rng(seed)
  // top: the highest duel level unlocked (the game's saved round).
  // htop: the highest Bot Hunt stage unlocked.
  // owned: Arsenal items and paints bought; support: the equipped support item.
  const st = { coins: ECONOMY.tutorialReward, wins: 0, top: 1, htop: 1, levels: Object.fromEntries(LINES.map((l) => [l, 1])), t: 0, owned: new Set(), support: null }
  let arsenalAt = null
  let allAt = null
  const log = [] // per hour
  const tierAt = {} // 'Mk II' -> hours when every line reached it
  let hourStats = { duels: 0, wins: 0, coins: 0, hunts: 0 }
  let nextHour = 3600
  let maxedAt = null
  let pick = null
  while (st.t < MAX_HOURS * 3600) {
    pick ??= choose(st, r)
    const P = statsFor(st.levels)
    const d = pick.mode === 'hunt' ? hunt(P, pick.level, r) : duel(P, pick.level, r)
    st.t += d.time
    st.coins += d.coins
    hourStats.duels++
    hourStats.coins += d.coins
    if (pick.mode === 'hunt') hourStats.hunts++
    if (d.won) {
      hourStats.wins++
      if (pick.mode === 'hunt') {
        // Only a stage's first clear pays a Win.
        if (pick.level === st.htop) {
          st.wins += HUNT.firstClearWins
          st.htop++
          pick = null
        }
      } else {
        st.wins++ // every duel won counts toward the Mk gates, replays included
        if (pick.level === st.top) {
          st.top++
          pick = null
        }
      }
    }
    const bought = shop(st)
    st.t += bought * OVERHEAD.perPurchase
    if (bought || (MODE === 'best' && pick?.mode === 'hunt' && st.coins > 0 && hourStats.duels % 4 === 0)) pick = null
    const minTier = Math.min(...LINES.map((l) => tierOf(st.levels[l])))
    for (let k = 1; k <= minTier; k++) tierAt[UPGRADES.tierNames[k]] ??= st.t / 3600
    if (maxedAt === null && LINES.every((l) => st.levels[l] >= UPGRADES.maxLevel)) maxedAt = st.t / 3600
    if (arsenalAt === null && ARSENAL.every(([id]) => st.owned.has(id))) arsenalAt = st.t / 3600
    if (allAt === null && arsenalAt !== null && PAINT_LIST.every(([id]) => st.owned.has(id))) allAt = st.t / 3600
    while (st.t >= nextHour) {
      log.push({ hour: nextHour / 3600, level: `${pick?.mode === 'hunt' ? 'H' : ''}${pick?.level ?? st.top}/${pick?.mode === 'hunt' ? st.htop : st.top}`, wins: st.wins, power: powerRating(statsFor(st.levels)), botPower: powerRating(botStats(st.top)), sumLevels: LINES.reduce((a, l) => a + st.levels[l], 0), ...hourStats })
      hourStats = { duels: 0, wins: 0, coins: 0, hunts: 0 }
      nextHour += 3600
    }
    if (maxedAt !== null && st.t > (maxedAt + 1) * 3600 && (!COLLECT || allAt !== null)) break
  }
  return { maxedAt, tierAt, log, final: st, arsenalAt, allAt }
}

// --- Win-chance table ----------------------------------------------------------------------------
if (process.argv.includes('--table')) {
  const r = rng(7)
  const levels = [1, 5, 6, 10, 11, 15, 16, 20, 21, 25]
  const duels = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 14, 15, 16, 19, 20, 21, 25, 30, 35]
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
  console.log('bots (B = boss)  | ' + duels.map((L) => (isBossLevel(L) ? 'B' : String(botCount(L))).padStart(4)).join(''))
  process.exit(0)
}

// --- Bot Hunt table: clear chance and coins/hour by player level vs stage, beside the best
// duel farming rate for the same tank ---------------------------------------------------------
if (process.argv.includes('--huntTable')) {
  const r = rng(11)
  const levels = [1, 3, 5, 8, 10, 13, 15, 18, 20, 23, 25]
  const stages = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 18, 20, 25, 30]
  console.log(`\nBot Hunt clear % (hit rate ${SKILL}) / coins per hour (k), rows: every line at level N`)
  console.log('lvl  power | ' + stages.map((S) => String(S).padStart(9)).join('') + ' | best duel k/h')
  for (const lv of levels) {
    const P = statsFor(Object.fromEntries(LINES.map((l) => [l, lv])))
    let row = `${String(lv).padStart(3)} ${String(powerRating(P)).padStart(6)} | `
    for (const S of stages) {
      let w = 0
      let c = 0
      let t = 0
      for (let i = 0; i < 60; i++) {
        const o = hunt(P, S, r)
        if (o.won) w++
        c += o.coins
        t += o.time
      }
      row += `${String(Math.round((w / 60) * 100)).padStart(4)}/${((c / t) * 3.6).toFixed(1).padStart(4)}`
    }
    // Best duel farming rate for this tank (any level 1..40).
    let best = 0
    for (let L = 1; L <= 40; L++) {
      let c = 0
      let t = 0
      for (let i = 0; i < 30; i++) {
        const d = duel(P, L, r)
        c += d.coins
        t += d.time
      }
      best = Math.max(best, (c / t) * 3.6)
    }
    console.log(row + ` | ${best.toFixed(1)}`)
  }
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
if (COLLECT) console.log(`Whole Arsenal owned: median ${fmt(q(runs.map((r) => r.arsenalAt), 0.5))} · + every paint: median ${fmt(q(runs.map((r) => r.allAt), 0.5))}`)

// The median-ish player's hour-by-hour view.
const mid = runs.slice().sort((a, b) => (a.maxedAt ?? 1e9) - (b.maxedAt ?? 1e9))[Math.floor(RUNS / 2)]
console.log('\n hour | duel play/top | wins | win%  | coins/h | power | bot power (top) | levels')
for (const h of mid.log) {
  console.log(` ${String(h.hour).padStart(4)} | ${String(h.level).padStart(13)} | ${String(h.wins).padStart(4)} | ${String(Math.round((100 * h.wins) / Math.max(1, h.duels))).padStart(4)}% | ${String(h.coins).padStart(7)} | ${String(h.power).padStart(5)} | ${String(h.botPower).padStart(17)} | ${h.sumLevels}/${LINES.length * UPGRADES.maxLevel}`)
}
if (TRACE) console.log(JSON.stringify(mid.final, null, 1))
