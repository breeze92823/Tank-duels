// Support items (the Drone Hangar; WEAPONS entries with slot 'support', tank.loadout.support).
// Not fired with the trigger: this runs them every physics tick, and the Support button
// (R / its hotbar slot: tank.supportReq) triggers the active part when it is off cooldown.
//   attack: a drone orbits the tank and zaps the nearest enemy in range with a clear line
//           every `interval` s (weapons.droneShot); active = `rateBoost` x fire rate.
//   repair: a drone rides along; active = it flies in close and heals `heal` x max armour
//           over `duration` s, with a green beam onto the hull.
//   shield: a drone rides along; active = a bubble round the tank soaks `absorb` damage
//           (tank.damage spends tank.shieldHp first) for `duration` s or until it breaks.
// State lives on the tank (supportCd, supportT, shieldHp, droneAngle...), reset by tank.reset.
// Cost: every drone is an instance of one mesh (+ its glowing eye); a bubble is one of a
// small pool of spheres.
import { AdditiveBlending, BoxGeometry, Color, CylinderGeometry, DoubleSide, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Quaternion, SphereGeometry, Vector3 } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { tanks } from './tank.js'
import { segmentClear } from './physics.js'
import * as audio from './audio.js'

const MAX_DRONES = 8
const BUBBLES = 4
const EYE = { attack: [3.2, 0.5, 0.3], repair: [0.6, 3.2, 0.8], shield: [0.5, 2.2, 3.4] }
const _m = new Matrix4()
const _q = new Quaternion()
const _p = new Vector3()
const _t = new Vector3()
const _s = new Vector3()
const _c = new Color()

export function createSupport(scene, { fx, weapons }) {
  // A little quad-copter: body, four arms, four rotor discs, a sensor dome.
  const parts = [new BoxGeometry(0.5, 0.16, 0.5)]
  for (const [x, z] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ]) {
    parts.push(new BoxGeometry(0.42, 0.05, 0.08).rotateY(Math.atan2(z, x)).translate(x * 0.24, 0.02, z * 0.24))
    parts.push(new CylinderGeometry(0.2, 0.2, 0.025, 10).translate(x * 0.4, 0.07, z * 0.4))
  }
  const droneGeo = mergeGeometries(parts.map((g) => g.toNonIndexed()))
  const body = new InstancedMesh(droneGeo, new MeshStandardMaterial({ color: '#3b3f48', roughness: 0.5, metalness: 0.5, flatShading: true }), MAX_DRONES)
  const eye = new InstancedMesh(new SphereGeometry(0.11, 8, 6), new MeshBasicMaterial({ color: '#ffffff', toneMapped: false }), MAX_DRONES)
  for (const m of [body, eye]) {
    m.count = 0
    m.frustumCulled = false
    for (let i = 0; i < MAX_DRONES; i++) m.setColorAt(i, _c.setRGB(1, 1, 1))
    m.castShadow = m === body
    scene.add(m)
  }
  const bubbles = []
  for (let i = 0; i < BUBBLES; i++) {
    const b = new Mesh(new SphereGeometry(3.7, 24, 16), new MeshBasicMaterial({ color: '#1f9fd0', transparent: true, opacity: 0.2, blending: AdditiveBlending, depthWrite: false, side: DoubleSide }))
    b.visible = false
    b.frustumCulled = false
    scene.add(b)
    bubbles.push(b)
  }
  let time = 0
  let healZapT = 0

  // Where a tank's drone is (world): orbiting, or close above the hull while repairing.
  function dronePos(t, spec, out) {
    const p = t.renderPosition
    if (spec.role === 'repair' && t.supportT > 0) return out.set(p.x + Math.cos(t.droneAngle * 3) * 1.1, p.y + 2.1, p.z + Math.sin(t.droneAngle * 3) * 1.1)
    if (spec.role === 'shield') return out.set(p.x, p.y + 3 + Math.sin(time * 2 + t.droneAngle) * 0.12, p.z)
    return out.set(p.x + Math.cos(t.droneAngle) * 2.7, p.y + 2.4 + Math.sin(time * 2.2 + t.droneAngle) * 0.15, p.z + Math.sin(t.droneAngle) * 2.7)
  }

  // The nearest live enemy within range that the drone can see.
  function pickTarget(t, from, range) {
    let best = null
    let bestD = range
    for (const o of tanks) {
      if (o === t || !o.active || !o.alive) continue
      const op = o.body.translation()
      const d = Math.hypot(op.x - from.x, op.y - from.y, op.z - from.z)
      if (d >= bestD) continue
      if (segmentClear(from.x, from.y, from.z, op.x, op.y + 0.6, op.z) < 1) continue
      best = o
      bestD = d
    }
    return best
  }

  function activate(t, spec) {
    t.supportCd = spec.cooldown
    t.supportT = spec.duration
    const p = t.body.translation()
    if (spec.role === 'shield') {
      t.shieldHp = spec.absorb
      t.shieldFlash = 1
      audio.shieldUp(p, t.isPlayer)
    } else if (spec.role === 'repair') {
      audio.repairStart(p, t.isPlayer)
      fx.upgradeBurst(p.x, p.y + 0.6, p.z, [0.6, 3, 0.8], false)
    } else audio.droneBoost(p, t.isPlayer)
  }

  return {
    // Per physics tick (main.js onTick). canAct: false in the Hub (no activations, no shots).
    tick(dt, canAct) {
      time += dt
      for (const t of tanks) {
        const id = t.loadout?.support
        if (!id || !t.active) continue
        const spec = t.weaponSpec(id)
        t.droneAngle += dt * 1.25
        if (t.supportCd > 0) t.supportCd = Math.max(0, t.supportCd - dt)
        if (t.supportT > 0) t.supportT = Math.max(0, t.supportT - dt)
        if (t.shieldFlash > 0) t.shieldFlash = Math.max(0, t.shieldFlash - dt * 3)
        if (t.supportReq) {
          t.supportReq = false
          if (canAct && t.alive && t.supportCd <= 0) activate(t, spec)
        }
        if (!t.alive || !canAct) continue
        if (spec.role === 'attack') {
          t.droneFireT -= dt * (t.supportT > 0 ? spec.rateBoost : 1)
          if (t.droneFireT <= 0) {
            dronePos(t, spec, _p)
            const target = pickTarget(t, _p, spec.range)
            t.droneFireT = target && weapons.droneShot(t, _p, target, spec) ? spec.interval : 0.25
          }
        } else if (spec.role === 'repair' && t.supportT > 0) {
          t.hp = Math.min(t.maxHp, t.hp + (spec.heal * t.maxHp * dt) / spec.duration)
        } else if (spec.role === 'shield' && t.supportT <= 0 && t.shieldHp > 0) t.shieldHp = 0 // timed out
      }
    },

    // Per frame: drones, their eyes, bubbles, the repair beam.
    update(dt) {
      let n = 0
      healZapT -= dt
      const zapNow = healZapT <= 0
      if (zapNow) healZapT = 0.12
      for (const b of bubbles) b.visible = false
      let nb = 0
      for (const t of tanks) {
        const id = t.loadout?.support
        if (!id || !t.active || !t.alive || n >= MAX_DRONES) continue
        const spec = t.weaponSpec(id)
        dronePos(t, spec, _p)
        _q.setFromAxisAngle(_t.set(0, 1, 0), -t.droneAngle)
        _m.compose(_p, _q, _s.setScalar(1))
        body.setMatrixAt(n, _m)
        _t.set(0, -0.08, 0.22).applyQuaternion(_q).add(_p)
        _m.compose(_t, _q, _s.setScalar(1))
        eye.setMatrixAt(n, _m)
        const e = EYE[spec.role]
        const k = t.supportT > 0 ? 1.4 : t.supportCd > 0 ? 0.35 : 1 // dim while recharging
        eye.setColorAt(n++, _c.setRGB(e[0] * k, e[1] * k, e[2] * k))
        // Repair: a green beam from the drone onto the hull, re-struck a few times a second.
        if (spec.role === 'repair' && t.supportT > 0 && zapNow) {
          const p = t.renderPosition
          weapons.zap(_p, _t.set(p.x + (Math.random() - 0.5) * 2, p.y + 0.4, p.z + (Math.random() - 0.5) * 3), [0.6, 3, 0.8], 0.05)
        }
        // Shield: the bubble, brighter as it is hit, flickering as it runs low or out.
        if (t.shieldHp > 0 && nb < BUBBLES) {
          const b = bubbles[nb++]
          const left = Math.min(1, t.shieldHp / spec.absorb) // a boss's phase shield is bigger
          b.position.copy(t.renderPosition)
          b.scale.setScalar(1 + Math.sin(time * 6) * 0.015 + t.shieldFlash * 0.06)
          b.material.opacity = (0.06 + 0.08 * left + t.shieldFlash * 0.3) * (t.supportT < 0.8 && Math.sin(time * 40) > 0 ? 0.4 : 1)
          b.visible = true
        }
      }
      body.count = eye.count = n
      if (n) {
        body.instanceMatrix.needsUpdate = true
        eye.instanceMatrix.needsUpdate = true
        eye.instanceColor.needsUpdate = true
      }
    },
  }
}
