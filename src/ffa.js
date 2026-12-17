// Free-for-All (FFA in config; the server's ffaArena.ts owns the rules): a drop-in respawn
// deathmatch in the arena. One arena per Hub room, run INSIDE the world room (its `ffa` roster and
// `ffa*` messages): Bloxity's matchmaker pins each player to one room, so the arena can't be a room of
// its own. Everyone in your Hub room who picks Free-for-All is here. No lobby, no rounds: you spawn at once, fight, respawn after FFA.respawnDelay s, leave whenever.
//
// Authority: this client simulates only its own tank. Every other player is a Tank switched to a
// kinematic body (tank.setRemote) that follows their pose from the server, drawn FFA.delayMs in the
// past and eased between received poses (as the Hub does), so the player's tank collides with it
// (no driving through) and its rounds hit it. Only the nearest FFA.maxShown are drawn (and solid); the
// rest stay on the roster. The server owns every tank's armour, the deaths, the kills, spawn points and
// spawn protection: tank.netDamage reports the local player's hits on the others (summed per
// FFA.hitFlushMs; the server bounds them) and turns every other hit into a flash only. Shots are
// relayed (`ffaFire`) so the others' rounds fly here too, but only for show.
//
// Flow: Launch Pad -> the arena (panel: "N tanks in the arena", Leave) -> destroyed (death screen,
// Respawn; the server lets you back after FFA.respawnDelay s) -> back at the spawn point farthest from
// the enemies, protected for FFA.safeTime s -> ... -> Leave: a summary of the visit (Coins were paid per
// kill on the spot; FFA.pay) -> Play again / Hub.
import { Quaternion, Vector3 } from 'three'
import { DEFAULT_PAINT, FFA, NET, PAINTS, WEAPONS } from './config.js'
import { duelReward } from './economy.js'
import { statsFor, tiersFor } from './loadout.js'
import { Tank } from './tank.js'
import { myCountry } from './country.js'
import { setCameraTarget } from './camera.js'
import { getStateCallbacks } from '@colyseus/sdk'
import { net, canPlayOnline } from './net.js'
import { parseAvatar, parseLevels, parseLoadout } from './remotePlayers.js'
import { adsAvailable, playerInRoom, playerJoined } from './bloxity.js'
import { buildDefaultCharacter, loadBaseCharacter } from './avatar/character.js'
import { applyProportions, attachEquippedAccessories } from './avatar/loader.js'
import * as audio from './audio.js'

const MAX_SNAPS = 12
const r2 = (n) => Math.round(n * 100) / 100
const r3 = (n) => Math.round(n * 1000) / 1000
const _q = new Quaternion()
const _v = new Vector3()
const Y = new Vector3(0, 1, 0)

// A roster entry's pose as a spawn: where it is, facing its hull's yaw (the server sets the pose at
// every spawn: qy = sin(facing / 2), qw = cos(facing / 2)).
const spawnFrom = (s) => ({ x: s.x, z: s.z, facing: 2 * Math.atan2(s.qy, s.qw) })
const poseKey = (s) => `${s.x},${s.y},${s.z},${s.qw},${s.qy},${s.qx},${s.turret},${s.gun},${s.speed}`

// What one kill pays at your top duel level (the Launch Pad card).
export const ffaKillReward = (level) => Math.round(duelReward(level) * FFA.pay.kill)

// The numbers the server bounds this tank's reported hits with: sustained damage per second over its
// loadout (pellets, pierce, splash, burn, the attack drone) and the biggest magazine dumped at once.
function firepower(tank) {
  let dps = 0
  let burst = 0
  for (const slot of ['main', 'secondary', 'support']) {
    const id = tank.loadout[slot]
    const w = id ? tank.weaponSpec(id) : null
    if (!w) continue
    if (w.kind === 'support') {
      if (w.role === 'attack') {
        dps += (w.damage / w.interval) * (w.rateBoost ?? 1)
        burst = Math.max(burst, w.damage * 4)
      }
      continue
    }
    const mag = w.magazine ?? 1
    const per = (w.damage ?? 0) * (w.pellets ?? 1) * (w.pierce ?? 1) + (w.splashDamage ?? 0) + (w.dps ?? 0) * (w.burnTime ?? 0) * Math.max(1, w.puddles ?? 0)
    const cycle = (mag - 1) * (w.interval ?? 0) + (w.reload ?? 1) + (w.charge ?? 0) * (w.chargeFirst ? 1 : mag)
    dps += (per * mag) / Math.max(0.05, cycle)
    burst = Math.max(burst, per * mag)
  }
  // Armour zones (x1.35 on the ammo rack) and the engine-fire / cook-off extras.
  return { dps: dps * 1.4, burst: burst * 1.4 }
}

// game: { state, player, scene, hud, fx, weapons, profile, project, death, engines }
export function createFfa({ state, player, scene, hud, weapons, profile, project, death, engines }) {
  let ui = null // hubUi (main.js bind): the arena panel
  let exitToHub = () => {}
  let room = null // the world room while in its arena (net.room)
  let unhook = [] // roster / message listeners to drop on leaving
  let gen = 0 // bumps on every start/stop: a late join from an old attempt is dropped
  let phase = 'idle' // idle | joining | playing | dead | results
  let me = null // my roster entry
  let myLife = -1
  let lastPoseAt = 0
  let lastPoseKey = ''
  let hitAt = 0
  let cullAt = 0
  let wantRespawn = false
  let askAt = 0
  let attachedAt = 0
  let streak = 0
  let visit = null // this visit's tally: { kills, deaths, best, killCoins, bonusCoins, wins }
  const hits = new Map() // target sessionId -> armour to report
  const entries = new Map() // sessionId -> { sid, state, tank | null, snaps, pose, last, wasAlive, life, lookKey, crewKey, crewGen }
  const pool = [] // spare remote tanks

  // --- Remote tanks ---------------------------------------------------------------------------------
  function takeTank() {
    const t = pool.pop()
    if (t) return t
    const paint = PAINTS[DEFAULT_PAINT]
    const tank = new Tank(scene, { colors: paint, flag: paint.flag, name: 'ffa' })
    tank.events = player.events // the same fx / sound wiring (game.js events take the tank as an argument)
    engines.set(tank, audio.createEngine(false))
    return tank
  }
  function releaseTank(t) {
    t.setCrew(null)
    t.netDamage = null
    t.setActive(false)
    engines.get(t)?.silence()
    pool.push(t)
  }

  async function loadCrew(e, avatarStr) {
    e.crewKey = avatarStr
    const g = ++e.crewGen
    try {
      let group
      const a = parseAvatar(avatarStr)
      if (a) {
        group = await loadBaseCharacter()
        if (a.equipped) await attachEquippedAccessories(group, a.equipped, { skinTextureUrl: typeof a.skin === 'string' ? a.skin : undefined })
        applyProportions(group, a.proportions ?? null)
      } else group = buildDefaultCharacter()
      if (g !== e.crewGen || !e.tank) return
      e.tank.setCrew(group)
    } catch (err) {
      console.warn('[ffa] crew failed to load', err)
    }
  }

  // A roster entry's look: paint, Mk kits, weapons, stats (its relayed shots use them) and armour.
  function applyLook(e) {
    const s = e.state
    const key = `${s.paint}|${s.tiers}|${s.loadout}|${s.maxHp}|${s.country}`
    if (key === e.lookKey) return
    e.lookKey = key
    const t = e.tank
    const levels = parseLevels(s.tiers)
    const stats = statsFor(levels)
    if (s.maxHp > 0) stats.hp = s.maxHp
    t.setStats(stats)
    t.setLoadout(parseLoadout(s.loadout))
    t.setLook({ tiers: tiersFor(levels), paint: PAINTS[s.paint] ?? PAINTS[DEFAULT_PAINT], country: s.country || '' })
  }

  // Put the entry's tank where the roster says it is now (a fresh pose: no easing from an old one).
  function place(e) {
    const s = e.state
    const sp = spawnFrom(s)
    e.snaps.length = 0
    e.last = poseKey(s)
    _q.setFromAxisAngle(Y, sp.facing)
    Object.assign(e.pose, { x: s.x, y: s.y + 0.7, z: s.z, qx: _q.x, qy: _q.y, qz: _q.z, qw: _q.w, turret: s.turret, gun: s.gun, speed: 0 })
    e.tank.reset(sp)
    e.tank.setRemote(e.pose)
  }

  // Draw (and make solid) an entry's tank / take it away again (FFA.maxShown nearest are drawn).
  function show(e) {
    const tank = takeTank()
    e.tank = tank
    tank.name = `ffa-${e.sid}`
    tank.netSid = e.sid
    tank.setActive(true)
    tank.netDamage = netDamage
    e.lookKey = ''
    applyLook(e)
    place(e)
    loadCrew(e, e.state.avatar)
  }
  function hide(e) {
    if (!e.tank) return
    e.crewGen++
    releaseTank(e.tank)
    e.tank = null
  }

  function add(s, sid) {
    if (!room) return
    if (sid === room.sessionId) {
      me = s
      return // update() spawns the player on its first `life`
    }
    const e = { sid, state: s, tank: null, snaps: [], last: '', wasAlive: s.alive, life: s.life, lookKey: '', crewKey: null, crewGen: 0, pose: { x: 0, y: 1.6, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, turret: 0, gun: 0, speed: 0 } }
    entries.set(sid, e)
    cullAt = 0 // decide at once whether it is drawn
    const name = s.username
    // Friend toasts (Boxity shows them only for the local user's friends): already here, or just joined.
    if (name) (performance.now() - attachedAt < 1500 ? playerInRoom : playerJoined)(name)
  }
  function remove(sid) {
    const e = entries.get(sid)
    if (!e) return
    entries.delete(sid)
    hide(e)
  }

  // The nearest FFA.maxShown living tanks are drawn; a wreck stays until it respawns or moves out of the set.
  function cull() {
    const p = player.renderPosition
    const list = []
    for (const e of entries.values()) if (e.state.alive || e.tank) list.push([Math.hypot(e.state.x - p.x, e.state.z - p.z), e])
    list.sort((a, b) => a[0] - b[0])
    const keep = new Set(list.slice(0, FFA.maxShown).map((x) => x[1]))
    for (const e of entries.values()) {
      if (keep.has(e) && !e.tank && e.state.alive) show(e)
      else if (!keep.has(e) && e.tank) hide(e)
    }
  }

  // Pose snapshots (patches ~20 Hz) and the pose FFA.delayMs ago, eased between the two around it.
  function sample(e, now) {
    const s = e.state
    const key = poseKey(s)
    if (key === e.last) return
    e.last = key
    e.snaps.push({ t: now, x: s.x, y: s.y, z: s.z, q: new Quaternion(s.qx, s.qy, s.qz, s.qw), turret: s.turret, gun: s.gun, speed: s.speed })
    if (e.snaps.length > MAX_SNAPS) e.snaps.shift()
  }
  function interpolate(e, now) {
    const S = e.snaps
    if (!S.length) return
    const t = now - FFA.delayMs
    let a = S[0]
    let b = S[0]
    for (let i = S.length - 1; i >= 0; i--) {
      if (S[i].t <= t) {
        a = S[i]
        b = S[i + 1] ?? S[i]
        break
      }
    }
    const k = b === a ? 0 : Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)))
    const P = e.pose
    P.x = a.x + (b.x - a.x) * k
    P.y = a.y + (b.y - a.y) * k
    P.z = a.z + (b.z - a.z) * k
    _q.copy(a.q).slerp(b.q, k)
    P.qx = _q.x
    P.qy = _q.y
    P.qz = _q.z
    P.qw = _q.w
    let dt = b.turret - a.turret
    dt = Math.atan2(Math.sin(dt), Math.cos(dt))
    P.turret = a.turret + dt * k
    P.gun = a.gun + (b.gun - a.gun) * k
    P.speed = a.speed + (b.speed - a.speed) * k
  }

  // tank.netDamage: the local player's hits on another player are reported; all else is only seen.
  function netDamage(tank, amount, attacker) {
    if (attacker !== player || tank === player || !tank.netSid || phase !== 'playing') return
    hits.set(tank.netSid, (hits.get(tank.netSid) ?? 0) + amount)
  }

  const send = (type, msg, to = room) => {
    try {
      to?.send(type, msg)
    } catch (err) {
      console.warn('[ffa] send failed', type, err)
    }
  }
  const tankOf = (sid) => (!sid ? null : sid === room?.sessionId ? player : entries.get(sid)?.tank ?? null)
  const nameOf = (sid) => (sid === room?.sessionId ? 'You' : entries.get(sid)?.state.username || 'Player')

  // --- Room ------------------------------------------------------------------------------------------
  function attach(r) {
    room = r
    attachedAt = performance.now()
    try {
      const $ = getStateCallbacks(r)
      unhook.push($(r.state).ffa.onAdd((s, sid) => add(s, sid)))
      unhook.push($(r.state).ffa.onRemove((_, sid) => remove(sid)))
    } catch (err) {
      console.warn('[ffa] roster unavailable', err)
    }
    unhook.push(r.onMessage('ffaFire', remoteFire))
    // In: the server spawns us at once (`life` on our roster entry). The look the others draw comes
    // with it, and the numbers our reported hits are bounded by.
    const fp = firepower(player)
    send('ffaJoin', {
      look: { paint: profile.data.paint, tiers: { ...profile.data.levels }, loadout: { ...profile.data.loadout }, country: myCountry() },
      stats: { maxHp: player.maxHp, dps: fp.dps, burst: fp.burst, power: player.power },
    })
  }

  // Another player fired: their round flies here too (for show: the server counts their hits).
  function remoteFire(m) {
    const e = entries.get(m?.sid)
    if (!e?.tank || !e.tank.alive || !WEAPONS[m.w] || phase === 'idle') return
    const t = e.tank
    const spec = t.weaponSpec(m.w)
    if (!spec) return
    t.weapon = m.w
    t.lockTarget = tankOf(m.lock)
    t.recoil = 1
    t.flashT = spec.flash ?? 0.05
    const pos = new Vector3(...m.p)
    const dir = new Vector3(...m.d)
    const vel = Array.isArray(m.v) ? new Vector3(...m.v) : null
    weapons.fire(t, m.w, pos, dir, vel)
  }

  // The player's own shot (game.js onFire): relayed so the others draw it.
  function localFire(key, pos, dir, vel) {
    if (phase !== 'playing') return
    send('ffaFire', { w: key, p: [r3(pos.x), r3(pos.y), r3(pos.z)], d: [r3(dir.x), r3(dir.y), r3(dir.z)], v: vel ? [r3(vel.x), r3(vel.y), r3(vel.z)] : null, lock: player.lockTarget?.netSid ?? '' })
  }

  // --- Life and death --------------------------------------------------------------------------------
  // The server (re)spawned me: at its spawn point, full armour, protected for a moment.
  function onSpawn() {
    const first = myLife < 0
    myLife = me.life
    weapons.clear()
    player.reset(spawnFrom(me))
    player.netDamage = netDamage
    setCameraTarget(player)
    phase = 'playing'
    state.phase = 'fight'
    wantRespawn = false
    death?.hide()
    if (first) hud.message('FREE-FOR-ALL', 'Destroy tanks for Coins · respawn when destroyed', 2.2, '#ff8a5a')
    else hud.message('BACK IN!', `Spawn shield ${FFA.safeTime} s`, 1.3, '#7dff8a')
  }

  function onDestroyed() {
    phase = 'dead'
    state.phase = 'lost'
    streak = 0
    visit.deaths++
    const killer = me.killedBy
    player.die(tankOf(killer))
    const sub = killer ? `by ${nameOf(killer)}` : ''
    hud.message('DESTROYED', sub, 2, '#ff4a4a')
    audio.defeat()
    wantRespawn = false
    const g = gen
    // The death screen's Respawn asks the server; outside Boxity it asks after FFA.respawnDelay s.
    const shown = death?.show({ title: 'DESTROYED', sub, label: 'Respawn', canRevive: false, onRespawn: () => (wantRespawn = true) })
    if (!shown) setTimeout(() => g === gen && phase === 'dead' && (wantRespawn = true), FFA.respawnDelay * 1000)
  }

  // I destroyed `e`: Coins on the spot, streak bonuses, a bonus for a much stronger tank, a Win every few kills.
  function onMyKill(e) {
    streak++
    visit.kills++
    visit.best = Math.max(visit.best, streak)
    const base = duelReward(profile.data.round)
    const killCoins = profile.addCoins(base * FFA.pay.kill)
    let bonus = 0
    const tags = []
    if (e.state.power > player.power * FFA.pay.upset) {
      bonus += base * FFA.pay.upsetBonus
      tags.push('Giant slayer!')
    }
    const st = FFA.pay.streaks[streak]
    if (st) {
      bonus += base * st
      tags.push(`${streak} kill streak!`)
    }
    const bonusCoins = bonus > 0 ? profile.addCoins(bonus) : 0
    visit.killCoins += killCoins
    visit.bonusCoins += bonusCoins
    const p = e.tank?.renderPosition
    hud.coinGain(killCoins + bonusCoins, p ? project(_v.set(p.x, p.y + 2.5, p.z)) : null)
    if (tags.length) {
      hud.message(tags.join(' · '), `+${bonusCoins} bonus`, 1.6, '#ffd23f')
      audio.chime(true)
    }
    if (visit.kills % FFA.pay.winEvery === 0) {
      const w = profile.ffaWin()
      visit.wins += w
      if (w) hud.message('+1 WIN', `${visit.kills} kills this visit`, 2, '#ffd23f')
    }
  }

  // Leaving (or the server going away): the visit's summary on the results screen.
  function summary() {
    const v = visit
    closeRoom()
    phase = 'results'
    state.phase = 'results'
    death?.hide()
    ui?.ffaPanel(null)
    hud.setFfa(null)
    if (player.alive) player.throttle = 0
    const total = v.killCoins + v.bonusCoins
    hud.results({
      won: v.kills > 0,
      title: v.kills ? `${v.kills} TANK${v.kills === 1 ? '' : 'S'} DESTROYED` : 'FREE-FOR-ALL',
      sub: `Free-for-All · destroyed ${v.deaths} time${v.deaths === 1 ? '' : 's'} · best streak ${v.best}`,
      rows: [
        { label: 'Tanks destroyed', count: v.kills, coins: v.killCoins },
        { label: 'Streak & giant-slayer bonuses', count: null, coins: v.bonusCoins },
      ],
      total,
      ad: adsAvailable() && total > 0 ? { coins: total } : null,
      winsGained: v.wins,
      extra: `+1 Win every ${FFA.pay.winEvery} kills. Upgrade your tank and go again!`,
      go: 'Play again',
      next: 'Free-for-All',
    })
  }

  // Out of the arena and park every remote tank (the phase is the caller's).
  function closeRoom() {
    gen++
    const r = room
    room = null
    for (const off of unhook) {
      try {
        typeof off === 'function' && off()
      } catch {
        // Already gone.
      }
    }
    unhook = []
    if (r && r === net.room) send('ffaLeave', undefined, r) // still in the world room: just out of the arena
    for (const sid of [...entries.keys()]) remove(sid)
    hits.clear()
    me = null
    myLife = -1
    wantRespawn = false
    player.netDamage = null
    setCameraTarget(player)
  }

  function leave() {
    if (phase === 'idle' || phase === 'results') return
    if (phase === 'joining' || !visit) return exitToHub()
    summary()
  }

  function panel() {
    const n = (room?.state.ffa?.size ?? 0) || 1
    ui?.ffaPanel({ title: 'Free-for-All', line: `${n} tank${n === 1 ? '' : 's'} in the arena`, buttons: [{ label: 'Leave', onTap: () => leave() }] })
  }

  // --- API ----------------------------------------------------------------------------------------
  const ffa = {
    // main.js: the arena panel and the way back to the Hub.
    bind(o) {
      ui = o.ui
      exitToHub = o.exitToHub
    },
    get active() {
      return phase !== 'idle' && phase !== 'results'
    },
    get phase() {
      return phase
    },
    online: () => canPlayOnline(),
    localFire,
    leave,

    // Into the arena (Launch Pad Play, Play again).
    start() {
      ffa.stop()
      const g = ++gen
      phase = 'joining'
      state.phase = 'lost' // held still until the server spawns us
      visit = { kills: 0, deaths: 0, best: 0, killCoins: 0, bonusCoins: 0, wins: 0 }
      streak = 0
      player.reset({ x: 0, z: FFA.spawnRing, facing: Math.PI })
      if (!net.connected || !net.room) {
        hud.message('NO ARENA SERVER', 'Free-for-All needs the game server', 2.2, '#ff4a4a')
        setTimeout(() => g === gen && exitToHub(), 1800)
        return
      }
      ui?.ffaPanel({ title: 'Free-for-All', line: 'Entering the arena…', buttons: [{ label: 'Leave', onTap: () => exitToHub() }] })
      attach(net.room)
      // No spawn (an old server without the arena, a stuck server): back out rather than wait forever.
      setTimeout(() => {
        if (g !== gen || phase !== 'joining' || me) return // `me`: in, just not drawn yet (a hidden tab)
        console.warn(`[ffa] no spawn after ${NET.ffaSpawnWait} s; leaving`, { roster: room?.state?.ffa?.size ?? 0, me: !!me })
        closeRoom()
        hud.message("COULDN'T JOIN", 'The arena did not start · try again', 2.2, '#ff4a4a')
        setTimeout(() => g + 1 === gen && exitToHub(), 1800)
      }, NET.ffaSpawnWait * 1000)
    },
    // Back to the Hub (or another mode): leave the room, park every remote tank, no summary.
    stop() {
      closeRoom()
      phase = 'idle'
      visit = null
      ui?.ffaPanel(null)
      hud.setFfa(null)
    },
    // game.js onDeath for any tank while in the arena.
    onDeath(tank, attacker) {
      if (tank === player || attacker !== player) return
      const e = entries.get(tank.netSid)
      hud.message('DESTROYED!', e?.state.username || 'Player', 1.4, '#ff6b4a')
      hud.hitMarker(true)
      audio.hitConfirm(true)
    },

    // Tanks the HUD tags (main.js).
    labelTanks() {
      const out = []
      for (const e of entries.values()) if (e.tank?.active) out.push(e.tank)
      return out
    },

    // Per frame (game.update).
    update() {
      if (!room || !visit) {
        hud.setFfa(null)
        return
      }
      // The world room dropped (net.js reconnects into a new one): this visit is over.
      if (room !== net.room) {
        hud.message('DISCONNECTED', 'Lost the arena server', 2, '#ff4a4a')
        summary()
        return
      }
      const now = performance.now()

      // Me: spawn / respawn, armour and death come from the server.
      if (me) {
        if (me.alive && me.life !== myLife) onSpawn()
        else if (phase === 'joining' && !me.alive) {
          // Destroyed before this page drew its first arena frame (a hidden tab): a death like any other.
          myLife = me.life
          onDestroyed()
        } else if (phase === 'playing') {
          if (player.alive) player.hp = Math.min(player.maxHp, me.hp)
          if (player.alive && !me.alive) onDestroyed()
        }
        if (phase === 'dead' && wantRespawn && now - askAt > 500) {
          askAt = now
          send('ffaRespawn')
        }
      }
      // Which tanks are drawn.
      if (now - cullAt > 500) {
        cullAt = now
        cull()
      }

      // Other tanks: deaths (my kills), respawns, pose, look, crew, armour.
      for (const e of entries.values()) {
        const s = e.state
        if (e.wasAlive && !s.alive) {
          e.wasAlive = false
          if (e.tank) {
            e.tank.hp = 0
            e.tank.die(tankOf(s.killedBy))
          }
          if (s.killedBy && s.killedBy === room.sessionId) onMyKill(e)
        }
        if (s.alive && s.life !== e.life) {
          e.life = s.life
          e.wasAlive = true
          if (e.tank) place(e)
          else cullAt = 0
        }
        const t = e.tank
        if (!t) continue
        sample(e, now)
        interpolate(e, now)
        applyLook(e)
        if (e.crewKey !== s.avatar) loadCrew(e, s.avatar)
        t.title = s.username || 'Player'
        t.power = s.power
        if (t.alive) t.hp = s.hp
      }

      // My pose (the others draw it) and my hits.
      if (player.alive && phase === 'playing' && now - lastPoseAt >= 1000 / FFA.poseHz) {
        const R = player.model.root
        const msg = { x: r2(R.position.x), y: r2(R.position.y), z: r2(R.position.z), qx: r3(R.quaternion.x), qy: r3(R.quaternion.y), qz: r3(R.quaternion.z), qw: r3(R.quaternion.w), turret: r3(player.turretYaw), gun: r3(player.gunElev), speed: r2(player.speed) }
        const key = JSON.stringify(msg)
        if (key !== lastPoseKey) {
          lastPoseKey = key
          lastPoseAt = now
          send('ffaPose', msg)
        }
      }
      if (hits.size && now - hitAt >= FFA.hitFlushMs) {
        hitAt = now
        for (const [target, amount] of hits) if (amount > 0) send('ffaHit', { target, amount: Math.round(amount * 100) / 100 })
        hits.clear()
      }

      // The panel and the strip: tanks here, my rank by kills, the leader.
      panel()
      let leader = null
      let ahead = 0
      const mine = me?.kills ?? 0
      for (const s of room.state.ffa.values()) {
        if (s !== me && s.kills > mine) ahead++
        if (!leader || s.kills > leader.kills) leader = s
      }
      hud.setFfa({
        players: room.state.ffa.size,
        rank: ahead + 1,
        kills: mine,
        streak,
        leader: leader && leader.kills > 0 ? { name: leader === me ? 'You' : leader.username || 'Player', kills: leader.kills } : null,
        safe: !!me?.safe && phase === 'playing',
      })
    },
  }
  return ffa
}
