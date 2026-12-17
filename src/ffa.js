// Free-for-All (FFA in config; the server's rooms/FfaRoom.ts owns the rules): last tank standing,
// 2-8 real players in the arena, a safe zone that shrinks (armour drains outside it).
//
// Authority: this client simulates only its own tank. Every other player is a Tank switched to a
// kinematic body (tank.setRemote) that follows their pose from the server, drawn FFA.delayMs in the
// past and eased between received poses (as the Hub does), so the player's tank collides with it
// (no driving through) and its rounds hit it. The server owns every tank's armour, the deaths, the
// zone and the placings: tank.netDamage reports the local player's hits on the others (summed per
// FFA.hitFlushMs; the server bounds them) and turns every other hit into a flash only. Shots are relayed
// (`fire`) so the others' rounds fly here too, but only for show.
//
// Flow: Launch Pad -> lobby (drive round the arena, "Waiting for players 2/8 · starts in 12 s", Leave)
// -> intro countdown -> fight -> eliminated (Boxity death screen, no revive -> spectate) -> results
// (Coins per kill + by place, +1 Win for 1st; profile.ffaResult) -> Play again / Hub.
import { Quaternion, Vector3, CylinderGeometry, RingGeometry, Mesh, MeshBasicMaterial, DoubleSide, Color } from 'three'
import { DEFAULT_PAINT, FFA, PAINTS, WEAPONS } from './config.js'
import { duelReward } from './economy.js'
import { statsFor, tiersFor } from './loadout.js'
import { Tank } from './tank.js'
import { setCameraTarget } from './camera.js'
import { getStateCallbacks } from '@colyseus/sdk'
import { joinFfa, setFfaInvite, canPlayOnline } from './net.js'
import { parseAvatar, parseLevels, parseLoadout } from './remotePlayers.js'
import { adsAvailable, playerInRoom, playerJoined } from './bloxity.js'
import { buildDefaultCharacter, loadBaseCharacter } from './avatar/character.js'
import { applyProportions, attachEquippedAccessories } from './avatar/loader.js'
import * as audio from './audio.js'

const MAX_SNAPS = 12
const r2 = (n) => Math.round(n * 100) / 100
const r3 = (n) => Math.round(n * 1000) / 1000
const _p = new Vector3()
const _q = new Quaternion()

// Spawn slot i on the ring (= server ffa.ts spawnOf), facing the centre.
export function ffaSpawn(slot) {
  const a = ((slot + 0.5) / FFA.maxPlayers) * Math.PI * 2
  const x = Math.sin(a) * FFA.spawnRing
  const z = Math.cos(a) * FFA.spawnRing
  return { x, z, facing: Math.atan2(-x, -z) }
}

// Matchmaking band from Power (only players of one band meet).
export const ffaBand = (power) => FFA.bands.filter((b) => power >= b).length
export function ffaBandText(power) {
  const i = ffaBand(power)
  const lo = FFA.bands[i - 1]
  const hi = FFA.bands[i]
  return lo === undefined ? `Power under ${hi}` : hi === undefined ? `Power ${lo}+` : `Power ${lo}-${hi}`
}
// What 1st place pays at your top duel level (the Launch Pad card).
export const ffaWinReward = (level) => Math.round(duelReward(level) * FFA.pay.place[0])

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
  let ui = null // hubUi (main.js bind): the lobby / spectate panel
  let exitToHub = () => {}
  let room = null
  let relayRoomId = ''
  let gen = 0 // bumps on every start/stop: a late join from an old attempt is dropped
  let phase = 'idle' // idle | joining | lobby | playing | spectating | results
  let me = null // my roster entry
  let lastPoseAt = 0
  let lastPoseKey = ''
  let hitAt = 0
  const hits = new Map() // target sessionId -> armour to report
  const entries = new Map() // sessionId -> { state, tank, snaps, pose, last, wasAlive, crewKey, crewGen }
  const pool = [] // spare remote tanks
  let spectating = null // the entry the camera follows
  let introShown = false
  let fightShown = false
  let leaving = false
  let attachedAt = 0

  // --- Zone visuals: a translucent wall (where the zone is) + a ring on the ground (where it is going). 2 draws.
  const wallMat = new MeshBasicMaterial({ color: new Color(FFA.zoneColor), transparent: true, opacity: 0.22, side: DoubleSide, depthWrite: false })
  const wall = new Mesh(new CylinderGeometry(1, 1, 1, 72, 1, true), wallMat)
  wall.renderOrder = 2
  const ringMat = new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, side: DoubleSide, depthWrite: false })
  const ring = new Mesh(new RingGeometry(0.985, 1, 96), ringMat)
  ring.rotation.x = -Math.PI / 2
  wall.visible = ring.visible = false
  scene.add(wall, ring)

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
  function releaseTank(e) {
    const t = e.tank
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
      if (g !== e.crewGen || !entries.has(e.sid)) return
      e.tank.setCrew(group)
    } catch (err) {
      console.warn('[ffa] crew failed to load', err)
    }
  }

  // A roster entry's look: paint, Mk kits, weapons, stats (its relayed shots use them) and armour.
  function applyLook(e) {
    const s = e.state
    const key = `${s.paint}|${s.tiers}|${s.loadout}|${s.maxHp}`
    if (key === e.lookKey) return
    e.lookKey = key
    const t = e.tank
    const levels = parseLevels(s.tiers)
    const stats = statsFor(levels)
    if (s.maxHp > 0) stats.hp = s.maxHp
    t.setStats(stats)
    t.setLoadout(parseLoadout(s.loadout))
    t.setLook({ tiers: tiersFor(levels), paint: PAINTS[s.paint] ?? PAINTS[DEFAULT_PAINT] })
  }

  function add(s, sid) {
    if (!room) return
    if (sid === room.sessionId) {
      me = s
      const sp = ffaSpawn(s.slot)
      player.reset(sp)
      return
    }
    const tank = takeTank()
    const sp = ffaSpawn(s.slot)
    const e = { sid, state: s, tank, snaps: [], last: '', wasAlive: true, lookKey: '', crewKey: null, crewGen: 0, pose: { x: sp.x, y: 1.6, z: sp.z, qx: 0, qy: 0, qz: 0, qw: 1, turret: 0, gun: 0, speed: 0 } }
    _q.setFromAxisAngle(new Vector3(0, 1, 0), sp.facing)
    Object.assign(e.pose, { qx: _q.x, qy: _q.y, qz: _q.z, qw: _q.w })
    tank.name = `ffa-${sid}`
    tank.netSid = sid
    tank.setActive(true)
    tank.reset(sp)
    tank.setRemote(e.pose)
    tank.netDamage = netDamage
    entries.set(sid, e)
    applyLook(e)
    loadCrew(e, s.avatar)
    const name = s.username
    // Friend toasts (Boxity shows them only for the local user's friends): already here, or just joined.
    if (name) (performance.now() - attachedAt < 1500 ? playerInRoom : playerJoined)(name)
  }
  function remove(sid) {
    const e = entries.get(sid)
    if (!e) return
    entries.delete(sid)
    e.crewGen++
    releaseTank(e)
    if (spectating === e) spectating = null
  }

  // Pose snapshots (patches ~20 Hz) and the pose FFA.delayMs ago, eased between the two around it.
  function sample(e, now) {
    const s = e.state
    const key = `${s.x},${s.y},${s.z},${s.qw},${s.qy},${s.qx},${s.turret},${s.gun},${s.speed}`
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

  const send = (type, msg) => {
    try {
      room?.send(type, msg)
    } catch (err) {
      console.warn('[ffa] send failed', type, err)
    }
  }
  const tankOf = (sid) => (!sid ? null : sid === room?.sessionId ? player : entries.get(sid)?.tank ?? null)
  const nameOf = (sid) => (sid === room?.sessionId ? 'You' : entries.get(sid)?.state.username || 'Player')

  function sendStats() {
    const fp = firepower(player)
    send('stats', { maxHp: player.maxHp, dps: fp.dps, burst: fp.burst, power: player.power })
  }

  // --- Room ------------------------------------------------------------------------------------------
  function attach(r, relay) {
    room = r
    relayRoomId = relay
    attachedAt = performance.now()
    setFfaInvite(r, relay)
    phase = 'lobby'
    state.phase = 'lobby'
    try {
      const $ = getStateCallbacks(r)
      $(r.state).players.onAdd((s, sid) => add(s, sid))
      $(r.state).players.onRemove((_, sid) => remove(sid))
    } catch (err) {
      console.warn('[ffa] roster unavailable', err)
    }
    r.onMessage('fire', remoteFire)
    r.onMessage('results', showResults)
    r.onLeave(() => {
      if (room !== r) return
      room = null
      setFfaInvite(null)
      if (leaving || phase === 'results') return
      hud.message('DISCONNECTED', 'Lost the match server', 2, '#ff4a4a')
      setTimeout(() => exitToHub(), 1500)
    })
    // The look the others draw (a joinById from an invite carried none), and the numbers hits are bounded by.
    send('look', { paint: profile.data.paint, tiers: { ...profile.data.levels }, loadout: { ...profile.data.loadout } })
    sendStats()
  }

  // Another player fired: their round flies here too (for show: the server counts their hits).
  function remoteFire(m) {
    const e = entries.get(m?.sid)
    if (!e || !e.tank.alive || !WEAPONS[m.w] || phase === 'idle') return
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
    send('fire', { w: key, p: [r3(pos.x), r3(pos.y), r3(pos.z)], d: [r3(dir.x), r3(dir.y), r3(dir.z)], v: vel ? [r3(vel.x), r3(vel.y), r3(vel.z)] : null, lock: player.lockTarget?.netSid ?? '' })
  }

  // --- Phases --------------------------------------------------------------------------------------
  function onStart() {
    phase = 'playing'
    introShown = fightShown = false
    weapons.clear()
    death?.hide()
    if (me) player.reset(ffaSpawn(me.slot))
    for (const e of entries.values()) {
      const sp = ffaSpawn(e.state.slot)
      e.tank.reset(sp)
      e.snaps.length = 0
      e.last = `${e.state.x},${e.state.y},${e.state.z},${e.state.qw},${e.state.qy},${e.state.qx},${e.state.turret},${e.state.gun},${e.state.speed}` // the lobby pose is stale
      _q.setFromAxisAngle(new Vector3(0, 1, 0), sp.facing)
      Object.assign(e.pose, { x: sp.x, y: 1.6, z: sp.z, qx: _q.x, qy: _q.y, qz: _q.z, qw: _q.w, turret: 0, gun: 0, speed: 0 })
      e.wasAlive = true
    }
    player.netDamage = netDamage
    ui?.ffaPanel(null)
    audio.chime(false)
  }

  function onEliminated() {
    phase = 'spectating'
    state.phase = 'lost'
    const killer = me?.killedBy
    player.die(tankOf(killer))
    const place = me?.place || room?.state.aliveCount + 1
    const sub = `#${place} of ${room?.state.started ?? '?'}${killer ? ` · by ${nameOf(killer)}` : ' · the zone got you'}`
    hud.message('ELIMINATED', sub, 2.2, '#ff4a4a')
    audio.defeat()
    const shown = death?.show({ title: 'ELIMINATED', sub, label: 'Spectate', canRevive: false, onRespawn: () => spectate(0) })
    if (!shown) setTimeout(() => phase === 'spectating' && !spectating && spectate(0), 2400)
  }

  // The camera follows a live tank (step: 0 = the current or first, 1 = the next one).
  function spectate(step) {
    if (phase !== 'spectating') return
    const alive = [...entries.values()].filter((e) => e.state.alive && !e.state.gone)
    if (!alive.length) return
    const i = Math.max(0, alive.indexOf(spectating))
    spectating = alive[(i + step) % alive.length]
    setCameraTarget(spectating.tank)
    ui?.ffaPanel({
      title: 'Spectating',
      line: spectating.state.username || 'Player',
      buttons: [
        { label: 'Next tank', onTap: () => spectate(1), primary: true },
        { label: 'Leave', onTap: () => exitToHub() },
      ],
    })
  }

  // `results` { place, kills, players, winner }: pay, then the results screen waits.
  function showResults(r) {
    if (phase === 'results' || phase === 'idle') return
    phase = 'results'
    state.phase = 'results'
    if (player.alive && me && !me.alive) player.die(tankOf(me.killedBy)) // a hidden tab missed its own death
    death?.hide()
    ui?.ffaPanel(null)
    spectating = null
    setCameraTarget(player)
    const place = Math.max(1, Number(r?.place) || 1)
    const kills = Math.max(0, Number(r?.kills) || 0)
    const players = Math.max(place, Number(r?.players) || place)
    const base = duelReward(profile.data.round)
    const killCoins = kills ? profile.addCoins(base * FFA.pay.kill * kills) : 0
    const placeCoins = profile.addCoins(base * (FFA.pay.place[place - 1] ?? FFA.pay.place[FFA.pay.place.length - 1]))
    const wins = profile.ffaResult(place)
    const won = place === 1
    if (won) {
      hud.message('LAST TANK STANDING!', '+1 Win', 2.4, '#ffd23f')
      audio.chime(true)
    }
    const total = killCoins + placeCoins
    hud.results({
      won,
      title: won ? 'WINNER!' : `#${place} OF ${players}`,
      sub: won ? `Free-for-All · ${players} tanks` : `Free-for-All · won by ${r?.winner || 'nobody'}`,
      rows: [
        { label: 'Tanks destroyed', count: kills, coins: killCoins },
        { label: `Place #${place} of ${players}`, count: null, coins: placeCoins },
      ],
      total,
      ad: adsAvailable() && total > 0 ? { coins: total } : null,
      winsGained: wins,
      extra: 'Upgrade your tank and go again!',
      go: 'Play again',
      next: 'Free-for-All',
    })
  }

  // --- API ----------------------------------------------------------------------------------------
  const ffa = {
    // main.js: the lobby/spectate panel and the way back to the Hub.
    bind(o) {
      ui = o.ui
      exitToHub = o.exitToHub
    },
    get active() {
      return phase !== 'idle'
    },
    get phase() {
      return phase
    },
    online: () => canPlayOnline(),
    localFire,

    // Into a lobby (Launch Pad Play, or an invite's room).
    async start(pending = null) {
      ffa.stop()
      const g = ++gen
      leaving = false
      phase = 'joining'
      state.phase = 'lobby'
      player.reset(ffaSpawn(0))
      player.netDamage = netDamage // nothing hurts anyone in the lobby
      ui?.ffaPanel({ title: 'Free-for-All', line: 'Finding a match…', buttons: [{ label: 'Leave', onTap: () => exitToHub() }] })
      const fp = firepower(player)
      const joined = pending ?? (await joinFfa({ band: ffaBand(player.power), stats: { maxHp: player.maxHp, dps: fp.dps, burst: fp.burst, power: player.power } }))
      if (g !== gen) {
        joined?.room.leave()
        return
      }
      if (!joined) {
        hud.message('NO MATCH SERVER', 'Free-for-All needs the game server', 2.2, '#ff4a4a')
        setTimeout(() => g === gen && exitToHub(), 1800)
        return
      }
      attach(joined.room, joined.relayRoomId)
    },
    // Back to the Hub: leave the room, park every remote tank.
    stop() {
      gen++
      leaving = true
      const r = room
      room = null
      if (r) {
        try {
          r.leave()
        } catch {
          // Already gone.
        }
        setFfaInvite(null)
      }
      for (const sid of [...entries.keys()]) remove(sid)
      hits.clear()
      me = null
      spectating = null
      phase = 'idle'
      wall.visible = ring.visible = false
      player.netDamage = null
      setCameraTarget(player)
      ui?.ffaPanel(null)
      hud.setFfa(null)
    },
    // game.js onDeath for any tank while in a match.
    onDeath(tank, attacker) {
      if (tank === player) return
      if (attacker === player) {
        const e = entries.get(tank.netSid)
        hud.message('DESTROYED!', e?.state.username || 'Player', 1.4, '#ff6b4a')
        hud.hitMarker(true)
        audio.hitConfirm(true)
      }
      if (spectating?.tank === tank) setTimeout(() => spectate(1), 1500)
    },

    // Tanks the HUD tags (main.js).
    labelTanks() {
      const out = []
      for (const e of entries.values()) if (e.tank.active) out.push(e.tank)
      return out
    },

    // Per frame (game.update).
    update() {
      if (!room) {
        hud.setFfa(null)
        return
      }
      const s = room.state
      const now = performance.now()

      // Phase changes.
      if (phase === 'lobby') {
        const n = s.players.size
        const line = s.phase === 'lobby' ? (s.countdown > 0 ? `${n}/${FFA.maxPlayers} players · starts in ${Math.ceil(s.countdown)} s` : `Waiting for players ${n}/${FFA.maxPlayers} (needs ${FFA.minPlayers})`) : 'Starting…'
        ui?.ffaPanel({ title: `Free-for-All lobby · ${ffaBandText(player.power)}`, line, buttons: [{ label: 'Leave', onTap: () => exitToHub() }] })
        if (s.phase === 'playing') onStart()
      }
      if (phase === 'playing' || phase === 'spectating') {
        if (phase === 'playing') {
          if (s.countdown > 0) {
            state.phase = 'intro'
            if (!introShown) {
              introShown = true
              hud.message('FREE-FOR-ALL', `${s.started} tanks · last tank standing`, Math.max(1, s.countdown), '#ff8a5a')
            }
          } else {
            state.phase = 'fight'
            if (!fightShown) {
              fightShown = true
              hud.message('FIGHT!', '', 1, '#ff5b4a')
            }
          }
        }
      }

      // Other tanks: pose, look, crew, armour, deaths.
      for (const e of entries.values()) {
        sample(e, now)
        interpolate(e, now)
        applyLook(e)
        if (e.crewKey !== e.state.avatar) loadCrew(e, e.state.avatar)
        const t = e.tank
        t.title = e.state.username || 'Player'
        t.power = e.state.power
        if (t.alive) t.hp = e.state.hp
        if (e.wasAlive && !e.state.alive && phase !== 'lobby') {
          e.wasAlive = false
          t.hp = 0
          t.die(tankOf(e.state.killedBy))
          if (e.state.killedBy !== room.sessionId) hud.message(`${t.title} is out`, `${s.aliveCount} left`, 1.2, '#ffb36b')
        }
      }

      // My armour and death come from the server.
      if (me && phase !== 'lobby') {
        if (player.alive) player.hp = Math.min(player.maxHp, me.hp)
        if (player.alive && !me.alive && phase === 'playing') onEliminated()
      }

      // My pose (the others draw it) and my hits.
      if (player.alive && (phase === 'lobby' || phase === 'playing') && now - lastPoseAt >= 1000 / FFA.poseHz) {
        const R = player.model.root
        const msg = { x: r2(R.position.x), y: r2(R.position.y), z: r2(R.position.z), qx: r3(R.quaternion.x), qy: r3(R.quaternion.y), qz: r3(R.quaternion.z), qw: r3(R.quaternion.w), turret: r3(player.turretYaw), gun: r3(player.gunElev), speed: r2(player.speed) }
        const key = JSON.stringify(msg)
        if (key !== lastPoseKey) {
          lastPoseKey = key
          lastPoseAt = now
          send('pose', msg)
        }
      }
      if (hits.size && now - hitAt >= FFA.hitFlushMs) {
        hitAt = now
        for (const [target, amount] of hits) if (amount > 0) send('hit', { target, amount: Math.round(amount * 100) / 100 })
        hits.clear()
      }

      // The zone and the strip.
      const inMatch = s.phase === 'playing' || (s.phase === 'results' && phase === 'results')
      wall.visible = ring.visible = inMatch && s.zoneR < 99
      if (wall.visible) {
        wall.position.set(s.zoneX, 10, s.zoneZ)
        wall.scale.set(Math.max(0.01, s.zoneR), 40, Math.max(0.01, s.zoneR))
        ring.position.set(s.zoneToX, 0.08, s.zoneToZ)
        ring.scale.setScalar(Math.max(0.01, s.zoneToR))
        ring.visible = s.zoneToR < s.zoneR - 0.5
      }
      if (s.phase === 'playing' && phase !== 'results') {
        const p = player.renderPosition
        const outside = player.alive && Math.hypot(p.x - s.zoneX, p.z - s.zoneZ) > s.zoneR
        const last = s.zoneStep >= 0 && s.zoneToR <= 0.01
        const zone = s.zoneShrinkIn > 0 ? `Zone shrinks in ${Math.ceil(s.zoneShrinkIn)}` : last && s.zoneR <= 0.5 ? 'Zone closed' : 'Zone shrinking!'
        hud.setFfa({ alive: s.aliveCount, total: s.started, zone, urgent: s.zoneShrinkIn <= 0 || s.zoneShrinkIn < 5, kills: me?.kills ?? 0, outside })
      } else hud.setFfa(null)

      // Keep the spectate camera on a live tank.
      if (phase === 'spectating' && spectating && (!spectating.state.alive || !entries.has(spectating.sid))) {
        // onDeath moves it on after a moment; a tank that left moves it at once.
        if (!entries.has(spectating.sid)) spectate(0)
      }
    },
  }
  return ffa
}
