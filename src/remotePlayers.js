// The shared Hub: every other player in the room drawn as their tank: paint, Mk kits and guns (`look`),
// their Bloxity crew in the hatch (skin, accessories, proportions), Boxity emotes, a name tag and chat
// bubbles. Positions come from the server's roster (net.js) about 10 times a second and are drawn
// HUB_PRESENCE.delayMs in the past, eased between the two poses around that time. Visual only: no
// physics body, nothing can hit them. Only the nearest `maxShown` (per graphics preset) are drawn, and
// their models are pooled (built once, reused), so players coming and going never rebuild geometry.
import { Quaternion, Vector3 } from 'three'
import { DEFAULT_LOADOUT, DEFAULT_PAINT, HUB_PRESENCE, PAINTS, TANK, WEAPONS } from './config.js'
import { quality } from './perf.js'
import { buildTankModel } from './tankModel.js'
import { applyTiers, setCountry, setPaint } from './tankKits.js'
import { tiersFor } from './loadout.js'
import { loadBaseCharacter } from './avatar/character.js'
import { applyProportions, attachEquippedAccessories } from './avatar/loader.js'
import { PlayerRig, PoseBuffer } from './avatar/rig.js'
import { createEmotes } from './emotes.js'
import { createChatBubble } from './chatBubble.js'
import { getStateCallbacks } from '@colyseus/sdk'

const _v = new Vector3()
const REST_Y = TANK.rayY - TANK.restLength // road wheels at rest
const MAX_SNAPS = 12

// Roster strings -> game values (also used by ffa.js for the Free-for-All's tanks).
// "line:level,..." -> { line: level }
export function parseLevels(s) {
  const levels = {}
  for (const part of (s || '').split(',')) {
    const [line, lv] = part.split(':')
    if (line && Number(lv) > 0) levels[line] = Number(lv)
  }
  return levels
}
export function parseTiers(s) {
  return tiersFor(parseLevels(s))
}
export function parseLoadout(s) {
  const [main, secondary, support] = (s || '').split(',')
  return {
    main: WEAPONS[main]?.slot === 'main' ? main : DEFAULT_LOADOUT.main,
    secondary: WEAPONS[secondary]?.slot === 'secondary' ? secondary : DEFAULT_LOADOUT.secondary,
    support: WEAPONS[support]?.slot === 'support' ? support : null,
  }
}
export function parseAvatar(s) {
  if (!s) return null
  try {
    const a = JSON.parse(s)
    return a && typeof a === 'object' ? a : null
  } catch {
    return null
  }
}

// scene; project(v) -> screen { x, y } | null; graphics(): the preset name; isTouch() for label sizes.
export function createRemotePlayers({ scene, project, graphics }) {
  const players = new Map() // sessionId -> entry
  const pool = [] // spare visuals { model, rest }
  let room = null
  let visible = false // the local player is in the Hub

  const labelsRoot = document.createElement('div')
  labelsRoot.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:19'
  document.body.appendChild(labelsRoot)

  // --- Pooled tank visuals ------------------------------------------------------------------
  function takeVisual() {
    const v = pool.pop()
    if (v) {
      v.model.root.visible = true
      return v
    }
    const paint = PAINTS[DEFAULT_PAINT]
    const model = buildTankModel(paint, paint.flag)
    // Wheels and belts sit at rest once (no suspension here); the main gun is up, the launcher down.
    const wheelY = [0, 1].map(() => new Float32Array(TANK.wheelsPerSide).fill(REST_Y))
    for (const side of model.wheels) for (const g of side) g.position.y = REST_Y
    for (let s = 0; s < 2; s++) model.belts[s].update(wheelY[s])
    model.launcher.visible = false
    model.flash.visible = false
    scene.add(model.root)
    return { model, tierKey: '', paint: '', country: '', trackDist: 0 }
  }
  function releaseVisual(e) {
    const v = e.visual
    if (!v) return
    v.model.root.visible = false
    if (e.crew) v.model.crewMount.remove(e.crew)
    e.crew = null
    e.crewRig = null
    e.avatarKey = null
    e.emotes.stop()
    e.visual = null
    pool.push(v)
  }

  // --- Crew avatar (loaded only while the tank is drawn; a newer look cancels an older load) -----
  async function loadCrew(e, avatarStr) {
    e.avatarKey = avatarStr
    const gen = ++e.crewGen
    try {
      const group = await loadBaseCharacter()
      const a = parseAvatar(avatarStr)
      if (a?.equipped) await attachEquippedAccessories(group, a.equipped, { skinTextureUrl: typeof a.skin === 'string' ? a.skin : undefined })
      applyProportions(group, a?.proportions ?? null)
      if (gen !== e.crewGen || !e.visual) return
      if (e.crew) e.visual.model.crewMount.remove(e.crew)
      group.traverse((o) => {
        if (o.isMesh || o.isSkinnedMesh) o.castShadow = false
      })
      e.visual.model.crewMount.add(group)
      e.crew = group
      e.crewRig = new PlayerRig(group)
      if (e.state.emote) e.emotes.play(e.state.emote)
    } catch (err) {
      console.warn('[remote] crew failed to load', err)
    }
  }

  // --- Roster ----------------------------------------------------------------------------------
  function add(state, sessionId) {
    if (!room || sessionId === room.sessionId) return
    const label = document.createElement('div')
    label.style.cssText = 'position:fixed;left:0;top:0;display:none;transform:translate(-50%,-100%);padding:2px 9px;border-radius:10px;background:rgba(20,22,30,.72);color:#fff;font:600 clamp(12px,2.2vmin,15px) Fredoka,system-ui,sans-serif;white-space:nowrap;max-width:40vw;overflow:hidden;text-overflow:ellipsis'
    labelsRoot.appendChild(label)
    const e = {
      sessionId,
      state,
      snaps: [],
      last: '',
      visual: null,
      crew: null,
      crewRig: null,
      crewGen: 0,
      avatarKey: null,
      pose: new PoseBuffer(),
      label,
      name: '',
      bubble: createChatBubble(),
      emoteKey: '',
      pos: new Vector3(),
      quat: new Quaternion(),
      turret: 0,
      gun: 0,
      speed: 0,
    }
    e.emotes = createEmotes(e) // plays Boxity clips on e.crew / e.crewRig
    players.set(sessionId, e)
  }
  function remove(sessionId) {
    const e = players.get(sessionId)
    if (!e) return
    releaseVisual(e)
    e.label.remove()
    e.bubble.dispose()
    players.delete(sessionId)
  }

  // Called by net.js whenever a room is joined (also after a reconnect): start over with its roster.
  function attach(r) {
    for (const id of [...players.keys()]) remove(id)
    room = r
    try {
      const $ = getStateCallbacks(r)
      $(r.state).players.onAdd((state, sid) => add(state, sid))
      $(r.state).players.onRemove((_, sid) => remove(sid))
    } catch (err) {
      console.warn('[remote] roster unavailable', err)
    }
  }

  // Record a new pose snapshot whenever the roster's numbers change (patches arrive ~20 Hz).
  function sample(e, now) {
    const s = e.state
    const key = `${s.x},${s.y},${s.z},${s.qw},${s.qy},${s.turret},${s.gun},${s.speed}`
    if (key === e.last) return
    e.last = key
    e.snaps.push({ t: now, x: s.x, y: s.y, z: s.z, q: new Quaternion(s.qx, s.qy, s.qz, s.qw), turret: s.turret, gun: s.gun, speed: s.speed })
    if (e.snaps.length > MAX_SNAPS) e.snaps.shift()
  }
  // The pose HUB_PRESENCE.delayMs ago, eased between the two snapshots around it.
  function interpolate(e, now) {
    const t = now - HUB_PRESENCE.delayMs
    const S = e.snaps
    if (!S.length) return false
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
    e.pos.set(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k)
    e.quat.copy(a.q).slerp(b.q, k)
    let dt = b.turret - a.turret
    dt = Math.atan2(Math.sin(dt), Math.cos(dt))
    e.turret = a.turret + dt * k
    e.gun = a.gun + (b.gun - a.gun) * k
    e.speed = a.speed + (b.speed - a.speed) * k
    return true
  }

  function updateLook(e) {
    const v = e.visual
    const s = e.state
    const paintId = PAINTS[s.paint] ? s.paint : DEFAULT_PAINT
    if (v.paint !== paintId) {
      setPaint(v.model, PAINTS[paintId])
      v.paint = paintId
    }
    const country = s.country || '' // their national flag ('' or an old server: the paint's pennant)
    if (v.country !== country) {
      setCountry(v.model, country)
      v.country = country
    }
    const key = `${s.tiers}|${s.loadout}`
    if (v.tierKey !== key) {
      v.tierKey = key
      applyTiers(v.model, parseTiers(s.tiers), parseLoadout(s.loadout))
    }
    if (e.avatarKey !== s.avatar) loadCrew(e, s.avatar)
    const emoteKey = `${s.emote}|${s.emoteAt}`
    if (emoteKey !== e.emoteKey) {
      e.emoteKey = emoteKey
      if (s.emote) e.emotes.play(s.emote)
      else e.emotes.stop()
    }
  }

  // The hatch pose (the player's own crew leans and looks around; the others just stand at the rim).
  function poseCrew(e, dt, elapsed) {
    if (!e.crewRig) return
    const P = e.pose
    const breath = Math.sin(elapsed * 2.2 + e.sessionId.length) * 0.02
    P.reset()
    P.set('Spine1', breath, 0, 0)
    P.set('Neck1', -breath, e.turret * 0.4, 0)
    P.set('ArmL1', -1.05, -0.25, 0.42)
    P.set('ArmR1', -1.05, 0.25, -0.42)
    P.set('ArmL2', -0.75, 0, 0)
    P.set('ArmR2', -0.75, 0, 0)
    e.crewRig.applyPose(P)
    e.emotes.apply(dt)
  }

  return {
    attach,
    // A chat line another player typed: { sessionId, text }.
    chat({ sessionId, text } = {}) {
      players.get(sessionId)?.bubble.say(text)
    },
    get count() {
      return [...players.values()].filter((e) => e.state.area === 'hub').length
    },
    // Every frame. inHub: the local player is in the Hub; camPos: the camera (distances, LODs).
    update(dt, elapsed, inHub, camPos) {
      visible = inHub
      const now = performance.now()
      // The preset's count, thinned by perf.js (at least the nearest one).
      const max = Math.max(1, Math.round((HUB_PRESENCE.maxShown[graphics()] ?? HUB_PRESENCE.maxShown.Medium) * quality.remotes))
      const L2 = quality.lod * quality.lod
      // Who is drawn: the nearest `max` players in the Hub.
      const inArea = []
      for (const e of players.values()) {
        sample(e, now)
        if (visible && e.state.area === 'hub' && interpolate(e, now)) {
          e.d2 = e.pos.distanceToSquared(camPos)
          inArea.push(e)
        } else e.d2 = Infinity
      }
      inArea.sort((a, b) => a.d2 - b.d2)
      const shown = new Set(inArea.slice(0, max))
      for (const e of players.values()) {
        if (!shown.has(e)) {
          if (e.visual) releaseVisual(e)
          e.label.style.display = 'none'
          e.bubble.update(null)
          continue
        }
        if (!e.visual) {
          e.visual = takeVisual()
          e.visual.tierKey = ''
          e.visual.paint = ''
        }
        updateLook(e)
        const M = e.visual.model
        M.root.position.copy(e.pos)
        M.root.quaternion.copy(e.quat)
        M.turret.rotation.y = e.turret
        M.gun.rotation.x = -e.gun
        // Tracks and wheels roll with the speed; far tanks show their merged wheels.
        const lod = e.d2 > HUB_PRESENCE.wheelLodRange ** 2 * L2
        const roll = (e.speed * dt) / TANK.wheelRadius
        for (const side of M.wheels) for (const g of side) {
          g.visible = !lod
          if (!lod) g.rotation.x += roll
        }
        M.wheelLod.visible = lod
        if (lod) M.wheelLod.position.y = REST_Y
        e.visual.trackDist += e.speed * dt
        for (let s = 0; s < 2; s++) {
          for (const sp of M.spinners[s]) sp.rotation.x += (e.speed * dt) / 0.3
          M.treadMats[s].map.offset.y = -e.visual.trackDist / 0.5
        }
        const u = M.flagMat.userData.uniforms
        u.uTime.value = elapsed
        u.uWind.value = Math.min(1, Math.abs(e.speed) / 12 + 0.15)
        // Crew: drawn up close only; an emote stops when the tank drives off.
        if (e.crew) e.crew.visible = e.d2 < HUB_PRESENCE.crewRange ** 2 * L2
        if (Math.abs(e.speed) > 3 && e.emotes.playing) e.emotes.stop()
        // Crew poses at a lower rate when perf.js asks (quality.animStep s; the time adds up).
        e.animT = (e.animT ?? 0) + dt
        if (e.crew?.visible && e.animT >= quality.animStep) {
          poseCrew(e, e.animT, elapsed)
          e.animT = 0
        }
        // Name tag and chat bubble over the tank.
        const head = project(_v.copy(e.pos).setY(e.pos.y + 3.6))
        const name = e.state.username || 'Player'
        if (name !== e.name) {
          e.name = name
          e.label.textContent = name // player-chosen: text only
        }
        const showLabel = head && e.d2 < HUB_PRESENCE.labelRange ** 2
        e.label.style.display = showLabel ? 'block' : 'none'
        if (showLabel) e.label.style.transform = `translate(calc(${Math.round(head.x)}px - 50%), calc(${Math.round(head.y)}px - 100%))`
        e.bubble.update(head ? { x: head.x, y: head.y - 26 } : null)
      }
    },
  }
}
