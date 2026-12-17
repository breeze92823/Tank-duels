// The player's progress: Coins, Wins, duel level, upgrade levels, paints and one-off flags. It lives
// ONLY on the game server (Tank-duels-backend, net.js): nothing is read from or written to the
// browser. A new session starts from a fresh profile and net.js `load()`s the account's save over it;
// every change is pushed back (`snapshot()`). Without a server (or as a guest) progress lasts the page
// only. Everything else changes progress through the methods below.
import { DEFAULT_LOADOUT, DEFAULT_PAINT, ECONOMY, FFA, HUNT, PAINTS, SLOTS, UPGRADES, WEAPONS } from './config.js'
import { tierOf } from './loadout.js'
import { reward } from './events.js'

const LINES = Object.keys(UPGRADES.lines)
// Upgrade lines renamed in Phase 2 (old save key -> new line).
const OLD_LINE = { main: 'cannon', secondary: 'napalm' }
// Weapons everyone owns from the start (price 0).
const FREE_WEAPONS = Object.keys(WEAPONS).filter((id) => !WEAPONS[id].price)

// Dev server only (always false in a build): the counter stays full and buying is free.
// The save keeps the real balance, so it comes back when this is turned off.
const UNLIMITED_COINS = import.meta.env.DEV

// The price and payout formulas live in economy.js (pure, shared with tools/economy-sim.mjs).
import { duelReward, upgradeCost } from './economy.js'
export { duelReward, upgradeCost }

const int = (v, min, max, def) => {
  const n = Math.floor(Number(v))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def
}

// Any stored object -> a well-formed save (unknown keys dropped, numbers bounded).
function sanitize(raw) {
  const d = raw && typeof raw === 'object' ? raw : {}
  const levels = {}
  for (const k of LINES) levels[k] = int(d.levels?.[k] ?? d.levels?.[OLD_LINE[k]], 1, UPGRADES.maxLevel, 1)
  // Owned weapons (known ids only, the free ones always) and the equipped one per slot
  // (owned and of that slot, else the default).
  const weapons = [...FREE_WEAPONS]
  for (const id of Array.isArray(d.weapons) ? d.weapons : []) if (WEAPONS[id] && !weapons.includes(id)) weapons.push(id)
  const loadout = {}
  for (const slot of SLOTS) {
    const id = d.loadout?.[slot]
    loadout[slot] = weapons.includes(id) && WEAPONS[id].slot === slot ? id : DEFAULT_LOADOUT[slot]
  }
  // Support (Drone Hangar): an owned support item, or none.
  const sup = d.loadout?.support
  loadout.support = weapons.includes(sup) && WEAPONS[sup].slot === 'support' ? sup : null
  // Owned paints (known ids only, the default always owned) and the equipped one.
  const paints = [DEFAULT_PAINT]
  for (const id of Array.isArray(d.paints) ? d.paints : []) if (PAINTS[id] && !paints.includes(id)) paints.push(id)
  const out = {
    coins: int(d.coins, 0, ECONOMY.maxCoins, 0),
    wins: int(d.wins, 0, 1e9, 0),
    best: int(d.best, 0, 1e6, 0), // highest duel level won
    round: int(d.round, 1, 1e6, 1), // the next duel level
    levels,
    weapons,
    loadout,
    paints,
    paint: paints.includes(d.paint) ? d.paint : DEFAULT_PAINT,
    // Bot Hunt: the highest unlocked stage and the best stars (1-3) per cleared stage.
    hunt: { top: int(d.hunt?.top, 1, 1e6, 1), stars: Object.fromEntries(Object.entries(d.hunt?.stars ?? {}).filter(([k, v]) => Number(k) >= 1 && v >= 1 && v <= 3).map(([k, v]) => [String(Math.round(Number(k))), Math.round(v)])) },
    boostUntil: Math.max(0, Math.min(Date.now() + 24 * 3600 * 1000, Math.floor(Number(d.boostUntil)) || 0)), // Double Coins video reward (epoch ms)
    tutorialDone: !!d.tutorialDone,
    tutorialPaid: !!d.tutorialPaid,
    firstDuelDone: !!d.firstDuelDone,
  }
  // Saves from before the first-duel banner existed: anyone with a win is past their first duel.
  if (out.wins > 0 || out.round > 1) out.firstDuelDone = true
  return out
}

export function createProfile() {
  const data = sanitize(null) // fresh until the server's save arrives (load)
  const listeners = new Set()
  let savedCoins = data.coins
  if (UNLIMITED_COINS) data.coins = ECONOMY.maxCoins
  const spend = (cost) => {
    if (!UNLIMITED_COINS) data.coins -= cost
  }

  function changed() {
    for (const fn of listeners) fn(data) // net.js pushes the change to the server
  }

  const profile = {
    // Read-only outside this module: change it through the methods.
    data,
    onChange(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },

    // The whole save as the server stores it (backend sanitize.ts): the real Coin balance even
    // when the dev server shows unlimited ones.
    snapshot: () => JSON.parse(JSON.stringify({ ...data, coins: UNLIMITED_COINS ? savedCoins : data.coins })),
    // Replaces the profile with the server's save (bounded like any stored save). Listeners hear it, so the
    // tank, shops and counters redraw; `fromServer` tells the net layer not to echo it back.
    load(doc) {
      const next = sanitize(doc)
      savedCoins = next.coins
      if (UNLIMITED_COINS) next.coins = ECONOMY.maxCoins
      for (const k of Object.keys(data)) delete data[k]
      Object.assign(data, next)
      for (const fn of listeners) fn(data, { fromServer: true })
    },

    // Returns the coins actually added.
    addCoins(amount) {
      const boost = Date.now() < data.boostUntil ? 2 : 1 // Double Coins video reward
      const n = reward(Math.max(0, Math.round(amount * boost))) // Boxity events can multiply every reward
      if (!n) return 0
      if (UNLIMITED_COINS) return n // already full: still report the gain for the popups
      const before = data.coins
      data.coins = Math.min(ECONOMY.maxCoins, data.coins + n)
      changed()
      return data.coins - before
    },

    // --- Upgrades --------------------------------------------------------------------
    level: (line) => data.levels[line],
    cost: (line) => upgradeCost(line, data.levels[line]),
    // Why the next level can't be bought: null (it can), 'max', 'wins' (its Mk tier is
    // locked) or 'coins'.
    blocker(line) {
      // A slot line with nothing in its slot (Support before your first drone): nothing to upgrade.
      const slot = UPGRADES.lines[line].slot
      if (slot && !data.loadout[slot]) return 'empty'
      const level = data.levels[line]
      const cost = upgradeCost(line, level)
      if (cost === null) return 'max'
      if (data.wins < UPGRADES.tierWins[tierOf(level + 1)]) return 'wins'
      if (data.coins < cost) return 'coins'
      return null
    },
    // { ok, reason?, level, cost, tierUp }
    buy(line) {
      const reason = profile.blocker(line)
      if (reason) return { ok: false, reason }
      const cost = profile.cost(line)
      spend(cost)
      const level = ++data.levels[line]
      changed()
      return { ok: true, level, cost, tierUp: tierOf(level) !== tierOf(level - 1) }
    },

    // --- Weapons (Arsenal: unlock once with Coins + a Wins gate, then equip per slot) -------
    // Why a weapon can't be bought: null (it can), 'owned', 'wins' or 'coins'.
    weaponBlocker(id) {
      const w = WEAPONS[id]
      if (data.weapons.includes(id)) return 'owned'
      if (data.wins < (w.wins ?? 0)) return 'wins'
      if (data.coins < (w.price ?? 0)) return 'coins'
      return null
    },
    // Buys it and equips it in its slot. { ok, reason? }
    buyWeapon(id) {
      if (!WEAPONS[id]) return { ok: false, reason: 'unknown' }
      const reason = profile.weaponBlocker(id)
      if (reason) return { ok: false, reason }
      spend(WEAPONS[id].price ?? 0)
      data.weapons.push(id)
      data.loadout[WEAPONS[id].slot] = id
      changed()
      return { ok: true }
    },
    equipWeapon(id) {
      const w = WEAPONS[id]
      if (!w || !data.weapons.includes(id) || data.loadout[w.slot] === id) return false
      data.loadout[w.slot] = id
      changed()
      return true
    },

    // --- Paints (cosmetic, Coins only) ------------------------------------------------------
    // Why a paint can't be bought: null (it can), 'owned' or 'coins'.
    paintBlocker(id) {
      if (data.paints.includes(id)) return 'owned'
      if (PAINTS[id].video) return 'video' // earned with video items only
      if (data.coins < PAINTS[id].cost) return 'coins'
      return null
    },
    // Buys and wears it. { ok, reason? }
    buyPaint(id) {
      if (!PAINTS[id]) return { ok: false, reason: 'unknown' }
      const reason = profile.paintBlocker(id)
      if (reason) return { ok: false, reason }
      spend(PAINTS[id].cost)
      data.paints.push(id)
      data.paint = id
      changed()
      return { ok: true }
    },
    equipPaint(id) {
      if (!data.paints.includes(id) || data.paint === id) return false
      data.paint = id
      changed()
      return true
    },

    // --- Video items (Boxity video rewards: the server says when one is earned) ----------------
    // grant: { type: 'coins', coins } | { type: 'boost', remainingMs } | { type: 'paint', paint }. Returns a
    // line for the toast, or null for something unknown / already owned.
    grantVideo(grant) {
      if (grant?.type === 'coins') {
        const n = Math.max(0, Math.round(Number(grant.coins) || 0))
        if (!UNLIMITED_COINS) data.coins = Math.min(ECONOMY.maxCoins, data.coins + n)
        else savedCoins = Math.min(ECONOMY.maxCoins, savedCoins + n)
        changed()
        return `+${n} Coins`
      }
      if (grant?.type === 'boost') {
        data.boostUntil = Math.max(Date.now(), data.boostUntil) + Math.max(0, Number(grant.remainingMs) || 0)
        changed()
        return 'Double Coins for 30 minutes'
      }
      if (grant?.type === 'paint' && PAINTS[grant.paint]?.video) {
        if (!data.paints.includes(grant.paint)) data.paints.push(grant.paint)
        changed()
        return `${PAINTS[grant.paint].name} paint unlocked`
      }
      return null
    },
    boostLeftMs: () => Math.max(0, data.boostUntil - Date.now()),

    // --- Duels & flags -----------------------------------------------------------------
    // Every duel won counts as a Win (replays of easier levels too); winning your top level
    // unlocks the next one.
    // Bot Hunt stage S cleared with `stars`: the first clear pays HUNT.firstClearWins and
    // unlocks the next stage; best stars kept. Returns { firstClear, newBest }.
    clearStage(stage, stars) {
      const key = String(stage)
      const had = data.hunt.stars[key] ?? 0
      const firstClear = !had
      if (firstClear) data.wins += HUNT.firstClearWins
      data.hunt.stars[key] = Math.max(had, stars)
      data.hunt.top = Math.max(data.hunt.top, stage + 1)
      changed()
      return { firstClear, newBest: stars > had }
    },
    // A Free-for-All finished in `place` (1 = last tank standing): 1st pays FFA.pay.winWins Wins
    // (the Coins are paid through addCoins). Returns the Wins added.
    ffaResult(place) {
      const wins = place === 1 ? FFA.pay.winWins : 0
      if (wins) {
        data.wins += wins
        changed()
      }
      return wins
    },
    winDuel(level) {
      data.wins++
      data.best = Math.max(data.best, level)
      data.round = Math.max(data.round, level + 1)
      data.firstDuelDone = true
      changed()
    },
    // Boot camp finished or skipped: pays ECONOMY.tutorialReward once. Returns the coins paid.
    completeTutorial() {
      data.tutorialDone = true
      let paid = 0
      if (!data.tutorialPaid) {
        data.tutorialPaid = true
        paid = ECONOMY.tutorialReward
        data.coins = Math.min(ECONOMY.maxCoins, data.coins + paid)
      }
      changed()
      return paid
    },

    // Testing: jump a line to a level (no cost, no Wins check).
    setLevel(line, level) {
      data.levels[line] = int(level, 1, UPGRADES.maxLevel, 1)
      changed()
    },
  }
  return profile
}
