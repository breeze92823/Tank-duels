// Shells, pellets, napalm canisters, railgun beams and burning pools.
// Rendering: every live round is an instance of one of three InstancedMeshes (shell,
// its glow, canister), coloured per instance by its tier: 3 draw calls however many
// rounds fly (an autocannon burst or a flak blast would otherwise cost dozens).
// Beams are a small pool of stretched cylinders that fade out. Rockets / missiles have their
// own instanced look (exhaust glow = glow instances); mines lie on the ground as instances
// with a blinking light (amber arming, red armed) and blow up through explodeAt.
// Projectiles are ballistic (gravity per weapon, the firing tank's velocity is
// inherited) and stepped on the physics tick; each tick sweeps a ray along its
// path, so even a 115 m/s shell never tunnels through a thin wall. Impacts
// apply real impulses at the hit point (direct) and a falloff blast to every
// body in range (splash), so hits shove and spin tanks and targets.
import { AdditiveBlending, BoxGeometry, Color, ConeGeometry, CylinderGeometry, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Quaternion, SphereGeometry, Vector3 } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { TIER_LOOK } from './config.js'
import { SHOT_QUERY, alpha, groundHeight, raycast } from './physics.js'
import { tankByCollider, tanks } from './tank.js'
import * as audio from './audio.js'

const POOL = 96
const BEAMS = 12 // railgun beams + drone zaps + repair beams
const NONE = []
const _d = new Vector3()
const _p = new Vector3()
const _s = new Vector3()
const _q = new Quaternion()
const _m = new Matrix4()
const _c = new Color()
const Z = new Vector3(0, 0, 1)
const Y = new Vector3(0, 1, 0)

export function createWeapons(scene, fx, hooks = {}) {
  const shellGeo = new CylinderGeometry(0.09, 0.09, 0.7, 6).rotateX(Math.PI / 2)
  const glowGeo = new SphereGeometry(0.28, 8, 6)
  const napalmGeo = new SphereGeometry(0.3, 10, 8)
  // Instance colours: the tracer by Mk tier (TIER_LOOK), napalm orange or blue. HDR, as before.
  const inst = (geo, mat) => {
    const m = new InstancedMesh(geo, mat, POOL)
    m.count = 0
    m.frustumCulled = false
    for (let i = 0; i < POOL; i++) m.setColorAt(i, _c.setRGB(1, 1, 1))
    scene.add(m)
    return m
  }
  const shellInst = inst(shellGeo, new MeshBasicMaterial({ color: '#ffffff', toneMapped: false }))
  const glowInst = inst(glowGeo, new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55, blending: AdditiveBlending, depthWrite: false }))
  const canInst = inst(napalmGeo, new MeshBasicMaterial({ color: '#ffffff', toneMapped: false }))
  // A rocket: body, nose cone, four fins (along +Z).
  const rocketGeo = mergeGeometries([
    new CylinderGeometry(0.1, 0.1, 0.75, 8).rotateX(Math.PI / 2),
    new ConeGeometry(0.1, 0.26, 8).rotateX(Math.PI / 2).translate(0, 0, 0.5),
    new BoxGeometry(0.42, 0.03, 0.16).translate(0, 0, -0.3),
    new BoxGeometry(0.03, 0.42, 0.16).translate(0, 0, -0.3),
  ].map((g) => (g.index ? g.toNonIndexed() : g)))
  const rocketInst = inst(rocketGeo, new MeshStandardMaterial({ color: '#e4e0d8', roughness: 0.5, metalness: 0.3, flatShading: true }))
  // A mine: a squat disc with a little dome; its light is a separate glowing bead.
  const mineGeo = mergeGeometries([new CylinderGeometry(0.46, 0.52, 0.16, 10), new CylinderGeometry(0.2, 0.26, 0.1, 10).translate(0, 0.12, 0)].map((g) => g.toNonIndexed()))
  const mineInst = inst(mineGeo, new MeshStandardMaterial({ color: '#3b3f48', roughness: 0.7, metalness: 0.3, flatShading: true }))
  const mineLightInst = inst(new SphereGeometry(0.08, 6, 4), new MeshBasicMaterial({ color: '#ffffff', toneMapped: false }))
  const EXHAUST = [3.2, 1.6, 0.4]
  const MINE_ARMING = [3, 1.8, 0.2]
  const MINE_ARMED = [4, 0.3, 0.2]
  const mines = [] // { x, y, z, owner, spec, armT, life, t }
  const NAPALM = [3, 1.3, 0.25]
  const NAPALM_BLUE = [0.6, 1.6, 3.6]

  const projectiles = []
  // power: 1, or less after a ricochet (a spent round); exclude: the body its ray ignores;
  // look: 'shell' | 'can'; tier: the shooter's Mk tier for its slot (tracer colour).
  for (let i = 0; i < POOL; i++) projectiles.push({ live: false, key: null, spec: null, look: 'shell', tier: 0, blue: false, owner: null, pos: new Vector3(), prev: new Vector3(), vel: new Vector3(), age: 0, trail: 0, power: 1, exclude: null })
  let cursor = 0

  // Railgun beams: a bright core and a soft glow, stretched muzzle -> end, fading out.
  const beamGeo = new CylinderGeometry(1, 1, 1, 8, 1, true).translate(0, 0.5, 0)
  const beams = []
  for (let i = 0; i < BEAMS; i++) {
    const core = new Mesh(beamGeo, new MeshBasicMaterial({ color: '#ffffff', transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false }))
    const glow = new Mesh(beamGeo, new MeshBasicMaterial({ color: '#ffffff', transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false }))
    core.visible = glow.visible = false
    core.frustumCulled = glow.frustumCulled = false
    scene.add(core, glow)
    beams.push({ core, glow, t: 0, dur: 0.32, r: 0.32 })
  }
  let beamCursor = 0
  function showBeam(from, to, tier) {
    zap(from, to, TIER_LOOK.tracer[tier].shell, 0.07, 0.32)
  }
  // A beam of colour rgb (HDR), core radius `width` (glow ~4.5x), fading over `dur` s.
  function zap(from, to, rgb, width = 0.05, dur = 0.16) {
    const b = beams[beamCursor]
    beamCursor = (beamCursor + 1) % BEAMS
    const len = Math.max(0.1, from.distanceTo(to))
    _d.subVectors(to, from).normalize()
    _q.setFromUnitVectors(Y, _d)
    b.r = width * 4.5
    for (const [m, r, k] of [
      [b.core, width, 1.4],
      [b.glow, b.r, 0.55],
    ]) {
      m.position.copy(from)
      m.quaternion.copy(_q)
      m.scale.set(r, len, r)
      m.material.color.setRGB(rgb[0] * k, rgb[1] * k, rgb[2] * k)
      m.material.opacity = 1
      m.visible = true
    }
    b.t = b.dur = dur
  }

  // An attack drone's zap at `target` from `from`: a ray that must reach that tank (a wall
  // or another tank in the way: no shot, returns false). Damage through damage.js as a small
  // energy round, a red zap, sparks, a pew.
  function droneShot(tank, from, target, spec) {
    const tp = target.body.translation()
    const dx = tp.x - from.x
    const dy = tp.y + 0.5 - from.y
    const dz = tp.z - from.z
    const len = Math.hypot(dx, dy, dz)
    const dir = new Vector3(dx / len, dy / len, dz / len)
    const hit = raycast(from.x, from.y, from.z, dir.x, dir.y, dir.z, len + 2, SHOT_QUERY, tank.body)
    if (!hit || tankByCollider.get(hit.collider.handle) !== target) return false
    const x = from.x + dir.x * hit.toi
    const y = from.y + dir.y * hit.toi
    const z = from.z + dir.z * hit.toi
    const wasAlive = target.alive
    const r = target.dmg.hit(spec, spec.damageType, x, y, z, dir, hit.normal, tank, fx, audio, false)
    if (r.amount > 0) hooks.onHit?.(tank, target, r.amount, wasAlive && !target.alive, true, r.point, r.tag)
    zap(from, _p.set(x, y, z), [3.2, 0.6, 0.4], 0.035, 0.12)
    fx.sparks(x, y, z, -dir.x, 0.3, -dir.z, 4, 4, [3.2, 0.8, 0.4], [1.2, 0.2, 0.1])
    audio.droneZap?.(from, tank.isPlayer)
    return true
  }

  const pools = [] // burning napalm: { x, y, z, r, t, dps, blue, owner }
  const hittables = new Map() // collider handle -> { body, onHit(point, dir, kind) }

  // One round into the pool (it keeps the firing tank's numbers, p.spec, for its whole flight).
  function launch(tank, key, spec, pos, dir, vel, v) {
    const p = projectiles[cursor]
    cursor = (cursor + 1) % POOL
    p.live = true
    p.key = key
    p.spec = spec
    p.owner = tank
    // The shooter's upgrade looks: tracer colour by its slot line's Mk tier; a fire round
    // burns blue from its weapon's blueFrom tier. A lobbed round flies as a canister.
    p.tier = tank.tiers?.[spec.slot] ?? 0
    p.blue = spec.blueFrom != null && p.tier >= spec.blueFrom
    p.look = spec.kind === 'lob' ? 'can' : spec.kind === 'rocket' || spec.kind === 'missile' ? 'rocket' : 'shell'
    // A missile flies at whatever its launcher locked onto (tank.js lockTarget), if anything.
    p.target = spec.kind === 'missile' ? (tank.lockTarget ?? null) : null
    p.pos.copy(pos)
    p.prev.copy(pos)
    if (vel) p.vel.copy(vel)
    else p.vel.copy(dir).multiplyScalar(spec.speed).add(_d.set(v.x, v.y, v.z))
    p.age = 0
    p.trail = 0
    p.power = 1
    p.exclude = tank.body
  }

  // An instant beam (railgun): a ray from the muzzle that damages every tank on it (up to
  // spec.pierce; each after the first takes pierceFalloff x), knocks targets, and stops at
  // the ground or a wall.
  function beam(tank, key, spec, pos, dir) {
    const from = _s.copy(pos)
    let ox = pos.x
    let oy = pos.y
    let oz = pos.z
    let left = spec.range
    let exclude = tank.body
    let pierced = 0
    const end = new Vector3().copy(pos).addScaledVector(dir, spec.range)
    for (let k = 0; k < 8; k++) {
      const hit = raycast(ox, oy, oz, dir.x, dir.y, dir.z, left, SHOT_QUERY, exclude)
      if (!hit) break
      const x = ox + dir.x * hit.toi
      const y = oy + dir.y * hit.toi
      const z = oz + dir.z * hit.toi
      const victim = tankByCollider.get(hit.collider.handle)
      const target = hittables.get(hit.collider.handle)
      if (victim && victim !== tank && pierced < spec.pierce) {
        const s = pierced ? { ...spec, damage: spec.damage * spec.pierceFalloff ** pierced } : spec
        const wasAlive = victim.alive
        const r = victim.dmg.hit(s, spec.damageType, x, y, z, dir, hit.normal, tank, fx, audio, false)
        victim.shove(dir.x * spec.impulse, Math.max(0, dir.y) * spec.impulse * 0.4, dir.z * spec.impulse, x, y, z)
        if (r.amount > 0) hooks.onHit?.(tank, victim, r.amount, wasAlive && !victim.alive, true, r.point, r.tag)
        fx.sparks(x, y, z, -dir.x, 0.4, -dir.z, 14, 8, ...beamSparks(tank, spec))
        audio.armourHit({ x, y, z }, victim.isPlayer)
        pierced++
        exclude = victim.body
      } else if (target) {
        target.onHit({ x, y, z }, dir, key, tank)
        exclude = target.body
      } else {
        end.set(x, y, z)
        fx.sparks(x, y, z, hit.normal.x, hit.normal.y, hit.normal.z, 18, 7, ...beamSparks(tank, spec))
        fx.explosion(x, y, z, hit.normal.x, hit.normal.y, hit.normal.z, 0.35, null)
        break
      }
      ox = x + dir.x * 0.05
      oy = y + dir.y * 0.05
      oz = z + dir.z * 0.05
      left -= hit.toi + 0.05
      if (left <= 0) break
    }
    showBeam(from, end, tank.tiers?.[spec.slot] ?? 0)
    hooks.onImpact?.(tank, key, { x: end.x, y: end.y, z: end.z })
  }
  // Spark colours for a beam, from the shooter's tracer tier (HDR).
  function beamSparks(tank, spec) {
    const t = TIER_LOOK.tracer[tank.tiers?.[spec.slot] ?? 0].shell
    return [t, [t[0] * 0.3, t[1] * 0.3, t[2] * 0.3]]
  }

  // vel: an explicit launch velocity (lobbed rounds); otherwise dir * muzzle speed + the
  // tank's own velocity. Pellets go out as spec.pellets rounds inside a spreadDeg cone;
  // a beam is resolved at once.
  // A direction jittered inside a cone of half-angle `cone` rad (uniform over its cap).
  function jitter(dir, cone, out) {
    const a = Math.random() * Math.PI * 2
    const r = Math.sqrt(Math.random()) * Math.tan(cone)
    out.set(Math.cos(a) * r, Math.sin(a) * r, 1).normalize()
    _q.setFromUnitVectors(Z, dir)
    return out.applyQuaternion(_q)
  }

  // A mine dropped behind the hull, on the ground; the owner's oldest goes past maxMines.
  function dropMine(tank, spec) {
    const t = tank.body.translation()
    const r = tank.body.rotation()
    _q.set(r.x, r.y, r.z, r.w)
    _d.set(0, 0, 1).applyQuaternion(_q)
    const x = t.x - _d.x * 3.1
    const z = t.z - _d.z * 3.1
    const y = groundHeight(x, z, t.y + 2, t.y - 1)
    let own = 0
    for (const m of mines) if (m.owner === tank) own++
    if (own >= spec.maxMines) mines.splice(mines.findIndex((m) => m.owner === tank), 1)
    mines.push({ x, y, z, owner: tank, spec, armT: spec.armTime, life: spec.mineLife, t: Math.random() })
    audio[spec.sound]?.({ x, y, z }, tank.isPlayer)
  }

  function fire(tank, key, pos, dir, vel = null) {
    const spec = tank.weaponSpec(key)
    const v = tank.body.linvel()
    if (spec.kind === 'mine') {
      dropMine(tank, spec)
      hooks.onFire?.(tank, key)
      return
    }
    if (spec.kind === 'beam') beam(tank, key, spec, pos, dir)
    else if (spec.kind === 'pellets') {
      const cone = (spec.spreadDeg * Math.PI) / 180
      for (let i = 0; i < spec.pellets; i++) {
        // A random direction inside the cone (uniform over its cap).
        const a = Math.random() * Math.PI * 2
        const r = Math.sqrt(Math.random()) * Math.tan(cone)
        _p.set(Math.cos(a) * r, Math.sin(a) * r, 1).normalize()
        _q.setFromUnitVectors(Z, dir)
        _p.applyQuaternion(_q)
        launch(tank, key, spec, pos, _p.clone(), null, v)
      }
    } else launch(tank, key, spec, pos, spec.spreadDeg ? jitter(dir, (spec.spreadDeg * Math.PI) / 180, _p).clone() : dir, vel, v)
    // Muzzle blast (fx), sound, and ground under a low barrel for the dust.
    const right = _p.set(dir.z, 0, -dir.x).normalize()
    const gy = groundHeight(pos.x, pos.z, pos.y + 1, null)
    fx.muzzleBlast(pos.x, pos.y, pos.z, dir.x, dir.y, dir.z, right.x, right.z, v, gy)
    audio[spec.sound]?.(pos, tank.isPlayer)
    hooks.onFire?.(tank, key)
  }

  // Returns false when the round glanced off and flies on (ricochet), true when it is spent.
  function explodeAt(p, x, y, z, nx, ny, nz, collider) {
    const spec = p.spec
    const owner = p.owner
    const dir = _d.copy(p.vel).normalize()
    const victim = collider ? tankByCollider.get(collider.handle) : null
    const hit = collider ? hittables.get(collider.handle) : null
    let hullColor = null
    const power = p.power
    if (victim && victim !== owner) {
      // Direct hit: traced onto the real armour (damage.js) - the zone, the slope and
      // the parts there decide the damage and the effects.
      const wasAlive = victim.alive
      const r = victim.dmg.hit(power < 1 ? { ...spec, damage: spec.damage * power } : spec, spec.damageType, x, y, z, dir, { x: nx, y: ny, z: nz }, owner, fx, audio, p.blue)
      // The shell's momentum, horizontal-heavy, at the hit point (a turret hit twists the hull).
      const imp = spec.impulse * power * (r.ricochet ? 0.35 : 1)
      victim.shove(dir.x * imp, Math.max(0, dir.y) * imp * 0.4, dir.z * imp, x, y, z)
      if (r.amount > 0 || r.ricochet) hooks.onHit?.(owner, victim, r.amount, wasAlive && !victim.alive, !r.ricochet, r.point, r.tag)
      if (r.ricochet && spec.kind === 'shell') {
        // Glanced off: the round skips away along the mirrored path, slower, and is spent.
        const sp = p.vel.length() * 0.55
        p.vel.set(r.reflect.x * sp, r.reflect.y * sp, r.reflect.z * sp)
        p.pos.set(r.point.x + r.normal.x * 0.15, r.point.y + r.normal.y * 0.15, r.point.z + r.normal.z * 0.15)
        p.prev.copy(p.pos)
        p.power = 0.35
        p.exclude = victim.body
        p.age = Math.max(p.age, spec.life - 1.2) // it doesn't fly far
        return false
      }
      fx.armourChips(r.point.x, r.point.y, r.point.z, r.normal.x, r.normal.y, r.normal.z, '#' + victim.model.baseColors[0].getHexString())
      if (spec.caliber !== 'small' || Math.random() < 0.3) audio.armourHit(r.point, victim.isPlayer) // a burst of small rounds: a few clanks, not one per round
      hullColor = '#' + victim.model.baseColors[1].getHexString()
    }
    if (hit) hit.onHit({ x, y, z }, dir, p.key, owner)

    // Splash: falloff damage + a blast impulse toward each body's far side (so it tips away).
    for (const t of spec.splashRadius > 0 ? tanks : NONE) {
      if (!t.active) continue
      const tp = t.body.translation()
      const d = Math.hypot(tp.x - x, tp.y - y, tp.z - z)
      if (d > spec.splashRadius + 2.5) continue
      const f = Math.max(0, 1 - Math.max(0, d - 1.5) / spec.splashRadius)
      if (f <= 0) continue
      const k = spec.splashImpulse * f * power
      t.dmg.splash(x, y, z, f, fx) // soot on the side facing the blast; a low blast hurts the tracks
      const ux = (tp.x - x) / (d || 1)
      const uz = (tp.z - z) / (d || 1)
      // Blast: outward + lift, applied low on the side facing the explosion, so the near
      // side heaves up and the tank rocks away from it (the springs bring it back).
      t.shove(ux * k * 0.8, k * 1.1, uz * k * 0.8, tp.x - ux * 1.3, tp.y - 0.9, tp.z - uz * 1.3)
      if (t !== victim && t.alive && t !== owner) {
        const dmg = Math.round(spec.splashDamage * f * power)
        if (dmg > 0) {
          const wasAlive = t.alive
          t.damage(dmg, owner, null, null)
          hooks.onHit?.(owner, t, dmg, wasAlive && !t.alive, false, { x: tp.x, y: tp.y + 1.5, z: tp.z })
        }
      } else if (t === owner && t.alive && d < spec.splashRadius * 0.6) {
        t.damage(Math.round(spec.splashDamage * f * 0.5), owner, null, null) // too close to your own blast
      }
    }
    for (const h of spec.splashRadius > 0 ? hittables.values() : NONE) {
      if (h === hit || !h.body) continue
      const bp = h.body.translation()
      const d = Math.hypot(bp.x - x, bp.y - y, bp.z - z)
      if (d > spec.splashRadius) continue
      const f = 1 - d / spec.splashRadius
      h.body.applyImpulseAtPoint({ x: ((bp.x - x) / (d || 1)) * f * 18, y: f * 14, z: ((bp.z - z) / (d || 1)) * f * 18 }, { x: bp.x, y: bp.y - 0.3, z: bp.z }, true)
      h.onSplash?.(f, owner)
    }

    if (spec.impact === 'blast') {
      fx.explosion(x, y, z, nx, ny, nz, (power < 1 ? 0.6 : 1) * (spec.blastScale ?? 1), hullColor)
      audio.explosion({ x, y, z }, false)
    } else if (spec.impact === 'spark') {
      // Small rounds: a spray of sparks and a puff of dust, no explosion.
      fx.sparks(x, y, z, nx, ny, nz, 5, 5)
      if (!victim) audio.smallImpact?.({ x, y, z })
    } else {
      fx.napalmBurst(x, y, z, p.blue)
      audio.napalmBurst({ x, y, z })
      // Burning pools splashed round the impact, each on the ground beneath it.
      for (let i = 0; i < spec.puddles; i++) {
        const a = (i / spec.puddles) * Math.PI * 2 + Math.random() * 0.6
        const r = i === 0 ? 0 : spec.spread * (0.45 + Math.random() * 0.55)
        const px = x + Math.cos(a) * r
        const pz = z + Math.sin(a) * r
        const py = groundHeight(px, pz, y + 3, y)
        pools.push({ x: px, y: py, z: pz, r: spec.puddleRadius * (i === 0 ? 1.2 : 0.7 + Math.random() * 0.4), t: spec.burnTime + Math.random(), dps: spec.dps, blue: p.blue, owner })
      }
      hooks.onNapalm?.(owner)
    }
    hooks.onImpact?.(owner, p.key, { x, y, z })
    p.live = false
    return true
  }

  return {
    projectiles,
    pools,
    mines,
    zap,
    droneShot,
    fire,
    // Something shells can hit besides tanks (tutorial targets).
    registerHittable(collider, handler) {
      hittables.set(collider.handle, handler)
      return () => hittables.delete(collider.handle)
    },

    tick(dt) {
      for (const p of projectiles) {
        if (!p.live) continue
        const spec = p.spec
        p.age += dt
        p.prev.copy(p.pos)
        p.vel.y -= spec.gravity * dt
        // A missile turns toward its locked target at turnRate (after a short straight launch).
        if (p.target && p.age > 0.15 && p.target.alive && p.target.active) {
          const tp = p.target.body.translation()
          _p.set(tp.x - p.pos.x, tp.y + 0.6 - p.pos.y, tp.z - p.pos.z).normalize()
          const sp = p.vel.length()
          _d.copy(p.vel).divideScalar(sp)
          const ang = _d.angleTo(_p)
          if (ang > 1e-4) _d.lerp(_p, Math.min(1, (spec.turnRate * dt) / ang)).normalize()
          p.vel.copy(_d).multiplyScalar(sp)
        }
        const step = p.vel.length() * dt
        _d.copy(p.vel).normalize()
        const hit = raycast(p.pos.x, p.pos.y, p.pos.z, _d.x, _d.y, _d.z, step, SHOT_QUERY, p.exclude)
        if (hit) {
          const x = p.pos.x + _d.x * hit.toi
          const y = p.pos.y + _d.y * hit.toi
          const z = p.pos.z + _d.z * hit.toi
          p.pos.set(x, y, z)
          if (explodeAt(p, x, y, z, hit.normal.x, hit.normal.y, hit.normal.z, hit.collider)) continue
          fx.shellTrail(p.pos.x, p.pos.y, p.pos.z, false)
          continue
        }
        p.pos.addScaledVector(p.vel, dt)
        if (p.age > spec.life || p.pos.y < -20) {
          p.live = false
          continue
        }
        if (spec.trail === 'rocket') fx.rocketTrail(p.pos.x, p.pos.y, p.pos.z, ++p.trail % 2 === 0)
        else if (spec.trail !== 'none') fx.shellTrail(p.pos.x, p.pos.y, p.pos.z, spec.trail === 'fire', p.blue)
      }

      // Mines: arm, wait, and blow up under the first enemy that rolls within triggerRadius.
      for (let i = mines.length - 1; i >= 0; i--) {
        const m = mines[i]
        m.t += dt
        m.life -= dt
        if (m.armT > 0) m.armT -= dt
        let boom = m.life <= 0 || !m.owner.active
        if (!boom && m.armT <= 0) {
          for (const t of tanks) {
            if (t === m.owner || !t.active || !t.alive) continue
            const tp = t.body.translation()
            if (Math.hypot(tp.x - m.x, tp.z - m.z) < m.spec.triggerRadius && Math.abs(tp.y - m.y) < 2.5) {
              boom = true
              break
            }
          }
        }
        if (!boom) continue
        mines.splice(i, 1)
        if (m.life <= 0 || !m.owner.active) continue // expired: it just goes
        // Through explodeAt as a stationary round: splash damage, the upward throw, the blast.
        const blast = { live: true, key: 'mine', spec: m.spec, owner: m.owner, vel: new Vector3(0, 1, 0), power: 1, blue: false, pos: new Vector3(m.x, m.y, m.z) }
        explodeAt(blast, m.x, m.y + 0.2, m.z, 0, 1, 0, null)
      }

      // Burning pools: damage over time to whatever stands in them.
      for (let i = pools.length - 1; i >= 0; i--) {
        const f = pools[i]
        f.t -= dt
        if (f.t <= 0) {
          pools.splice(i, 1)
          continue
        }
        for (const t of tanks) {
          if (!t.alive || !t.active) continue
          const tp = t.body.translation()
          if (Math.hypot(tp.x - f.x, tp.z - f.z) > f.r + 1.2 || Math.abs(tp.y - f.y) > 2.5) continue
          t.burning = 0.6
          const dmg = f.dps * dt
          const wasAlive = t.alive
          t.damage(dmg, f.owner === t ? null : f.owner, null, null)
          hooks.onBurn?.(f.owner, t, dmg, wasAlive && !t.alive)
        }
      }
    },

    // Per frame: interpolated projectile meshes + pool flames + the fire loop's volume.
    update(dt, listener) {
      // Rounds -> instances (position interpolated between ticks, nose along the velocity).
      let ns = 0
      let nc = 0
      let nr = 0
      let ng = 0
      for (const p of projectiles) {
        if (!p.live) continue
        _p.lerpVectors(p.prev, p.pos, alpha)
        _d.copy(p.vel).normalize()
        _q.setFromUnitVectors(Z, _d)
        if (p.look === 'rocket') {
          _m.compose(_p, _q, _s.setScalar(p.spec.kind === 'missile' ? 1.3 : 1))
          rocketInst.setMatrixAt(nr++, _m)
          // Exhaust: a hot glow at the tail.
          _p.addScaledVector(_d, -0.55)
          _m.compose(_p, _q, _s.setScalar(0.9))
          glowInst.setMatrixAt(ng, _m)
          glowInst.setColorAt(ng++, _c.setRGB(EXHAUST[0], EXHAUST[1], EXHAUST[2]))
        } else if (p.look === 'can') {
          _m.compose(_p, _q, _s.setScalar(1))
          canInst.setMatrixAt(nc, _m)
          const c = p.blue ? NAPALM_BLUE : NAPALM
          canInst.setColorAt(nc++, _c.setRGB(c[0], c[1], c[2]))
        } else {
          _m.compose(_p, _q, _s.setScalar(p.spec.shellScale ?? 1))
          shellInst.setMatrixAt(ns, _m)
          glowInst.setMatrixAt(ng, _m)
          const t = TIER_LOOK.tracer[p.tier]
          shellInst.setColorAt(ns++, _c.setRGB(t.shell[0], t.shell[1], t.shell[2]))
          glowInst.setColorAt(ng++, _c.setRGB(t.glow[0], t.glow[1], t.glow[2]))
        }
      }
      // Mines on the ground, each with its light: amber while arming, a red blink once armed.
      let nm = 0
      for (const m of mines) {
        _q.identity()
        _p.set(m.x, m.y + 0.08, m.z)
        _m.compose(_p, _q, _s.setScalar(1))
        mineInst.setMatrixAt(nm, _m)
        _p.y += 0.22
        _m.compose(_p, _q, _s.setScalar(1))
        mineLightInst.setMatrixAt(nm, _m)
        const on = m.armT > 0 || Math.sin(m.t * 9) > 0
        const c = m.armT > 0 ? MINE_ARMING : MINE_ARMED
        const k = on ? 1 : 0.08
        mineLightInst.setColorAt(nm++, _c.setRGB(c[0] * k, c[1] * k, c[2] * k))
      }
      for (const [m, n] of [
        [shellInst, ns],
        [glowInst, ng],
        [canInst, nc],
        [rocketInst, nr],
        [mineInst, nm],
        [mineLightInst, nm],
      ]) {
        m.count = n
        if (n) {
          m.instanceMatrix.needsUpdate = true
          if (m.instanceColor) m.instanceColor.needsUpdate = true
        }
      }
      // Beams fade out.
      for (const b of beams) {
        if (b.t <= 0) continue
        b.t -= dt
        const k = Math.max(0, b.t / b.dur)
        b.core.material.opacity = k
        b.glow.material.opacity = k * 0.8
        b.glow.scale.x = b.glow.scale.z = b.r * (1.6 - k * 0.6)
        if (b.t <= 0) b.core.visible = b.glow.visible = false
      }
      let near = 0
      for (const f of pools) {
        const fade = Math.min(1, f.t / 1.2)
        const n = dt * f.r * f.r * 6 * fade
        let count = Math.floor(n) + (Math.random() < n % 1 ? 1 : 0)
        while (count-- > 0) fx.burn(f.x, f.y, f.z, f.r, 0.6 + fade * 0.5, f.blue)
        const d = Math.hypot(f.x - listener.x, f.z - listener.z)
        near = Math.max(near, fade / (1 + (d / 12) ** 2))
      }
      audio.setFireLevel(near)
    },

    clear() {
      for (const p of projectiles) p.live = false
      for (const b of beams) {
        b.t = 0
        b.core.visible = b.glow.visible = false
      }
      pools.length = 0
      mines.length = 0
    },
  }
}
