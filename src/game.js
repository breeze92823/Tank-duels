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
import { BOSS, BOT_TYPES, BOTS, ECONOMY, GAME, MATCH, PAINTS, RANGE, SPAWNS } from './config.js'
import { duelReward } from './profile.js'
import { duelLineup, fmtLineup, isBossLevel, powerRating, statsFor, tiersFor } from './loadout.js'
import { applyBoss } from './tankKits.js'
import { createHunt } from './hunt.js'
import { createFfa } from './ffa.js'
import * as bloxity from './bloxity.js'
import { Tank, tanks } from './tank.js'
import { BotBrain } from './bots.js'
import { addShake } from './camera.js'
import * as audio from './audio.js'
import { adsAvailable } from './bloxity.js'
import { buildDefaultCharacter } from './avatar/character.js'

// Duels use the first 3; Bot Hunt all 5 (3 in play, wrecks lying while new ones come in).
const BOT_NAMES = ['Sgt. Rusty', 'Cpl. Brick', 'Lt. Dusty', 'Pvt. Sparks', 'Sgt. Bolt']

export function createGame({ scene, fx, weapons, hud, project, profile, yard, death }) {
  const saved = profile.data
  const state = {
    mode: 'duel', // 'duel' | 'hunt' (Bot Hunt: hunt.js runs the phases) | 'ffa' (Free-for-All: ffa.js)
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
  const player = new Tank(scene, { colors: paint, flag: paint.flag, isPlayer: true, name: 'You', stats: statsFor(saved.levels), loadout: saved.loadout })
  player.setLook({ tiers: tiersFor(saved.levels) })
  player.power = powerRating(player.stats, player.loadout)
  player.reset(SPAWNS.player)
  // Upgrades take effect at once (stats + Mk kits); full armour comes with the next round.
  // A newly equipped weapon swaps its slot's kit and the selection follows.
  let levelsKey = JSON.stringify(saved.levels)
  let loadoutKey = JSON.stringify(saved.loadout)
  let paintId = saved.paint
  profile.onChange(() => {
    const key = JSON.stringify(saved.levels)
    if (key !== levelsKey) {
      levelsKey = key
      player.setStats(statsFor(saved.levels))
      player.setLook({ tiers: tiersFor(saved.levels) })
      player.power = powerRating(player.stats, player.loadout)
    }
    const lk = JSON.stringify(saved.loadout)
    if (lk !== loadoutKey) {
      loadoutKey = lk
      player.setLoadout(saved.loadout)
      player.power = powerRating(player.stats, player.loadout)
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
  const engineExtra = { turret: 0, turn: 0 } // reused each frame: turret motor + track squeal inputs

  // --- Events -> fx / audio / hud ---------------------------------------------------
  const _p = new Vector3()
  const burnAcc = new Map()
  for (const t of tanks) {
    t.events = {
      onFire(tank, key, pos, dir, vel) {
        tank.chargeSound = null // a charge ends in the shot
        weapons.fire(tank, key, pos, dir, vel)
        if (tank.isPlayer && state.mode === 'ffa') ffa.localFire(key, pos, dir, vel) // the others draw it
        if (tank.isPlayer) addShake(tank.weaponSpec(key).shake ?? 0.15)
      },
      // Railgun charge: a rising whine that stops if the trigger is let go.
      onChargeStart(tank) {
        tank.chargeSound?.stop()
        const spec = tank.weaponSpec(tank.weapon)
        tank.chargeSound = audio[spec.chargeSound ?? 'railCharge']?.(tank.body.translation(), tank.isPlayer, spec.charge) ?? null
      },
      onChargeStop(tank) {
        tank.chargeSound?.stop()
        tank.chargeSound = null
      },
      // Shield Bubble (support.js): a ping per soaked hit, a shatter when it breaks.
      onShieldHit(tank, soak, broke) {
        const p = tank.body.translation()
        if (broke) {
          audio.shieldBreak(p, tank.isPlayer)
          fx.upgradeBurst(p.x, p.y + 0.8, p.z, [0.5, 2.2, 3.4], false)
        } else audio.shieldHit(p, tank.isPlayer)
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
        } else if (state.mode === 'ffa') {
          ffa.onDeath(tank, attacker)
        } else if (state.mode === 'hunt' && !tank.isPlayer) {
          hunt.onBotDeath(tank, attacker, p)
        } else if (!tank.isPlayer && attacker?.isPlayer) {
          if (state.phase === 'fight') {
            const coins = profile.addCoins(duelReward(state.level) * ECONOMY.kill)
            state.earn.kills++
            state.earn.killCoins += coins
            hud.coinGain(coins, project(_p.set(p.x, p.y + 2.5, p.z)))
          }
          const alive = botTanks.filter((b) => b.active && b.alive).length
          if (tank.boss) {
            // The boss goes down: a gold burst (its coin pile is paid with the duel).
            fx.upgradeBurst(p.x, p.y + 1, p.z, [3, 2.2, 0.4], true)
            addShake(0.8)
          }
          if (alive === 0) slowMo(tank.boss ? 1.6 : 0.9)
          else hud.message('DESTROYED!', tank.title ?? tank.name, 1.4, '#ff6b4a')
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

  // The duel's lineup (loadout.js duelLineup: bot types, or the boss) takes the field.
  function resetRound() {
    weapons.clear()
    player.reset(SPAWNS.player)
    const lineup = duelLineup(state.level)
    const skill = Math.min(1, (state.level - 1) / BOTS.aimError.rounds)
    brains.clear()
    botTanks.forEach((t, i) => {
      const b = lineup.bots[i]
      t.setActive(!!b)
      if (!b) return
      t.title = b.name
      t.boss = b.boss
      t.bossPhase = 0
      t.raging = false
      // Shared read-only by bots of a type; the boss gets its own copy (rage changes it).
      t.setStats(b.boss ? structuredClone(b.stats) : b.stats)
      t.setLoadout(b.loadout)
      t.setLook({ tiers: b.tiers, paint: b.paint })
      applyBoss(t.model, b.boss)
      if (t.model.glowMats?.boss) t.model.glowMats.boss.emissiveIntensity = 1.2
      t.power = b.power
      t.reset(SPAWNS.bots[i])
      brains.set(t, new BotBrain(t, skill, b))
    })
  }

  // The boss crosses a phase line (BOSS.phases): its shield bubble goes up; the last one
  // also enrages it (faster reload and bursts, faster tracks, blazing visor).
  function bossPhase(t) {
    t.bossPhase++
    const p = t.body.translation()
    t.shieldHp = t.maxHp * BOSS.shieldShare
    t.supportT = 6
    t.shieldFlash = 1
    audio.shieldUp(p, false)
    fx.upgradeBurst(p.x, p.y + 0.8, p.z, [0.5, 2.2, 3.4], false)
    addShake(0.35)
    if (t.bossPhase < BOSS.phases.length) {
      hud.message('SHIELD UP!', `The ${BOSS.name} is shielded: break through!`, 2, '#43e6ff')
      return
    }
    t.raging = true
    for (const w of Object.values(t.stats.weapons)) {
      w.reload *= BOSS.rage.reload
      if (w.interval) w.interval *= BOSS.rage.interval
    }
    t.stats.maxSpeed *= BOSS.rage.maxSpeed
    if (t.model.glowMats?.boss) t.model.glowMats.boss.emissiveIntensity = 4
    hud.message(`${BOSS.name.toUpperCase()} ENRAGED!`, 'Faster guns, faster tracks: finish it!', 2.2, '#ff3a2a')
    audio.bossRoar(p)
  }

  function startRound() {
    const fresh = state.match.you + state.match.foe === 0
    if (fresh) state.earn = { kills: 0, killCoins: 0, rounds: 0, roundCoins: 0 }
    resetRound()
    state.phase = 'intro'
    state.phaseT = 0
    state.clock = MATCH.roundTime
    // Intro banner: a boss duel / a new bot type gets its own; otherwise who is out there.
    const lu = duelLineup(state.level)
    const round = state.match.you + state.match.foe + 1
    const intro = fresh && lu.intro && lu.intro !== 'soldier' ? BOT_TYPES[lu.intro] : null
    if (lu.boss) hud.message(fresh ? 'BOSS DUEL' : `BOSS · ROUND ${round}`, `The ${BOSS.name} · first to ${MATCH.pointsToWin}`, GAME.roundIntro, '#ff3a2a')
    else if (intro) hud.message(`NEW ENEMY: ${intro.name.toUpperCase()}`, intro.blurb, GAME.roundIntro, '#ff9f1c')
    else hud.message(fresh ? `DUEL ${state.level}` : `ROUND ${round}`, `${fmtLineup(lu)} · first to ${MATCH.pointsToWin}`, GAME.roundIntro, '#ffe14a')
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
    const bossDown = playerWon && reason !== 'More armour left' && duelLineup(state.level).boss
    if (done && playerWon) {
      hud.message(bossDown ? `${BOSS.name.toUpperCase()} DEFEATED!` : 'DUEL WON!', bossDown ? '+1 Win · boss loot' : '+1 Win', GAME.roundOutro, '#ffd23f')
      audio.chime(true)
    } else if (done) {
      hud.message('DUEL LOST', 'Shake it off, commander. Again!', GAME.roundOutro, '#ff4a4a')
      audio.defeat()
    } else if (playerWon) {
      hud.message(bossDown ? `${BOSS.name.toUpperCase()} DOWN!` : 'ROUND WON', bossDown ? 'Round won' : reason, GAME.roundOutro * 0.8, '#7dff8a')
      audio.chime(false)
    } else {
      hud.message(reason === 'time' ? 'TIME UP' : 'DESTROYED', reason === 'time' ? 'They had more armour left' : 'Next round…', GAME.respawnDelay, '#ff4a4a')
      audio.defeat()
    }
    state.duelOver = done
    // Boxity's death screen (ads + countdown) replaces the automatic respawn: the next round (or the
    // results) waits for the Respawn button; a revive video replays the round without the lost point.
    if (!playerWon && reason === 'destroyed' && death) {
      state.deathHold = death.show({
        title: 'DESTROYED',
        sub: done ? 'Duel lost' : `Round ${state.match.you + state.match.foe}: ${state.match.you} - ${state.match.foe}`,
        label: done ? 'Results' : 'Next round',
        onRespawn: () => {
          state.deathHold = false
          state.phaseT = 999
        },
        onRevive: () => {
          state.deathHold = false
          state.match.foe = Math.max(0, state.match.foe - 1)
          state.duelOver = false
          startRound()
          hud.message('REVIVED!', 'Round replayed', 1.6, '#7dff8a')
        },
      })
    }
  }

  // --- Bot Hunt (hunt.js) ---
  const hunt = createHunt({ state, player, botTanks, brains, hud, fx, weapons, profile, yard, project, bossPhase, death })
  function startHunt(stage) {
    state.deathHold = false
    death?.hide()
    death?.resetRun()
    ffa.stop()
    state.mode = 'hunt'
    state.level = stage
    dummy.setActive(false)
    hud.results(null)
    state.slowT = 0
    hunt.start(Math.max(1, Math.min(saved.hunt.top, Math.round(stage))))
  }

  // --- Free-for-All (ffa.js) ---
  const ffa = createFfa({ state, player, scene, hud, weapons, profile, project, death, engines })
  // Into this Hub room's Free-for-All arena.
  function startFfa() {
    state.deathHold = false
    death?.hide()
    death?.resetRun()
    hunt.stop()
    state.mode = 'ffa'
    brains.clear()
    for (const t of botTanks) t.setActive(false)
    dummy.setActive(false)
    weapons.clear()
    hud.results(null)
    hud.tutorial(null)
    state.match.you = state.match.foe = 0
    state.duelOver = false
    state.slowT = 0
    state.timeScale = 1
    state.phaseT = 0
    ffa.start()
  }

  // The duel is settled: pay it, then the results screen waits for the player.
  function showResults() {
    death?.hide()
    const won = state.duelWon
    const level = state.level
    const boss = isBossLevel(level)
    const duelCoins = profile.addCoins(won ? duelReward(level) * (boss ? BOSS.reward : 1) : duelReward(level) * ECONOMY.lossShare)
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
        { label: won ? (boss ? `${BOSS.name} defeated` : 'Duel won') : 'Duel fought', count: null, coins: duelCoins },
      ],
      total: e.killCoins + e.roundCoins + duelCoins,
      ad: adsAvailable() && e.killCoins + e.roundCoins + duelCoins > 0 ? { coins: e.killCoins + e.roundCoins + duelCoins } : null,
      winsGained: won ? 1 : 0,
      next: `Duel ${won ? Math.min(level + 1, saved.round) : level}`,
    })
  }

  // A fresh duel at `level` (any unlocked one: 1..saved.round; default the top one), from
  // the Launch Pad or Next / Retry on the results.
  function startDuel(level = saved.round) {
    ffa.stop()
    state.mode = 'duel'
    hunt.stop()
    state.level = Math.max(1, Math.min(saved.round, Math.round(level)))
    dummy.setActive(false)
    hud.results(null)
    state.match.you = state.match.foe = 0
    state.duelOver = false
    state.slowT = 0
    state.deathHold = false
    death?.hide()
    death?.resetRun()
    startRound()
  }
  // Results: after a win, one level up (as far as unlocked); after a loss, the same level.
  function nextDuel() {
    if (state.phase !== 'results') return
    startDuel(state.duelWon ? state.level + 1 : state.level)
  }

  // The player drives round the Hub (flow.js): no bots, no rounds, no clock.
  function enterHub(spawn) {
    state.deathHold = false
    death?.hide()
    death?.resetRun()
    ffa.stop()
    state.mode = 'duel'
    hunt.stop()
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
    startHunt,
    startFfa,
    profile,
    hunt,
    ffa,
    // Results' Next / Retry: the next duel or stage.
    next: () => (state.mode === 'ffa' ? state.phase === 'results' && startFfa() : state.mode === 'hunt' ? state.phase === 'results' && hunt.next() : nextDuel()),
    enterHub,
    enterRange,
    rangeStats,
    targetHit: () => range.hits++,
    dummy,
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
      const target = state.mode === 'hunt' ? hunt.target : fighting ? player : null
      for (const brain of brains.values()) brain.update(dt, target, weapons.projectiles)

      if (state.mode === 'ffa') {
        ffa.update(dt)
      } else if (state.mode === 'hunt') {
        if (state.phase !== 'results') hunt.update(dt, realDt, performance.now() / 1000)
      } else if (state.phase === 'intro' && state.phaseT > GAME.roundIntro) {
        state.phase = 'fight'
        state.phaseT = 0
        hud.message('FIGHT!', '', 1, '#ff5b4a')
      } else if (state.phase === 'fight') {
        state.clock = Math.max(0, state.clock - dt)
        const foes = [...brains.keys()]
        for (const t of foes) if (t.boss && t.alive && t.bossPhase < BOSS.phases.length && t.hp <= t.maxHp * BOSS.phases[t.bossPhase]) bossPhase(t)
        const left = foes.filter((t) => t.alive).length
        if (!player.alive) endRound(false, 'destroyed')
        else if (left === 0) endRound(true, 'Enemy destroyed')
        else if (state.clock <= 0) {
          // Time: whoever has more armour left (as a fraction) takes the round.
          const mine = player.hp / player.maxHp
          const theirs = foes.reduce((a, t) => a + (t.alive ? t.hp / t.maxHp : 0), 0) / foes.length
          endRound(mine > theirs, mine > theirs ? 'More armour left' : 'time')
        }
      } else if ((state.phase === 'lost' || state.phase === 'won') && !state.deathHold && state.phaseT > (state.phase === 'lost' && !state.duelOver ? GAME.respawnDelay : GAME.roundOutro)) {
        if (state.duelOver) showResults()
        else startRound()
      }

      // First duel: the commander sends you off (banner, no progress bar).
      const firstDuel = state.mode === 'duel' && !saved.firstDuelDone && state.phase !== 'tutorial' && state.match.you + state.match.foe === 0 && (state.phase === 'intro' || (state.phase === 'fight' && state.phaseT < 6))
      if (firstDuel) hud.tutorial({ title: 'Your first duel', line: 'Beat the bot to win your first duel. Good luck, commander!', progress: 0, noBar: true, salute: true })
      else if (state.wasFirstDuel) hud.tutorial(null)
      state.wasFirstDuel = firstDuel

      // Engine sounds.
      for (const t of tanks) {
        if (!t.active) continue
        const v = t.body.linvel()
        engineExtra.turret = t.turretYaw
        engineExtra.turn = t.body.angvel().y
        engines.get(t)?.update(realDt, t.throttle, Math.hypot(v.x, v.z), t.boostT > 0, t.isPlayer ? null : t.body.translation(), t.alive, engineExtra)
      }

      if (state.mode !== 'ffa') hud.setFfa(null)
      const inDuel = state.phase !== 'tutorial' && state.phase !== 'hub' && state.phase !== 'range'
      // Boss health bar (top centre): armour, the shield on top, the phase lines.
      const boss = inDuel && state.phase !== 'results' ? botTanks.find((t) => t.active && t.boss) : null
      hud.bossBar(boss ? { name: BOSS.name, hp: boss.alive ? boss.hp : 0, max: boss.maxHp, shield: boss.shieldHp, phases: BOSS.phases, raging: boss.raging } : null)
      hud.setHunt(inDuel && state.mode === 'hunt' && state.phase !== 'results' ? hunt.board() : null)
      hud.setBoard({ show: inDuel && state.mode === 'duel', you: state.match.you, foe: state.match.foe, time: state.phase === 'intro' ? MATCH.roundTime : state.clock, pfp: bloxity.getPfp() })
      const label = state.phase === 'hub' ? 'Hub' : state.phase === 'range' ? 'Test Range' : inDuel ? (state.mode === 'ffa' ? 'Free-for-All' : state.mode === 'hunt' ? `Bot Hunt ${hunt.stage}` : `Duel ${state.level}`) : 'Boot camp'
      hud.setScore({ wins: saved.wins, coins: saved.coins, power: player.power, label })
    },
  }
}
