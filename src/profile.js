// The player's saved progress: Coins, Wins, duel level, upgrade levels, paints and
// one-off flags, in localStorage under GAME.storageKey. The only module that reads or writes
// the save; everything else changes progress through the methods below.
//
// The pre-Coins save (GAME.legacyStorageKey) is migrated once: its Wins, duel level and
// flags carry over, and every duel it had already won is paid out in Coins, so nobody
// starts the economy from zero. The old key is left in place.
import { DEFAULT_LOADOUT, DEFAULT_PAINT, ECONOMY, GAME, HUNT, PAINTS, SLOTS, UPGRADES, WEAPONS } from './config.js'
import { tierOf } from './loadout.js'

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

function readJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key))
  } catch {
    return null
  }
}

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
    tutorialDone: !!d.tutorialDone,
    tutorialPaid: !!d.tutorialPaid,
    firstDuelDone: !!d.firstDuelDone,
  }
  // Saves from before the first-duel banner existed: anyone with a win is past their first duel.
  if (out.wins > 0 || out.round > 1) out.firstDuelDone = true
  return out
}

function migrate(old) {
  const d = sanitize(old)
  let coins = 0
  for (let level = 1; level <= d.best; level++) coins += duelReward(level)
  if (d.tutorialDone) {
    coins += ECONOMY.tutorialReward
    d.tutorialPaid = true
  }
  d.coins = Math.min(ECONOMY.maxCoins, coins)
  return d
}

export function createProfile() {
  const stored = readJson(GAME.storageKey)
  const legacy = stored ? null : readJson(GAME.legacyStorageKey)
  const data = stored ? sanitize(stored) : legacy ? migrate(legacy) : sanitize(null)
  const listeners = new Set()
  const savedCoins = data.coins
  if (UNLIMITED_COINS) data.coins = ECONOMY.maxCoins
  const spend = (cost) => {
    if (!UNLIMITED_COINS) data.coins -= cost
  }

  function save() {
    try {
      localStorage.setItem(GAME.storageKey, JSON.stringify(UNLIMITED_COINS ? { ...data, coins: savedCoins } : data))
    } catch {
      // Private mode / storage blocked: progress just isn't kept.
    }
  }
  function changed() {
    save()
    for (const fn of listeners) fn(data)
  }
  save() // a migration is written straight away, so it never pays out twice

  const profile = {
    // Read-only outside this module: change it through the methods.
    data,
    onChange(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },

    // Returns the coins actually added.
    addCoins(amount) {
      const n = Math.max(0, Math.round(amount))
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
