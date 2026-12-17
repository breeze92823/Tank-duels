// Game flow: boot camp (first visit), then duels against bots. A duel is first to
// MATCH.pointsToWin rounds; a round ends when one side is destroyed or the clock
// runs out (more armour left wins). Duel level n fields 1 bot, one more every
// BOTS.roundsPerExtraBot levels (up to BOTS.maxBots), each sharper than the last,
// and tougher (BOT_SCALING: armour + damage grow per level, Mk tier kits to match).
// Coins (ECONOMY) are paid per kill and per round won as they happen, then for the
// duel itself; a finished duel shows the results screen and waits for the player.
// Winning a duel also pays +1 Win and moves up a level. Progress lives in profile.js.
// Also wires every tank event to its effects, sounds and HUD feedback.
import { Vector3 } from 'three'
import { BOTS, ECONOMY, GAME, MATCH, PAINTS, RANGE, SPAWNS } from './config.js'
import { duelReward } from './profile.js'
import { botCount, botStats, botTiers, powerRating, statsFor, tiersFor } from './loadout.js'
import * as bloxity from './bloxity.js'
import { Tank, tanks } from './tank.js'
import { BotBrain } from './bots.js'
import { addShake } from './camera.js'
import * as audio from './audio.js'
import { buildDefaultCharacter } from './avatar/character.js'

const BOT_NAMES = ['Sgt. Rusty', 'Cpl. Brick', 'Lt. Dusty']

export function createGame({ scene, fx, weapons, hud, project, profile }) {
  const saved = profile.data
  const state = {
    phase: 'tutorial', // tutorial | hub | intro | fight | won | lost | results
    phaseT: 0,
    clock: MATCH.roundTime, // s left in the round
    match: { you: 0, foe: 0 }, // round wins in the current duel
    duelOver: false,
    duelWon: false,
    level: saved.round, // the duel being played (its payouts use this level)
    earn: { kills: 0, killCoins: 0, rounds: 0, roundCoins: 0 }, // this duel so far
    wasFirstDuel: false,
    timeScale: 1,
    slowT: 0,
  }

  const paint = PAINTS[saved.paint]
  const player = new Tank(scene, { colors: paint, flag: paint.flag, isPlayer: true, name: 'You', stats: statsFor(saved.levels) })
  player.setLook({ tiers: tiersFor(saved.levels) })
  player.power = powerRating(player.stats)
  player.reset(SPAWNS.player)
  // Upgrades take effect at once (stats + Mk kits); full armour comes with the next round.
  let levelsKey = JSON.stringify(saved.levels)
  let paintId = saved.paint
  profile.onChange(() => {
    const key = JSON.stringify(saved.levels)
    if (key !== levelsKey) {
      levelsKey = key
      player.setStats(statsFor(saved.levels))
      player.setLook({ tiers: tiersFor(saved.levels) })
      player.power = powerRating(player.stats)
    }
    if (saved.paint !== paintId) {
      paintId = saved.paint
      player.setLook({ paint: PAINTS[paintId] })
    }
  })
  const botTanks = BOT_NAMES.map((name) => {
    const t = new Tank(scene, { colors: BOTS.colors, flag: BOTS.flag, name, hp: BOTS.hp })
    const crew = buildDefaultCharacter()
    t.setCrew(crew)
    t.setActive(false)
    return t
  })
  // The Test Range's target dummy: a parked bot tank that heals and comes back (range.js bay).
  const dummy = new Tank(scene, { colors: BOTS.colors, flag: BOTS.flag, name: 'Target Dummy', hp: RANGE.dummy.hp })
  dummy.setCrew(buildDefaultCharacter())
  dummy.setActive(false)
  dummy.power = powerRating(dummy.stats)
  // Range state: DPS log [[time, damage]], totals, the dummy's heal / respawn clocks.
  const range = { t: 0, log: [], total: 0, hits: 0, hitT: 99, deadT: 0, spawn: null }

  const brains = new Map()
  const engines = new Map([[player, audio.createEngine(true)]])
  for (const t of botTanks) engines.set(t, audio.createEngine(false))

  // --- Events -> fx / audio / hud ---------------------------------------------------
  const _p = new Vector3()
  const burnAcc = new Map()
  for (const t of tanks) {
    t.events = {
      onFire(tank, key, pos, dir, vel) {
        weapons.fire(tank, key, pos, dir, vel)
        if (tank.isPlayer) addShake(key === 'cannon' ? 0.28 : 0.12)
      },
      onReload(tank) {
        audio.reload(tank.body.translation(), tank.isPlayer)
      },
      onJump(tank) {
        audio.jump(tank.body.translation(), tank.isPlayer)
        if (tank.isPlayer) stats.jumps++
      },
      onLand(tank, strength) {
        const p = tank.body.translation()
        audio.land(p, strength, tank.isPlayer)
        if (strength > 0.15) fx.landingDust(p.x, p.y - 0.9, p.z, strength)
        if (tank.isPlayer) addShake(0.08 + strength * 0.3)
      },
      onDash(tank, dx, dz) {
        const p = tank.body.translation()
        audio.dash(p, tank.isPlayer)
        fx.dashBurst(p.x, p.y - 0.8, p.z, dx, dz)
        if (tank.isPlayer) {
          stats.dashes++
          addShake(0.12)
        }
      },
      onBoost(tank) {
        audio.boost(tank.isPlayer)
        if (tank.isPlayer) stats.boosts++
      },
      onDamage(tank, amount) {
        if (tank === dummy) range.hitT = 0
        if (tank.isPlayer && amount >= 1) addShake(Math.min(0.6, 0.15 + amount / 60))
      },
      onDeath(tank, attacker) {
        const p = tank.body.translation()
        fx.explosion(p.x, p.y + 0.6, p.z, 0, 1, 0, 1.9, '#' + tank.model.baseColors[1].getHexString())
        audio.explosion(p, true)
        addShake(tank.isPlayer ? 0.9 : 0.5)
        engines.get(tank)?.silence()
        if (tank === dummy) {
          hud.message('DESTROYED!', 'Back in a moment', 1.2, '#ff6b4a')
          range.deadT = 0
        } else if (!tank.isPlayer && attacker?.isPlayer) {
          if (state.phase === 'fight') {
            const coins = profile.addCoins(duelReward(state.level) * ECONOMY.kill)
            state.earn.kills++
            state.earn.killCoins += coins
            hud.coinGain(coins, project(_p.set(p.x, p.y + 2.5, p.z)))
          }
          const alive = botTanks.filter((b) => b.active && b.alive).length
          if (alive === 0) slowMo(0.9)
          else hud.message('DESTROYED!', tank.name, 1.4, '#ff6b4a')
        }
      },
    }
  }

  // Weapon hooks: hit feedback for the player.
  // Shared with the tutorial (it reads them as its progress).
  const stats = { dist: 0, turn: 0, hits: 0, jumps: 0, dashes: 0, napalm: 0, boosts: 0 }
  // tag: where a direct hit landed (damage.js: ricochet, armor, engine, ammo, track, turret, gun).
  // Test Range DPS meter: everything the player deals there.
  const logRange = (amount) => {
    if (state.phase !== 'range' || !(amount > 0)) return
    range.log.push([range.t, amount])
    range.total += amount
  }
  const onHit = (attacker, victim, amount, kill, direct, pos, tag = null) => {
    if (!attacker?.isPlayer || victim === attacker) return
    logRange(amount)
    if (tag !== 'ricochet') {
      hud.hitMarker(kill)
      audio.hitConfirm(kill)
    }
    hud.damageNumber(project(_p.set(pos.x, pos.y + 1, pos.z)), amount, direct, tag)
  }
  const onBurn = (attacker, victim, amount, kill) => {
    if (!attacker?.isPlayer || victim === attacker) return
    logRange(amount)
    const acc = (burnAcc.get(victim) || 0) + amount
    if (acc >= 5 || kill) {
      const p = victim.body.translation()
      hud.damageNumber(project(_p.set(p.x, p.y + 2, p.z)), acc, false)
      burnAcc.set(victim, 0)
      if (kill) hud.hitMarker(true)
    } else burnAcc.set(victim, acc)
  }

  function slowMo(seconds) {
    state.slowT = seconds
  }

  // --- Duels & rounds ------------------------------------------------------------------
  // state.level is the duel LEVEL (how many bots, how sharp). A duel is a match: first to
  // MATCH.pointsToWin round wins. Winning a duel pays +1 Win and moves up a level.

  function resetRound() {
    weapons.clear()
    player.reset(SPAWNS.player)
    const n = botCount(state.level)
    const skill = Math.min(1, (state.level - 1) / BOTS.aimError.rounds)
    brains.clear()
    const stats = botStats(state.level)
    const tiers = botTiers(state.level)
    const power = powerRating(stats)
    botTanks.forEach((t, i) => {
      const on = i < n
      t.setActive(on)
      if (!on) return
      t.setStats(stats) // shared read-only by this duel's bots
      t.setLook({ tiers })
      t.power = power
      t.reset(SPAWNS.bots[i])
      brains.set(t, new BotBrain(t, skill))
    })
  }

  function startRound() {
    const fresh = state.match.you + state.match.foe === 0
    if (fresh) state.earn = { kills: 0, killCoins: 0, rounds: 0, roundCoins: 0 }
    resetRound()
    state.phase = 'intro'
    state.phaseT = 0
    state.clock = MATCH.roundTime
    const n = botCount(state.level)
    const title = fresh ? `DUEL ${state.level}` : `ROUND ${state.match.you + state.match.foe + 1}`
    hud.message(title, n === 1 ? `1 enemy tank · first to ${MATCH.pointsToWin}` : `${n} enemy tanks · first to ${MATCH.pointsToWin}`, GAME.roundIntro, '#ffe14a')
    audio.chime(false)
  }

  // A round is over: credit it, then either start the next round or settle the duel.
  function endRound(playerWon, reason) {
    state.phase = playerWon ? 'won' : 'lost'
    state.phaseT = 0
    if (playerWon) {
      state.match.you++
      const coins = profile.addCoins(duelReward(state.level) * ECONOMY.roundWin)
      state.earn.rounds++
      state.earn.roundCoins += coins
      hud.coinGain(coins, null)
    } else state.match.foe++
    const done = state.match.you >= MATCH.pointsToWin || state.match.foe >= MATCH.pointsToWin
    state.duelWon = done && playerWon
    if (done && playerWon) {
      hud.message('DUEL WON!', '+1 Win', GAME.roundOutro, '#ffd23f')
      audio.chime(true)
    } else if (done) {
      hud.message('DUEL LOST', 'Shake it off, commander. Again!', GAME.roundOutro, '#ff4a4a')
      audio.defeat()
    } else if (playerWon) {
      hud.message('ROUND WON', reason, GAME.roundOutro * 0.8, '#7dff8a')
      audio.chime(false)
    } else {
      hud.message(reason === 'time' ? 'TIME UP' : 'DESTROYED', reason === 'time' ? 'They had more armour left' : 'Next round…', GAME.respawnDelay, '#ff4a4a')
      audio.defeat()
    }
    state.duelOver = done
  }

  // The duel is settled: pay it, then the results screen waits for the player.
  function showResults() {
    const won = state.duelWon
    const level = state.level
    const duelCoins = profile.addCoins(won ? duelReward(level) : duelReward(level) * ECONOMY.lossShare)
    if (won) profile.winDuel(level)
    const e = state.earn
    state.phase = 'results'
    state.phaseT = 0
    hud.results({
      won,
      level,
      rows: [
        { label: 'Tanks destroyed', count: e.kills, coins: e.killCoins },
        { label: 'Rounds won', count: e.rounds, coins: e.roundCoins },
        { label: won ? 'Duel won' : 'Duel fought', count: null, coins: duelCoins },
      ],
      total: e.killCoins + e.roundCoins + duelCoins,
      winsGained: won ? 1 : 0,
      next: `Duel ${won ? Math.min(level + 1, saved.round) : level}`,
    })
  }

  // A fresh duel at `level` (any unlocked one: 1..saved.round; default the top one), from
  // the Launch Pad or Next / Retry on the results.
  function startDuel(level = saved.round) {
    state.level = Math.max(1, Math.min(saved.round, Math.round(level)))
    dummy.setActive(false)
    hud.results(null)
    state.match.you = state.match.foe = 0
    state.duelOver = false
    state.slowT = 0
    startRound()
  }
  // Results: after a win, one level up (as far as unlocked); after a loss, the same level.
  function nextDuel() {
    if (state.phase !== 'results') return
    startDuel(state.duelWon ? state.level + 1 : state.level)
  }

  // The player drives round the Hub (flow.js): no bots, no rounds, no clock.
  function enterHub(spawn) {
    hud.results(null)
    hud.tutorial(null)
    weapons.clear()
    brains.clear()
    for (const t of botTanks) t.setActive(false)
    dummy.setActive(false)
    player.reset(spawn)
    state.phase = 'hub'
    state.phaseT = 0
    state.match.you = state.match.foe = 0
    state.duelOver = false
    state.slowT = 0
    state.timeScale = 1
  }

  // The Test Range (flow.js): free firing at pop-up targets and the dummy; no rewards.
  function enterRange(spawn, dummySpawn) {
    enterHub(spawn) // same clean slate: no bots, no duel
    state.phase = 'range'
    range.t = 0
    range.log.length = 0
    range.total = 0
    range.hits = 0
    range.hitT = 99
    range.spawn = dummySpawn
    dummy.setActive(true)
    dummy.reset(dummySpawn)
  }
  // DPS over RANGE.dpsWindow, total damage, targets knocked down.
  function rangeStats() {
    let sum = 0
    for (const [t, d] of range.log) if (range.t - t <= RANGE.dpsWindow) sum += d
    return { dps: sum / RANGE.dpsWindow, total: range.total, hits: range.hits }
  }

  function onTutorialDone() {
    const paid = profile.completeTutorial()
    hud.message('READY, SOLDIER!', 'Head to the Hub', 2, '#7dff8a')
    if (paid) hud.coinGain(paid, null)
  }

  return {
    player,
    botTanks,
    state,
    stats,
    hooks: { onHit, onBurn, onNapalm: (owner) => owner?.isPlayer && stats.napalm++ },
    tutorialDone: !!saved.tutorialDone,
    onTutorialDone,
    startDuel,
    nextDuel,
    enterHub,
    enterRange,
    rangeStats,
    targetHit: () => range.hits++,
    dummy,
    botCount,
    // The level the next duel will be (Launch Pad / results).
    get nextLevel() {
      return saved.round
    },

    // Per frame, before the physics step.
    update(dt, realDt) {
      // Slow motion on the final kill: ease down to 0.3x, then back.
      if (state.slowT > 0) {
        state.slowT -= realDt
        state.timeScale = state.slowT > 0.25 ? 0.3 : 1 - (state.slowT / 0.25) * 0.7
      } else state.timeScale += (1 - state.timeScale) * Math.min(1, realDt * 6)

      state.phaseT += realDt
      // Test Range: trim the DPS log; the dummy heals when left alone and comes back when destroyed.
      if (state.phase === 'range') {
        range.t += dt
        while (range.log.length && range.t - range.log[0][0] > RANGE.dpsWindow) range.log.shift()
        range.hitT += dt
        if (dummy.alive && range.hitT > RANGE.dummyRegen) dummy.hp = Math.min(dummy.maxHp, dummy.hp + dummy.maxHp * dt)
        if (!dummy.alive) {
          range.deadT += dt
          if (range.deadT > RANGE.dummyRespawn) dummy.reset(range.spawn)
        }
      }
      // Bots only fight during the fight phase; otherwise they idle.
      const fighting = state.phase === 'fight'
      for (const brain of brains.values()) brain.update(dt, fighting ? player : null, weapons.projectiles)

      if (state.phase === 'intro' && state.phaseT > GAME.roundIntro) {
        state.phase = 'fight'
        state.phaseT = 0
        hud.message('FIGHT!', '', 1, '#ff5b4a')
      } else if (state.phase === 'fight') {
        state.clock = Math.max(0, state.clock - dt)
        const foes = [...brains.keys()]
        const left = foes.filter((t) => t.alive).length
        if (!player.alive) endRound(false, 'destroyed')
        else if (left === 0) endRound(true, 'Enemy destroyed')
        else if (state.clock <= 0) {
          // Time: whoever has more armour left (as a fraction) takes the round.
          const mine = player.hp / player.maxHp
          const theirs = foes.reduce((a, t) => a + (t.alive ? t.hp / t.maxHp : 0), 0) / foes.length
          endRound(mine > theirs, mine > theirs ? 'More armour left' : 'time')
        }
      } else if ((state.phase === 'lost' || state.phase === 'won') && state.phaseT > (state.phase === 'lost' && !state.duelOver ? GAME.respawnDelay : GAME.roundOutro)) {
        if (state.duelOver) showResults()
        else startRound()
      }

      // First duel: the commander sends you off (banner, no progress bar).
      const firstDuel = !saved.firstDuelDone && state.phase !== 'tutorial' && state.match.you + state.match.foe === 0 && (state.phase === 'intro' || (state.phase === 'fight' && state.phaseT < 6))
      if (firstDuel) hud.tutorial({ title: 'Your first duel', line: 'Beat the bot to win your first duel. Good luck, commander!', progress: 0, noBar: true, salute: true })
      else if (state.wasFirstDuel) hud.tutorial(null)
      state.wasFirstDuel = firstDuel

      // Engine sounds.
      for (const t of tanks) {
        if (!t.active) continue
        const v = t.body.linvel()
        engines.get(t)?.update(realDt, t.throttle, Math.hypot(v.x, v.z), t.boostT > 0, t.isPlayer ? null : t.body.translation(), t.alive)
      }

      const inDuel = state.phase !== 'tutorial' && state.phase !== 'hub' && state.phase !== 'range'
      hud.setBoard({ show: inDuel, you: state.match.you, foe: state.match.foe, time: state.phase === 'intro' ? MATCH.roundTime : state.clock, pfp: bloxity.getPfp() })
      const label = state.phase === 'hub' ? 'Hub' : state.phase === 'range' ? 'Test Range' : inDuel ? `Duel ${state.level}` : 'Boot camp'
      hud.setScore({ wins: saved.wins, coins: saved.coins, power: player.power, label })
    },
  }
}
