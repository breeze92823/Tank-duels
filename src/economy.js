// The economy's formulas, pure (config only), so the game (profile.js, game.js) and the
// balance simulation (tools/economy-sim.mjs, run in Node) use exactly the same numbers.
import { ECONOMY, HUNT, UPGRADES } from './config.js'

// Coins for winning a duel of level L (kills, rounds and a lost duel pay shares of it).
export const duelReward = (level) => Math.round(ECONOMY.duelWin * ECONOMY.growth ** (Math.max(1, level) - 1))

// Coins for clearing Bot Hunt stage S (kills, waves and the boss pay shares of it).
export const huntReward = (stage) => Math.round(HUNT.reward.stage * HUNT.reward.growth ** (Math.max(1, stage) - 1))

// Coins for the level after `level` on an upgrade line (null when it is maxed).
export function upgradeCost(line, level) {
  if (level >= UPGRADES.maxLevel) return null
  return Math.round(UPGRADES.lines[line].baseCost * UPGRADES.costGrowth ** (level - 1))
}
