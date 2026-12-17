// Shells, napalm canisters and burning pools.
// Projectiles are ballistic (gravity per weapon, the firing tank's velocity is
// inherited) and stepped on the physics tick; each tick sweeps a ray along its
// path, so even a 115 m/s shell never tunnels through a thin wall. Impacts
// apply real impulses at the hit point (direct) and a falloff blast to every
// body in range (splash), so hits shove and spin tanks and targets.
import { AdditiveBlending, Color, CylinderGeometry, Mesh, MeshBasicMaterial, SphereGeometry, Vector3 } from 'three'
import { TIER_LOOK } from './config.js'
import { SHOT_QUERY, alpha, groundHeight, raycast } from './physics.js'
import { tankByCollider, tanks } from './tank.js'
import * as audio from './audio.js'

const POOL = 24
const _d = new Vector3()
const _p = new Vector3()

export function createWeapons(scene, fx, hooks = {}) {
  const shellGeo = new CylinderGeometry(0.09, 0.09, 0.7, 6).rotateX(Math.PI / 2)
  // Tracer colours per cannon Mk tier (shared by every shell; same shader, so no compile).
  const shellMats = TIER_LOOK.tracer.map((t) => new MeshBasicMaterial({ color: new Color(...t.shell), toneMapped: false }))
  const glowGeo = new SphereGeometry(0.28, 8, 6)
  const glowMats = TIER_LOOK.tracer.map((t) => new MeshBasicMaterial({ color: new Color(...t.glow), transparent: true, opacity: 0.55, blending: AdditiveBlending, depthWrite: false }))
  const napalmGeo = new SphereGeometry(0.3, 10, 8)
  const napalmMat = new MeshBasicMaterial({ color: new Color(3, 1.3, 0.25), toneMapped: false })
  const napalmBlueMat = new MeshBasicMaterial({ color: new Color(0.6, 1.6, 3.6), toneMapped: false })

  const projectiles = []
  for (let i = 0; i < POOL; i++) {
    const shell = new Mesh(shellGeo, shellMats[0])
    shell.add(new Mesh(glowGeo, glowMats[0]))
    const can = new Mesh(napalmGeo, napalmMat)
    shell.visible = can.visible = false
    scene.add(shell, can)
    // power: 1, or less after a ricochet (a spent round); exclude: the body its ray ignores.
    projectiles.push({ live: false, key: 'cannon', spec: null, blue: false, owner: null, pos: new Vector3(), prev: new Vector3(), vel: new Vector3(), age: 0, shell, can, trail: 0, power: 1, exclude: null })
  }
  let cursor = 0

  const pools = [] // burning napalm: { x, y, z, r, t, dps, blue, owner }
  const hittables = new Map() // collider handle -> { body, onHit(point, dir, kind) }

  // vel: an explicit launch velocity (lobbed rounds); otherwise dir * muzzle speed + the tank's own velocity.
  // The round keeps the firing tank's numbers (p.spec) for its whole flight.
  function fire(tank, key, pos, dir, vel = null) {
    const spec = tank.weaponSpec(key)
    const p = projectiles[cursor]
    cursor = (cursor + 1) % POOL
    const v = tank.body.linvel()
    p.live = true
    p.key = key
    p.spec = spec
    p.owner = tank
    // The shooter's upgrade looks: tracer colour by cannon tier, blue napalm at the top tier.
    const tier = tank.tiers?.cannon ?? 0
    p.shell.material = shellMats[tier]
    p.shell.children[0].material = glowMats[tier]
    p.blue = key === 'napalm' && (tank.tiers?.napalm ?? 0) >= TIER_LOOK.blueNapalmTier
    p.can.material = p.blue ? napalmBlueMat : napalmMat
    p.pos.copy(pos)
    p.prev.copy(pos)
    if (vel) p.vel.copy(vel)
    else p.vel.copy(dir).multiplyScalar(spec.speed).add(_d.set(v.x, v.y, v.z))
    p.age = 0
    p.trail = 0
    p.power = 1
    p.exclude = tank.body
    p.shell.visible = key === 'cannon'
    p.can.visible = key === 'napalm'
    // Muzzle blast (fx), sound, and ground under a low barrel for the dust.
    const right = _p.set(dir.z, 0, -dir.x).normalize()
    const gy = groundHeight(pos.x, pos.z, pos.y + 1, null)
    fx.muzzleBlast(pos.x, pos.y, pos.z, dir.x, dir.y, dir.z, right.x, right.z, v, gy)
    if (key === 'cannon') audio.cannonFire(pos, tank.isPlayer)
    else audio.napalmLaunch(pos, tank.isPlayer)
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
      const r = victim.dmg.hit(power < 1 ? { ...spec, damage: spec.damage * power } : spec, p.key, x, y, z, dir, { x: nx, y: ny, z: nz }, owner, fx, audio, p.blue)
      // The shell's momentum, horizontal-heavy, at the hit point (a turret hit twists the hull).
      const imp = spec.impulse * power * (r.ricochet ? 0.35 : 1)
      victim.shove(dir.x * imp, Math.max(0, dir.y) * imp * 0.4, dir.z * imp, x, y, z)
      if (r.amount > 0 || r.ricochet) hooks.onHit?.(owner, victim, r.amount, wasAlive && !victim.alive, !r.ricochet, r.point, r.tag)
      if (r.ricochet && p.key === 'cannon') {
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
      audio.armourHit(r.point, victim.isPlayer)
      hullColor = '#' + victim.model.baseColors[1].getHexString()
    }
    if (hit) hit.onHit({ x, y, z }, dir, p.key, owner)

    // Splash: falloff damage + a blast impulse toward each body's far side (so it tips away).
    for (const t of tanks) {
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
    for (const h of hittables.values()) {
      if (h === hit || !h.body) continue
      const bp = h.body.translation()
      const d = Math.hypot(bp.x - x, bp.y - y, bp.z - z)
      if (d > spec.splashRadius) continue
      const f = 1 - d / spec.splashRadius
      h.body.applyImpulseAtPoint({ x: ((bp.x - x) / (d || 1)) * f * 18, y: f * 14, z: ((bp.z - z) / (d || 1)) * f * 18 }, { x: bp.x, y: bp.y - 0.3, z: bp.z }, true)
      h.onSplash?.(f, owner)
    }

    if (p.key === 'cannon') {
      fx.explosion(x, y, z, nx, ny, nz, power < 1 ? 0.6 : 1, hullColor)
      audio.explosion({ x, y, z }, false)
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
    p.shell.visible = p.can.visible = false
    return true
  }

  return {
    projectiles,
    pools,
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
          p.shell.visible = p.can.visible = false
          continue
        }
        fx.shellTrail(p.pos.x, p.pos.y, p.pos.z, p.key === 'napalm', p.blue)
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
      for (const p of projectiles) {
        if (!p.live) continue
        const m = p.key === 'cannon' ? p.shell : p.can
        m.position.lerpVectors(p.prev, p.pos, alpha)
        _d.copy(m.position).add(p.vel)
        m.lookAt(_d)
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
      for (const p of projectiles) {
        p.live = false
        p.shell.visible = p.can.visible = false
      }
      pools.length = 0
    },
  }
}
