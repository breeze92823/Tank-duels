// Bot Hunt (Phase 2 milestone 7): a stage = 3 waves in the Scrapyard (scrapyard.js, HUNT
// in config, loadout.js huntStage). Created by game.js, which owns the tanks and the phase:
// state.mode 'hunt' with state.phase 'intro' (stage banner) -> 'fight' (waves and the
// breaks between them) -> 'won' / 'lost' (outro) -> 'results'.
//
// A wave's bots wait in a queue and drive in through the gates, at most HUNT.maxAlive in
// play; a dead bot's tank is reused once its wreck has lain HUNT-wreck seconds. Between
// waves a repair crate parachutes in (drive over it: +crateHeal armour). One revive per
// stage: destroyed with it unused, you come back at the start after revive.delay with
// revive.hp armour. The boss wave: the Warlord (game.js bossPhase: shield, rage) calls in
// HUNT.bossSummon Scouts at his first shield. Coins are paid as they are earned (kills by
// type bounty, waves, the boss's pile); a clear pays the stage reward, stars and, the first
// time, +1 Win (profile.clearStage).
import { BOSS, BOT_TYPES, GAME, HUNT } from './config.js'
import { fmtLineup, huntStage } from './loadout.js'
import { huntReward } from './economy.js'
import { adsAvailable } from './bloxity.js'
import { applyBoss } from './tankKits.js'
import { BotBrain } from './bots.js'
import { addShake } from './camera.js'
import * as audio from './audio.js'
import { Vector3 } from 'three'

const WRECK_TIME = 4 // s a destroyed bot lies before its tank can come back as a new one

export function createHunt({ state, player, botTanks, brains, hud, fx, weapons, profile, yard, project, bossPhase, death }) {
  let H = null
  const say = (big, small, sec, color) => hud.message(big, small, sec, color)

  function start(stage) {
    const st = huntStage(stage)
    H = {
      S: st.stage,
      st,
      wave: -1,
      queue: [],
      spawnT: 0,
      gateI: 0,
      mode: 'intro', // intro | fight | break | down | over
      breakT: 0,
      downT: 0,
      revives: 1,
      fightT: 0, // s of fighting (breaks not counted): the par clock
      kills: 0,
      killCoins: 0,
      waveCoins: 0,
      wavesCleared: 0,
      bossCoins: 0,
      summoned: false,
      deadAt: new Map(), // tank -> H.clock when it was destroyed
      clock: 0, // game seconds since the stage started
      outroT: 0,
      won: false,
    }
    weapons.clear()
    yard.crate.hide()
    brains.clear()
    for (const t of botTanks) t.setActive(false)
    player.reset(yard.spawn)
    state.phase = 'intro'
    state.phaseT = 0
    const intro = st.intro ? BOT_TYPES[st.intro] : null
    if (st.boss) say(`BOSS STAGE ${H.S}`, `3 waves · the ${BOSS.name} waits in the last`, GAME.roundIntro, '#ff3a2a')
    else if (intro) say(`STAGE ${H.S}`, `New enemy: ${intro.name} · ${intro.blurb}`, GAME.roundIntro, '#ff9f1c')
    else say(`STAGE ${H.S}`, `3 waves · ${st.count} tanks`, GAME.roundIntro, '#ffe14a')
    audio.chime(false)
  }

  function nextWave() {
    H.wave++
    H.queue = [...H.st.waves[H.wave]]
    H.spawnT = 0.4
    H.mode = 'fight'
    const last = H.wave === H.st.waves.length - 1
    const lu = { boss: false, bots: H.queue }
    if (H.st.boss && last) say(`THE ${BOSS.name.toUpperCase()}`, 'Boss wave!', 2.2, '#ff3a2a')
    else say(`WAVE ${H.wave + 1}/${H.st.waves.length}`, fmtLineup(lu), 2, '#ffe14a')
    audio.chime(false)
  }

  // A free bot tank: a parked one, else a wreck that has lain long enough.
  function freeTank() {
    return botTanks.find((t) => !t.active) ?? botTanks.find((t) => t.active && !t.alive && H.clock - (H.deadAt.get(t) ?? H.clock) > WRECK_TIME) ?? null
  }

  function spawnBot(b) {
    const t = freeTank()
    if (!t) return false
    const g = yard.gate(H.gateI++)
    t.setActive(true)
    t.title = b.name
    t.boss = b.boss
    t.bossPhase = 0
    t.raging = false
    t.huntType = b.type
    t.setStats(b.boss ? structuredClone(b.stats) : b.stats)
    t.setLoadout(b.loadout)
    t.setLook({ tiers: b.tiers, paint: b.paint })
    applyBoss(t.model, b.boss)
    if (t.model.glowMats?.boss) t.model.glowMats.boss.emissiveIntensity = 1.2
    t.power = b.power
    t.reset(g)
    brains.set(t, new BotBrain(t, Math.min(1, (H.S - 1) / 6), b, yard.bounds))
    fx.dashBurst?.(g.x, 0.2, g.z, Math.sin(g.facing), Math.cos(g.facing))
    return true
  }

  const aliveBots = () => botTanks.filter((t) => t.active && t.alive).length

  function finish(won) {
    H.mode = 'over'
    H.won = won
    H.outroT = 0
    state.phase = won ? 'won' : 'lost'
    state.phaseT = 0
    for (const b of brains.values()) b.tank.controls.fire = false
    if (won) {
      say(H.st.boss ? 'BOSS STAGE CLEARED!' : 'STAGE CLEARED!', `Stage ${H.S}`, GAME.roundOutro, '#ffd23f')
      audio.chime(true)
    } else {
      say('STAGE FAILED', 'Upgrade and come back, commander!', GAME.roundOutro, '#ff4a4a')
      audio.defeat()
    }
  }

  // Back at the start with part of the armour, bots keep fighting (the stage's free revive and a video revive).
  function revivePlayer(text) {
    player.reset(yard.spawn)
    player.hp = Math.round(player.maxHp * HUNT.revive.hp)
    H.revives = 0
    H.mode = H.queue.length || aliveBots() ? 'fight' : 'break'
    fx.upgradeBurst(yard.spawn.x, 0.8, yard.spawn.z, [0.6, 3, 0.8], true)
    audio.repairStart(player.body.translation(), true)
    say('REVIVED!', text, 1.6, '#7dff8a')
  }

  function results() {
    const R = huntReward(H.S)
    const won = H.won
    const par = Math.round(HUNT.par * H.st.count)
    const stars = won ? 1 + (H.revives > 0 ? 1 : 0) + (H.fightT <= par ? 1 : 0) : 0
    let stageCoins = 0
    let first = false
    if (won) {
      stageCoins = profile.addCoins(R)
      first = profile.clearStage(H.S, stars).firstClear
    }
    state.phase = 'results'
    state.phaseT = 0
    const rows = [
      { label: 'Tanks destroyed', count: H.kills, coins: H.killCoins },
      { label: 'Waves cleared', count: H.wavesCleared, coins: H.waveCoins },
    ]
    if (H.bossCoins) rows.push({ label: `${BOSS.name}'s loot`, count: null, coins: H.bossCoins })
    rows.push({ label: won ? 'Stage cleared' : 'Stage failed', count: null, coins: stageCoins })
    const top = profile.data.hunt.top
    hud.results({
      won,
      title: won ? 'STAGE CLEARED!' : 'STAGE FAILED',
      sub: `Bot Hunt · Stage ${H.S}`,
      rows,
      total: rows.reduce((a, r) => a + r.coins, 0),
      ad: adsAvailable() && rows.reduce((a, r) => a + r.coins, 0) > 0 ? { coins: rows.reduce((a, r) => a + r.coins, 0) } : null,
      stars: won ? { n: stars, got: [true, H.revives > 0, H.fightT <= par], labels: ['Cleared', 'No revive', `Under ${fmtTime(par)}`] } : null,
      winsGained: first ? HUNT.firstClearWins : 0,
      extra: won && !first ? 'Replay: no Win this time' : null,
      next: `Stage ${won ? Math.min(H.S + 1, top) : H.S}`,
    })
  }

  return {
    get active() {
      return !!H
    },
    get stage() {
      return H?.S ?? 0
    },
    // Who the bots shoot at (nobody while the player waits to revive or the stage is over).
    get target() {
      return H && (H.mode === 'fight' || H.mode === 'break') && player.alive ? player : null
    },
    start,
    stop() {
      H = null
      yard.crate.hide()
    },
    // Results: next stage after a clear (as far as unlocked), the same one after a loss.
    next() {
      if (!H) return
      start(H.won ? Math.min(H.S + 1, profile.data.hunt.top) : H.S)
    },

    // A hunt bot was destroyed: pay the player's kills, note the wreck's time.
    onBotDeath(tank, attacker, p) {
      if (!H) return
      H.deadAt.set(tank, H.clock)
      if (!attacker?.isPlayer || H.mode === 'over') return
      const R = huntReward(H.S)
      const bounty = HUNT.bounty[tank.boss ? 'boss' : tank.huntType] ?? 1
      const at = new Vector3(p.x, p.y + 2.5, p.z)
      const coins = profile.addCoins(R * HUNT.reward.kill * bounty)
      H.kills++
      H.killCoins += coins
      hud.coinGain(coins, project(at))
      if (tank.boss) {
        // The boss's coin pile: a gold burst and a big pop.
        const pile = profile.addCoins(R * HUNT.reward.boss)
        H.bossCoins += pile
        setTimeout(() => hud.coinGain(pile, project(at.clone())), 350)
        fx.upgradeBurst(p.x, p.y + 1, p.z, [3, 2.2, 0.4], true)
        addShake(0.8)
        say(`${BOSS.name.toUpperCase()} DOWN!`, 'He dropped his loot!', 1.8, '#ffd23f')
      }
    },

    update(dt, realDt, time) {
      if (!H) return
      H.clock += dt
      const ev = yard.update(realDt, time)
      if (ev === 'landed') {
        const c = yard.crate.pos
        fx.landingDust?.(c.x, 0.1, c.z, 1)
        audio.land(c, 0.6, false)
      }
      // The crate: drive over it for armour (any time once it has landed).
      if (yard.crate.landed && player.alive) {
        const p = player.body.translation()
        const c = yard.crate.pos
        if (Math.hypot(p.x - c.x, p.z - c.z) < 2.8) {
          yard.crate.hide()
          player.hp = Math.min(player.maxHp, player.hp + player.maxHp * HUNT.crateHeal)
          fx.upgradeBurst(c.x, 0.8, c.z, [0.6, 3, 0.8], false)
          audio.repairStart(c, true)
          say('REPAIRED', `+${Math.round(HUNT.crateHeal * 100)}% armour`, 1.4, '#7dff8a')
        }
      }

      if (H.mode === 'over') {
        H.outroT += realDt
        if (H.outroT > GAME.roundOutro) results()
        return
      }
      if (H.mode === 'intro') {
        if (state.phaseT > GAME.roundIntro) {
          state.phase = 'fight'
          state.phaseT = 0
          nextWave()
        }
        return
      }

      // The player went down: revive once, else the stage is lost (Boxity's death screen first, with a
      // revive video; outside Boxity the stage ends at once).
      if (!player.alive && H.mode !== 'down' && H.mode !== 'dead') {
        if (H.revives > 0) {
          H.mode = 'down'
          H.downT = HUNT.revive.delay
          say('DESTROYED!', 'Reviving… (1 revive per stage)', HUNT.revive.delay, '#ff4a4a')
        } else {
          H.mode = 'dead'
          const shown = death?.show({
            title: 'STAGE FAILED',
            sub: `Stage ${H.S}`,
            label: 'Results',
            onRespawn: () => finish(false),
            onRevive: () => revivePlayer('Revived by video'),
          })
          if (!shown) return finish(false)
        }
      }
      if (H.mode === 'dead') return
      if (H.mode === 'down') {
        H.downT -= dt
        if (H.downT <= 0) {
          H.revives--
          revivePlayer('No more revives this stage')
        }
        return
      }

      if (H.mode === 'break') {
        H.breakT -= dt
        if (H.breakT <= 0) nextWave()
        return
      }

      // --- Fighting a wave ---
      H.fightT += dt
      H.spawnT -= dt
      if (H.queue.length && H.spawnT <= 0 && aliveBots() < HUNT.maxAlive) {
        if (spawnBot(H.queue[0])) H.queue.shift()
        H.spawnT = HUNT.spawnGap
      }
      // The boss's phases (shield, rage); his first shield calls in the summoned Scouts.
      for (const t of botTanks) {
        if (!t.active || !t.boss || !t.alive || t.bossPhase >= BOSS.phases.length || t.hp > t.maxHp * BOSS.phases[t.bossPhase]) continue
        bossPhase(t)
        if (!H.summoned && H.st.summon.length) {
          H.summoned = true
          H.queue.push(...H.st.summon)
          say('REINFORCEMENTS!', `The ${BOSS.name} calls in ${H.st.summon.length} Scouts`, 2, '#ff9f1c')
        }
      }
      if (!H.queue.length && aliveBots() === 0) {
        // Wave clear.
        const coins = profile.addCoins(huntReward(H.S) * HUNT.reward.wave)
        H.waveCoins += coins
        H.wavesCleared++
        hud.coinGain(coins, null)
        if (H.wave >= H.st.waves.length - 1) return finish(true)
        H.mode = 'break'
        H.breakT = HUNT.breakTime
        if (!yard.crate.active) yard.crate.drop()
        say('WAVE CLEARED', 'A repair crate is coming down', 2, '#7dff8a')
        audio.chime(true)
      }
    },

    // The HUD strip: stage, wave, enemies left, the par clock, the revive.
    board() {
      if (!H) return null
      const left = H.queue.length + aliveBots()
      return { stage: H.S, wave: Math.max(1, H.wave + 1), waves: H.st.waves.length, left, time: H.fightT, par: HUNT.par * H.st.count, revive: H.revives > 0, boss: H.st.boss, breakT: H.mode === 'break' ? H.breakT : 0 }
    },
  }
}

export const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
