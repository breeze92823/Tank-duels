// Per-tank stats. Every tank carries its own copy of the numbers it drives, fights
// and reloads with (tank.stats), built from the base values in config.js. Upgrades
// (the player's loadout, UPGRADES) and bot scaling change a tank's copy, never the
// shared TANK / WEAPONS tables.
import { BOT_SCALING, BOTS, TANK, UPGRADES, WEAPONS } from './config.js'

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

// Stats for a set of upgrade levels ({ armour: 7, cannon: 3, ... }; a missing line = level 1).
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

// A duel-level-L bot: growth^(L-1) x armour, cannon damage and napalm damage, times
// perExtraBot for every bot beyond the first in that duel. Its driving and aim stay the
// base ones (BOTS sharpens the aim per level on its own).
export function botStats(level) {
  const stats = baseStats({ hp: BOTS.hp })
  const g = BOT_SCALING.growth ** (Math.max(1, level) - 1) * BOT_SCALING.perExtraBot ** (botCount(level) - 1)
  stats.hp = Math.round(stats.hp * g)
  const c = stats.weapons.cannon
  c.damage *= g
  c.splashDamage *= g
  const n = stats.weapons.napalm
  n.damage *= g
  n.splashDamage *= g
  n.dps *= g
  return stats
}

// A duel's whole enemy team as one Power number (BOT_SCALING.teamPower), comparable to yours.
export function teamPower(level) {
  const f = BOT_SCALING.teamPower
  return Math.round(powerRating(botStats(level)) * f[Math.min(f.length, botCount(level)) - 1])
}

// The kit a level-L bot wears: every line at the same Mk tier.
export function botTiers(level) {
  const tier = Math.min(UPGRADES.tierNames.length - 1, Math.floor((Math.max(1, level) - 1) / BOT_SCALING.levelsPerTier))
  const tiers = {}
  for (const line of Object.keys(UPGRADES.lines)) tiers[line] = tier
  return tiers
}

// --- Power Rating ----------------------------------------------------------------------------
// One number for how strong a tank is, from its stats (so player and bot Power compare
// fairly): 1000 for the base tank, weighted by armour, cannon damage per second, napalm
// output and mobility. Roughly: +10% armour and damage = +10% Power.
const BASE = baseStats()
const napalmOutput = (n) => (n.dps * n.burnTime * n.puddles + n.damage) / n.reload
const cannonDps = (c) => c.damage / c.reload
export function powerRating(stats) {
  const hp = stats.hp / BASE.hp
  const cannon = cannonDps(stats.weapons.cannon) / cannonDps(BASE.weapons.cannon)
  const napalm = napalmOutput(stats.weapons.napalm) / napalmOutput(BASE.weapons.napalm)
  const move = (stats.maxSpeed / BASE.maxSpeed) * (stats.turnRate / BASE.turnRate)
  return Math.round(1000 * hp ** 0.5 * cannon ** 0.35 * napalm ** 0.1 * move ** 0.15)
}
