// Per-tank stats. Every tank carries its own copy of the numbers it drives, fights
// and reloads with (tank.stats), built from the base values in config.js. Upgrades
// (the player's loadout, UPGRADES) and bot scaling change a tank's copy, never the
// shared TANK / WEAPONS tables.
import { BOSS, BOT_SCALING, BOT_TYPES, BOTS, DEFAULT_LOADOUT, HUNT, TANK, UPGRADES, WEAPONS } from './config.js'

// The weapons every tank carries, in hotbar order.
export const WEAPON_KEYS = Object.keys(WEAPONS)

// TANK values a loadout may change. The rest of TANK (suspension, mass, colliders)
// is the shared chassis and stays global.
const DRIVE_KEYS = [
  'maxSpeed',
  'reverseSpeed',
  'accel',
  'brake',
  'coast',
  'turnRate',
  'turnAccel',
  'lateralGrip',
  'driveGrip',
  'jumpSpeed',
  'jumpCooldown',
  'dashSpeed',
  'dashCooldown',
  'dashSlip',
  'turretTraverse',
  'elevRate',
]

// A fresh stats object at the base values. hp: the tank's full armour.
export function baseStats({ hp = TANK.hp } = {}) {
  const stats = { hp, boost: { ...TANK.boost }, weapons: {} }
  for (const k of DRIVE_KEYS) stats[k] = TANK[k]
  for (const key of WEAPON_KEYS) stats.weapons[key] = { ...WEAPONS[key] }
  return stats
}

// Mk tier of an upgrade level: 0 = Mk I (levels 1-5) ... 4 = Mk V.
export const tierOf = (level) => Math.max(0, Math.ceil(level / UPGRADES.levelsPerTier) - 1)

// Walk a dotted stats path ('weapons.cannon.damage') to its parent object and key.
function at(stats, path) {
  const keys = path.split('.')
  let o = stats
  for (let i = 0; i < keys.length - 1; i++) o = o[keys[i]]
  return [o, keys[keys.length - 1]]
}

// Stats for a set of upgrade levels ({ armour: 7, main: 3, ... }; a missing line = level 1).
// A slot line (main / secondary) scales every weapon of its slot, so whichever is equipped
// gets the upgrades.
export function statsFor(levels = {}) {
  const stats = baseStats()
  for (const [line, spec] of Object.entries(UPGRADES.lines)) {
    const level = Math.max(1, levels[line] ?? 1)
    for (const [path, k] of Object.entries(spec.stats ?? {})) {
      const [o, key] = at(stats, path)
      o[key] *= k ** (level - 1)
    }
    for (const [path, n] of Object.entries(spec.perTier ?? {})) {
      const [o, key] = at(stats, path)
      o[key] += n * tierOf(level)
    }
    if (!spec.slot) continue
    for (const w of Object.values(stats.weapons)) {
      if (w.slot !== spec.slot) continue
      for (const [field, k] of Object.entries(spec.weaponStats ?? {})) if (typeof w[field] === 'number') w[field] *= k ** (level - 1)
      for (const [field, n] of Object.entries(spec.weaponPerTier ?? {})) if (typeof w[field] === 'number') w[field] += n * tierOf(level)
    }
  }
  stats.hp = Math.round(stats.hp)
  return stats
}

// Mk tier per line for a set of upgrade levels (applyTiers input).
export function tiersFor(levels = {}) {
  const tiers = {}
  for (const line of Object.keys(UPGRADES.lines)) tiers[line] = tierOf(levels[line] ?? 1)
  return tiers
}

// --- Bots (BOT_SCALING) ------------------------------------------------------------------------
// How many bots a duel of level L fields: 1, one more every BOTS.roundsPerExtraBot levels.
export const botCount = (level) => Math.min(BOTS.maxBots, 1 + Math.floor((Math.max(1, level) - 1) / BOTS.roundsPerExtraBot))

// A duel-level-L bot: growth^(L-1) x armour and every weapon's damage (direct, splash,
// burn), times perExtraBot for every bot beyond the first in that duel. Its driving and aim
// stay the base ones (BOTS sharpens the aim per level on its own).
export function botStats(level) {
  const stats = baseStats({ hp: BOTS.hp })
  const g = BOT_SCALING.growth ** (Math.max(1, level) - 1) * BOT_SCALING.perExtraBot ** (botCount(level) - 1)
  stats.hp = Math.round(stats.hp * g)
  for (const w of Object.values(stats.weapons)) for (const f of ['damage', 'splashDamage', 'dps']) if (typeof w[f] === 'number') w[f] *= g
  return stats
}

// A duel's whole enemy team as one Power number (BOT_SCALING.teamPower), comparable to yours.
// The enemy side's Power for the Launch Pad odds: the boss's own on a boss level.
export function teamPower(level) {
  return isBossLevel(level) ? duelLineup(level).bots[0].power : normalTeamPower(level)
}
function normalTeamPower(level) {
  const f = BOT_SCALING.teamPower
  return Math.round(powerRating(botStats(level)) * f[Math.min(f.length, botCount(level)) - 1])
}

// --- Duel lineups (Phase 2 milestone 6) -------------------------------------------------
export const isBossLevel = (level) => level > 0 && level % BOSS.every === 0

// Multiply every damage field of every weapon (support drones included).
function scaleDamage(stats, k) {
  for (const w of Object.values(stats.weapons)) for (const f of ['damage', 'splashDamage', 'dps']) if (typeof w[f] === 'number') w[f] *= k
}
// Copy `base`, apply a type's armour / driving multipliers, then scale its damage until its
// Power (with `loadout`) is `target` (Power ~ damage^0.45, so this settles in a few steps).
function shaped(base, { hp = 1, drive = {} }, loadout, target) {
  const s = structuredClone(base)
  s.hp = Math.round(s.hp * hp)
  for (const [k, m] of Object.entries(drive)) s[k] *= m
  for (let i = 0; i < 4; i++) scaleDamage(s, (target / powerRating(s, loadout)) ** (1 / 0.45))
  return s
}
function seeded(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// --- Bot Hunt stages (Phase 2 milestone 7) -----------------------------------------------
export const isBossStage = (stage) => stage > 0 && stage % HUNT.bossEvery === 0

// A stage's soldier: the base bot x start x growth^(S-1) armour and damage.
function huntBase(S) {
  const s = baseStats({ hp: BOTS.hp })
  const g = HUNT.start * HUNT.growth ** (S - 1)
  s.hp = Math.round(s.hp * g)
  scaleDamage(s, g)
  return s
}

// Stage S: { stage, boss, intro (a type id this stage introduces, or null), waves: [[bot]],
// summon: [bot] (the boss's call-in), count, power } (bots as in duelLineup). Seeded and
// cached like duel lineups; the boss's stats are cloned by hunt.js (rage changes them).
const hunts = new Map()
export function huntStage(stage) {
  const S = Math.max(1, Math.round(stage))
  let h = hunts.get(S)
  if (h) return h
  const base = huntBase(S)
  const target = powerRating(base)
  const tier = Math.min(UPGRADES.tierNames.length - 1, Math.floor((S - 1) / 3))
  const tiers = Object.fromEntries(Object.keys(UPGRADES.lines).map((l) => [l, tier]))
  const r = seeded(S * 104729 + 5)
  const open = Object.entries(BOT_TYPES).filter(([, t]) => (t.huntFrom ?? t.from) <= S)
  const intro = open.find(([id, t]) => t.huntFrom === S && id !== 'soldier' && S > 1)?.[0] ?? null
  const total = open.reduce((a, [, t]) => a + t.weight, 0)
  const pick = () => {
    let x = r() * total
    for (const [id, t] of open) if ((x -= t.weight) < 0) return id
    return open[0][0]
  }
  const mk = (id) => {
    const t = BOT_TYPES[id]
    const stats = shaped(base, t, t.loadout, target)
    return { type: id, name: t.name, boss: false, stats, loadout: t.loadout, tiers, power: powerRating(stats, t.loadout), range: t.range, dodge: t.dodge ?? 0, rush: !!t.rush, paint: t.paint }
  }
  const boss = isBossStage(S)
  const grow = Math.floor((S - 1) / HUNT.growWaves)
  const waves = HUNT.waves.map((n, w) => {
    const size = Math.min(6, n + (w > 0 ? grow : 0))
    if (boss && w === HUNT.waves.length - 1) {
      // The last wave: the Warlord and his escorts.
      const stats = structuredClone(base)
      stats.hp = Math.round(stats.hp * HUNT.bossHp)
      scaleDamage(stats, HUNT.bossDamage)
      for (const [k, m] of Object.entries(BOSS.drive)) stats[k] *= m
      const mkTiers = Object.fromEntries(Object.keys(UPGRADES.lines).map((l) => [l, UPGRADES.tierNames.length - 1]))
      const warlord = { type: 'boss', name: BOSS.name, boss: true, stats, loadout: BOSS.loadout, tiers: mkTiers, power: powerRating(stats, BOSS.loadout), range: BOSS.range, paint: BOSS.paint }
      return [warlord, ...Array.from({ length: HUNT.bossEscorts }, () => mk(pick()))]
    }
    return Array.from({ length: size }, (_, i) => mk(w === 0 && i === 0 && intro ? intro : pick()))
  })
  const summon = boss ? Array.from({ length: HUNT.bossSummon }, () => mk('scout')) : []
  const count = waves.reduce((a, w) => a + w.length, 0)
  // Enemy Power for the Launch Pad: a soldier's x the stage's weight (sim-calibrated:
  // the Power ratio at about a 50% clear chance).
  h = { stage: S, boss, intro, waves, summon, count, power: Math.round(target * Math.min(HUNT.powerK.max, HUNT.powerK.base + HUNT.powerK.perStage * S)) }
  hunts.set(S, h)
  return h
}

// "Scout + 2× Soldier" / "Boss: Warlord" (banners, the Launch Pad).
export function fmtLineup(lu) {
  if (lu.boss) return `Boss: ${lu.bots[0].name}`
  const n = new Map()
  for (const b of lu.bots) n.set(b.name, (n.get(b.name) ?? 0) + 1)
  return [...n].map(([name, k]) => (k > 1 ? `${k}× ${name}` : name)).join(' + ')
}

// Who a duel level fields: { boss, intro (a type id this level introduces, or null),
// bots: [{ type, name, stats, loadout, tiers, power, range, ... }] }. The same every time for
// a level (seeded: a retry is a rematch, the Launch Pad can show it). Cached; treat the
// stats as read-only (game.js clones the boss's, which rage changes).
const lineups = new Map()
export function duelLineup(level) {
  const L = Math.max(1, Math.round(level))
  let lu = lineups.get(L)
  if (lu) return lu
  if (isBossLevel(L)) {
    // The level's whole team in one tank: their armour added up x BOSS.hp, one of their
    // guns x BOSS.damage (it fights alone, so it hits harder than any one of them).
    const stats = botStats(L)
    stats.hp = Math.round(stats.hp * botCount(L) * BOSS.hp)
    scaleDamage(stats, BOSS.damage)
    for (const [k, m] of Object.entries(BOSS.drive)) stats[k] *= m
    const tiers = {}
    for (const line of Object.keys(UPGRADES.lines)) tiers[line] = UPGRADES.tierNames.length - 1
    // Its Power counts what powerRating can't see: the phase shields (extra armour, ^0.5)
    // and the rage over the last phase (faster reload for that share of the fight, ^0.35).
    const last = BOSS.phases[BOSS.phases.length - 1]
    const extra = Math.sqrt(1 + BOSS.shieldShare * BOSS.phases.length) * (1 + last * (1 / BOSS.rage.reload - 1)) ** 0.35
    lu = { boss: true, intro: null, bots: [{ type: 'boss', name: BOSS.name, boss: true, stats, loadout: BOSS.loadout, tiers, power: Math.round(powerRating(stats, BOSS.loadout) * extra), range: BOSS.range, paint: BOSS.paint }] }
  } else {
    const n = botCount(L)
    const base = botStats(L)
    const target = powerRating(base)
    const tiers = botTiers(L)
    const r = seeded(L * 7919 + 17)
    const open = Object.entries(BOT_TYPES).filter(([, t]) => t.from <= L)
    const intro = open.find(([, t]) => t.from === L)?.[0] ?? null
    const total = open.reduce((a, [, t]) => a + t.weight, 0)
    const pick = () => {
      let x = r() * total
      for (const [id, t] of open) if ((x -= t.weight) < 0) return id
      return open[0][0]
    }
    const ids = Array.from({ length: n }, (_, i) => (i === 0 && intro ? intro : pick()))
    const bots = ids.map((id) => {
      const t = BOT_TYPES[id]
      const stats = shaped(base, t, t.loadout, target)
      return { type: id, name: t.name, boss: false, stats, loadout: t.loadout, tiers, power: powerRating(stats, t.loadout), range: t.range, dodge: t.dodge ?? 0, rush: !!t.rush, paint: t.paint }
    })
    lu = { boss: false, intro, bots }
  }
  lineups.set(L, lu)
  return lu
}

// The kit a level-L bot wears: every line at the same Mk tier.
export function botTiers(level) {
  const tier = Math.min(UPGRADES.tierNames.length - 1, Math.floor((Math.max(1, level) - 1) / BOT_SCALING.levelsPerTier))
  const tiers = {}
  for (const line of Object.keys(UPGRADES.lines)) tiers[line] = tier
  return tiers
}

// --- Power Rating ----------------------------------------------------------------------------
// One number for how strong a tank is, from its stats and equipped weapons (so player and
// bot Power compare fairly): 1000 for the base tank, weighted by armour, main-gun output,
// secondary output and mobility. Each weapon's output is measured against the default
// weapon of its slot, so a sidegrade with the same output keeps the same Power.
// Roughly: +10% armour and damage = +10% Power.
const BASE = baseStats()
// Damage per second a weapon keeps up: a magazine's worth (every pellet, plus any burn it
// leaves) over one full cycle (the rounds' intervals, the reload after the last, any charge).
export function weaponOutput(w) {
  const mag = w.magazine ?? 1
  // A mine's whole effect is its blast. Burn: a tank catches only some of the pools for part
  // of their burn, so it counts as sqrt(pools) x 0.3 pools burning on it (more pools still help).
  const burn = (w.dps ?? 0) * (w.burnTime ?? 0) * Math.sqrt(w.puddles ?? 0) * 0.3
  const perShot = w.damage * (w.pellets ?? 1) + (w.kind === 'mine' ? w.splashDamage : 0) + burn
  const cycle = (mag - 1) * (w.interval ?? 0) + w.reload + (w.charge ?? 0) * (w.chargeFirst ? 1 : mag)
  return (perShot * mag) / cycle
}
export function powerRating(stats, loadout = DEFAULT_LOADOUT) {
  const hp = stats.hp / BASE.hp
  const out = (slot) => weaponOutput(stats.weapons[loadout[slot]]) / weaponOutput(BASE.weapons[DEFAULT_LOADOUT[slot]])
  const move = (stats.maxSpeed / BASE.maxSpeed) * (stats.turnRate / BASE.turnRate)
  // A support item adds a little: +6% as bought, more as the Support line upgrades it.
  const sup = loadout.support ? 1 + 0.06 * (supportStrength(stats.weapons[loadout.support]) / supportStrength(BASE.weapons[loadout.support])) : 1
  return Math.round(1000 * hp ** 0.5 * out('main') ** 0.35 * out('secondary') ** 0.1 * move ** 0.15 * sup)
}
// How much a support item does per second of its cycle (only compared with itself).
function supportStrength(w) {
  if (w.role === 'attack') return (w.damage / w.interval) * (1 + ((w.rateBoost - 1) * w.duration) / w.cooldown)
  if (w.role === 'repair') return w.heal / w.cooldown
  return (w.absorb * w.duration) / w.cooldown
}
