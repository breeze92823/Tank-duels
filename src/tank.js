// A tank: one dynamic Rapier rigid body carried by raycast suspension.
//
// Physics, per 60 Hz tick:
//  - Suspension: every road wheel casts a ray down the hull's -Y. A spring-damper
//    (natural frequency TANK.springHz, damping ratio TANK.dampingRatio) pushes the
//    hull up at that wheel's strut. Ramps tilt the hull, landings compress it, a
//    hard stop catches it before the belly scrapes.
//  - Traction: drive and side-grip impulses act at each loaded wheel's contact
//    patch (below the centre of mass), so the hull squats when it pulls away,
//    noses down when it brakes and leans out of turns. Grip is limited by the
//    load on the wheels (friction coefficient x normal impulse): a tank that is
//    barely touching the ground cannot steer, and a big hit makes it slide.
//  - Steering: tracks pivot the hull toward the stick direction (or reverse
//    toward it when it points behind).
//  - Recoil, explosions and direct hits are impulses at real points on the body,
//    so they rock and spin it naturally.
//  - Jump and dash are impulses too; a flipped tank rights itself after a moment.
//
// Visuals (per frame): turret traverse/gun elevation, barrel recoil, wheel travel
// and spin, track belts and tread scroll, antenna whip, flag, hit flash, crew
// pose (the commander stands in the hatch, leans with the hull's acceleration,
// ducks when hit and looks at where the gun is aiming).
import { Color, Quaternion, Vector3 } from 'three'
import { DEFAULT_LOADOUT, TANK } from './config.js'
import { quality } from './perf.js'
import { WEAPON_KEYS, baseStats } from './loadout.js'
import { HITBOX_GROUPS, RAPIER, TANK_GROUPS, bindMesh, groundHeight, raycast, unbindMesh, world } from './physics.js'
import { DamageModel } from './damage.js'
import { buildTankModel } from './tankModel.js'
import { applyTiers, setCountry, setPaint } from './tankKits.js'
import { PlayerRig, PoseBuffer } from './avatar/rig.js'

export const tanks = []
export const tankByCollider = new Map() // collider handle -> tank

const N_WHEELS = TANK.wheelsPerSide * 2
const WORLD_UP = new Vector3(0, 1, 0)
const TURRET_OFFSET = new Vector3(0, 0.44, -0.3)
const GUN_OFFSET = new Vector3(0, 0.4, 1.15)
const MUZZLE_LEN = 3.25
const CHARRED = new Color('#2b2622')
const GRIME = new Color('#3a332c') // soot and scorching build up on a battered hull

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v)
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a))

// Scratch (no per-tick allocation).
const _q = new Quaternion()
const _qi = new Quaternion()
const _qa = new Quaternion()
const _right = new Vector3()
const _up = new Vector3()
const _fwd = new Vector3()
const _o = new Vector3()
const _v = new Vector3()
const _w = new Vector3()
const _imp = new Vector3()
const _pt = new Vector3()
const _com = new Vector3()
const _r = new Vector3()
const Y_AXIS = new Vector3(0, 1, 0)
const X_AXIS = new Vector3(1, 0, 0)

// Launch angle that lands a shell (speed v, gravity g) at horizontal distance d,
// height dy (the flatter of the two solutions).
export function ballisticAngle(d, dy, v, g) {
  if (d < 0.5 || g <= 0) return Math.atan2(dy, Math.max(d, 0.01)) // no drop (beams): aim straight
  const v2 = v * v
  const disc = v2 * v2 - g * (g * d * d + 2 * dy * v2)
  if (disc < 0) return Math.PI / 4
  return Math.atan((v2 - Math.sqrt(disc)) / (g * d))
}

// Launch velocity for a lobbed round from `from` to land on `to`: the arc tops out
// `apex` metres above the launcher (more for longer shots), so it always reads as a lob.
export function lobVelocity(from, to, spec, out) {
  const dx = to.x - from.x
  const dz = to.z - from.z
  const dy = to.y - from.y
  const d = Math.max(0.01, Math.hypot(dx, dz))
  const g = spec.gravity
  const apex = spec.minApex + d * spec.apexPerMeter + Math.max(0, dy)
  const vy = Math.sqrt(2 * g * apex)
  const fall = Math.max(0.05, apex - dy)
  const T = vy / g + Math.sqrt((2 * fall) / g)
  const vh = d / T
  return out.set((dx / d) * vh, vy, (dz / d) * vh)
}

export class Tank {
  // stats: this tank's own numbers (loadout.js); hp is a shortcut for base stats with that much armour.
  // loadout: { main, secondary } weapon ids (config SLOTS / WEAPONS); missing = DEFAULT_LOADOUT.
  constructor(scene, { colors, flag, isPlayer = false, name = 'Tank', hp = TANK.hp, stats = null, loadout = null }) {
    this.scene = scene
    this.name = name
    this.isPlayer = isPlayer
    this.stats = stats ?? baseStats({ hp })
    this.loadout = { ...DEFAULT_LOADOUT, ...loadout }
    this.model = buildTankModel(colors, flag)
    this.tiers = applyTiers(this.model, {}, this.loadout) // Mk tier per upgrade line (setLook)
    this.exhaustIdx = 0
    scene.add(this.model.root)
    this.dmg = new DamageModel(this, scene) // where it has been hit: components, parts, marks (damage.js)

    const m = TANK.mass
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(0, 2, 0)
        .setLinearDamping(TANK.linearDamping)
        .setAngularDamping(TANK.angularDamping)
        .setCanSleep(false)
        .setCcdEnabled(true)
        .setAdditionalMassProperties(m, { x: 0, y: TANK.comY, z: 0 }, TANK.inertia, { x: 0, y: 0, z: 0, w: 1 }),
    )
    const h = TANK.hull
    const tu = TANK.turret
    this.colliders = [
      world.createCollider(RAPIER.ColliderDesc.cuboid(h.hx, h.hy, h.hz).setDensity(0).setFriction(0.45).setRestitution(0.05).setCollisionGroups(TANK_GROUPS), this.body),
      world.createCollider(RAPIER.ColliderDesc.cuboid(tu.hx, tu.hy, tu.hz).setTranslation(0, tu.y, tu.z).setDensity(0).setFriction(0.4).setCollisionGroups(TANK_GROUPS), this.body),
      // The running gear below the hull box: shell-only hitboxes (no contacts, the
      // suspension rays never see them), so a low shot can hit a track or a wheel.
      ...[-1, 1].map((sx) => world.createCollider(RAPIER.ColliderDesc.cuboid(0.36, 0.34, 2.6).setTranslation(sx * TANK.wheelX, -0.72, 0).setDensity(0).setCollisionGroups(HITBOX_GROUPS), this.body)),
    ]
    // More shell-only hitboxes for parts outside the hull/turret boxes: the gun (follows
    // the turret and elevation every tick) and the jerry cans on the rear deck.
    const hb = (hx, hy, hz, x, y, z) => world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setDensity(0).setCollisionGroups(HITBOX_GROUPS), this.body)
    this.barrelBox = hb(0.17, 0.17, 1.5, 0, 0, 0)
    this.partColliders = { 6: hb(0.17, 0.2, 0.11, -1.5, 0.62, -1.95), 7: hb(0.17, 0.2, 0.11, 1.5, 0.62, -1.95) }
    this.colliders.push(this.barrelBox, ...Object.values(this.partColliders))
    for (const c of this.colliders) tankByCollider.set(c.handle, this)
    this.sync = bindMesh(this.body, this.model.root)

    // Suspension.
    const mw = m / N_WHEELS
    const omega = 2 * Math.PI * TANK.springHz
    this.k = mw * omega * omega
    this.c = 2 * TANK.dampingRatio * mw * omega
    this.wheels = []
    for (let side = 0; side < 2; side++) {
      for (let i = 0; i < TANK.wheelsPerSide; i++) {
        this.wheels.push({ side, i, x: (side ? 1 : -1) * TANK.wheelX, z: TANK.wheelZ[i], len: TANK.restLength, prevLen: TANK.restLength, comp: 0, vis: TANK.restLength, contact: false, load: 0, hitCollider: null, o: new Vector3(), p: new Vector3(), n: new Vector3(0, 1, 0) })
      }
    }

    // Driver inputs (player: from input.js; bot: from bots.js). wish = world XZ direction, mag 0..1.
    // direct: true = the player's tank controls (throttle W/S, steer A/D); false = drive toward the wish direction (bots).
    this.controls = { direct: false, throttle: 0, steer: 0, wishX: 0, wishZ: 0, mag: 0, fire: false, jump: false, dash: false, boost: false }
    this.aim = new Vector3(0, 1, -50)
    this.lobTarget = new Vector3(0, 0, -20) // where a lobbed round will land (aim, clamped to range, on the ground)
    this.events = {} // onFire, onReload, onJump, onLand, onDash, onBoost, onDamage, onDeath

    this.active = true
    this.crew = null
    this.crewRig = null
    this.crewPose = new PoseBuffer()
    tanks.push(this)
    this.reset({ x: 0, z: 0, facing: 0 })
  }

  reset(spawn) {
    const y = 1.6
    _q.setFromAxisAngle(Y_AXIS, spawn.facing)
    this.body.setTranslation({ x: spawn.x, y: (spawn.y ?? 0) + y, z: spawn.z }, true)
    this.body.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true)
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true)
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true)
    // Snap the interpolation so the tank doesn't streak across the map.
    this.sync.prev.p.set(spawn.x, (spawn.y ?? 0) + y, spawn.z)
    this.sync.curr.p.copy(this.sync.prev.p)
    this.sync.prev.q.copy(_q)
    this.sync.curr.q.copy(_q)
    this.model.root.position.copy(this.sync.curr.p)
    this.model.root.quaternion.copy(_q)

    this.hp = this.maxHp
    this.alive = true
    this.turretYaw = 0
    this.gunElev = 0
    this.reverse = false
    this.jumpCd = 0
    this.dashCd = 0
    this.boostCd = 0
    this.boostT = 0
    this.slipT = 0
    this.flipT = 0
    this.airT = 0
    this.fallSpeed = 0
    this.contacts = N_WHEELS
    this.throttle = 0
    this.steer = 0
    this.speed = 0
    this.trackSpeed = [0, 0]
    this.trackDist = [0, 0]
    this.printDist = [0, 0]
    this.recoil = 0
    this.flashT = 0
    this.hitFlash = 0
    this.duck = 0
    this.burning = 0
    this.deadT = 0
    this.lean = { x: 0, z: 0, vx: 0, vz: 0 }
    this.whip = { x: 0, z: 0, vx: 0, vz: 0 }
    this.accel = new Vector3()
    this.prevVel = new Vector3()
    this.weapon = this.loadout.main // the selected weapon id (a loadout entry)
    this.ammo = {}
    this.reloadT = {}
    for (const key of WEAPON_KEYS) {
      this.ammo[key] = this.stats.weapons[key].magazine
      this.reloadT[key] = 0
    }
    this.shotT = 0 // s until the next round of a magazine may fire (spec.interval)
    this.chargeT = 0 // s the trigger has been held on a charging weapon (spec.charge)
    this.twinSide = 1 // which barrel of a twin gun fires next
    this.lockCandidate = null // lock-on weapons: the enemy being locked while the trigger is held
    this.lockTarget = null // ...and the one its missiles fly at
    // Support item (support.js): cooldown, time its active part has left, the shield's
    // remaining soak, a hit flash on the bubble, the button press, the drone's fire timer/orbit.
    this.supportCd = 0
    this.supportT = 0
    this.shieldHp = 0
    this.shieldFlash = 0
    this.supportReq = false
    this.droneFireT = 0.5
    this.droneAngle = Math.random() * Math.PI * 2
    this.lastAttacker = null
    this.dustAcc = 0
    this.exhaustAcc = 0
    for (const w of this.wheels) {
      w.len = w.vis = TANK.restLength
      w.contact = false
    }
    this.restoreTurret()
    const mats = this.model.materials
    mats.forEach((mat, i) => {
      mat.color.copy(this.model.baseColors[i])
      mat.emissive.setRGB(0, 0, 0)
    })
    this.dmg?.reset()
    this.grimeShown = 0
    if (this.crew) this.crew.visible = true
  }

  // --- Stats ------------------------------------------------------------------------------
  get maxHp() {
    return this.stats.hp
  }

  // This tank's numbers for one weapon (damage, reload, speed...).
  weaponSpec(key) {
    return this.stats.weapons[key]
  }

  // New numbers (an upgrade, a bot's level). Armour and magazines refill on the next reset.
  setStats(stats) {
    this.stats = stats
    this.hp = Math.min(this.hp, stats.hp)
  }

  // Upgrade kits ({ armour, engine, tracks, cannon, napalm } Mk tiers, 0 = Mk I) and/or a
  // paint scheme (config PAINTS entry) and/or the country whose flag flies on the antenna
  // (ISO alpha-2, '' = the paint's pennant). Any may be left out.
  setLook({ tiers, paint, country } = {}) {
    if (paint) setPaint(this.model, paint)
    if (country !== undefined) setCountry(this.model, country)
    if (tiers) this.tiers = applyTiers(this.model, tiers, this.loadout)
  }

  // Equip { main, secondary } weapon ids: the selection follows, and the slot kits change.
  setLoadout(loadout) {
    this.loadout = { ...DEFAULT_LOADOUT, ...loadout }
    if (!Object.values(this.loadout).includes(this.weapon)) this.weapon = this.loadout.main
    this.tiers = applyTiers(this.model, this.tiers, this.loadout)
  }

  // Parked tanks (bots not needed this round) leave the simulation entirely.
  setActive(on) {
    this.active = on
    this.body.setEnabled(on)
    this.model.root.visible = on
    if (!on) this.restoreTurret()
  }

  // Free-for-All (ffa.js): another player's tank. pose = { x, y, z, qx, qy, qz, qw, turret, gun, speed },
  // updated by ffa.js each frame; the body becomes kinematic and follows it, so this client's tank still
  // collides with it (can't drive through) and its rounds hit it. null = a normal dynamic tank again.
  setRemote(pose) {
    this.remote = pose
    this.body.setBodyType(pose ? RAPIER.RigidBodyType.KinematicPositionBased : RAPIER.RigidBodyType.Dynamic, true)
  }

  // --- Crew avatar ----------------------------------------------------------------------
  setCrew(avatar) {
    if (this.crew) this.model.crewMount.remove(this.crew)
    this.crew = avatar
    if (!avatar) return
    avatar.position.set(0, 0, 0)
    avatar.rotation.set(0, 0, 0)
    this.model.crewMount.add(avatar)
    avatar.traverse((o) => {
      // The crew is tiny: no shadow (saves 7 shadow draw calls per tank).
      if (o.isMesh || o.isSkinnedMesh) o.castShadow = false
    })
    this.crewRig = new PlayerRig(avatar)
    avatar.visible = this.alive
  }

  // --- Queries ---------------------------------------------------------------------------
  get position() {
    return this.body.translation()
  }
  get renderPosition() {
    return this.model.root.position
  }
  get facing() {
    _q.copy(this.model.root.quaternion)
    _fwd.set(0, 0, 1).applyQuaternion(_q)
    return Math.atan2(_fwd.x, _fwd.z)
  }
  get velocity() {
    return this.body.linvel()
  }

  // Muzzle position + barrel direction from the current (tick) state.
  muzzle(outPos, outDir) {
    const t = this.body.translation()
    const r = this.body.rotation()
    _q.set(r.x, r.y, r.z, r.w)
    _qa.setFromAxisAngle(Y_AXIS, this.turretYaw)
    const qt = _qi.copy(_q).multiply(_qa)
    outPos.copy(TURRET_OFFSET).applyQuaternion(_q).add(_v.set(t.x, t.y, t.z))
    outPos.add(_w.copy(GUN_OFFSET).applyQuaternion(qt))
    _qa.setFromAxisAngle(X_AXIS, -this.gunElev)
    qt.multiply(_qa)
    outDir.set(0, 0, 1).applyQuaternion(qt)
    outPos.addScaledVector(outDir, this.stats.weapons[this.weapon].muzzle ?? MUZZLE_LEN)
    return outPos
  }

  // --- Physics tick ---------------------------------------------------------------------------
  step(dt) {
    if (this.remote) return this.stepRemote(dt)
    const b = this.body
    const t = b.translation()
    const r = b.rotation()
    // Safety net: a non-finite state can never recover; put the tank back down where it was.
    if (!Number.isFinite(t.x + t.y + t.z + r.x + r.y + r.z + r.w)) {
      console.warn('[tank] non-finite physics state, resetting', this.name)
      const hp = this.hp
      const alive = this.alive
      this.reset(this.lastGood ?? { x: 0, z: 0, facing: 0 })
      this.hp = hp
      this.alive = alive
      return
    }
    if (this.contacts >= 6) this.lastGood = { x: t.x, y: t.y - 1, z: t.z, facing: this.facing }
    _q.set(r.x, r.y, r.z, r.w)
    _right.set(1, 0, 0).applyQuaternion(_q)
    _up.set(0, 1, 0).applyQuaternion(_q)
    _fwd.set(0, 0, 1).applyQuaternion(_q)
    const lv = b.linvel()
    const av = b.angvel()
    _com.set(t.x, t.y, t.z).addScaledVector(_up, TANK.comY)
    this.accel.set((lv.x - this.prevVel.x) / dt, (lv.y - this.prevVel.y) / dt, (lv.z - this.prevVel.z) / dt)
    this.prevVel.set(lv.x, lv.y, lv.z)

    for (const k of ['jumpCd', 'dashCd', 'boostCd', 'boostT', 'slipT']) if (this[k] > 0) this[k] = Math.max(0, this[k] - dt)
    if (this.burning > 0) this.burning = Math.max(0, this.burning - dt)
    this.dmg.tick(dt) // fires riding on the hull (engine fire, burning fuel)

    // --- Suspension ---
    const rest = TANK.restLength
    const R = TANK.wheelRadius
    const maxRay = rest + R
    let contacts = 0
    let load = 0
    // Pass 1: cast every strut.
    for (const w of this.wheels) {
      w.o.set(t.x, t.y, t.z).addScaledVector(_right, w.x).addScaledVector(_up, TANK.rayY).addScaledVector(_fwd, w.z)
      const hit = raycast(w.o.x, w.o.y, w.o.z, -_up.x, -_up.y, -_up.z, maxRay, undefined, b)
      w.prevLen = w.len
      if (hit) {
        w.len = hit.toi - R
        w.contact = true
        w.hitCollider = hit.collider
        w.p.copy(w.o).addScaledVector(_up, -hit.toi)
        w.n.set(hit.normal.x, hit.normal.y, hit.normal.z)
      } else {
        w.len = rest
        w.contact = false
        w.hitCollider = null
      }
      w.comp = rest - w.len
    }
    // Pass 2: spring + damper + bump stop, plus a torsion anti-roll bar that
    // couples each left/right wheel pair (resists body roll without stiffening bumps).
    const half = TANK.wheelsPerSide
    for (let idx = 0; idx < this.wheels.length; idx++) {
      const w = this.wheels[idx]
      if (!w.contact) {
        w.load = 0
        continue
      }
      const pair = this.wheels[idx < half ? idx + half : idx - half]
      const compVel = clamp((w.prevLen - w.len) / dt, -8, 8)
      let f = this.k * w.comp + this.c * compVel
      // The bar only twists when both wheels of the pair are loaded; with one wheel in the air it transmits nothing.
      if (pair.contact) f += this.k * TANK.antiRoll * (w.comp - pair.comp)
      if (w.len < TANK.bumpStop) f += this.k * 6 * (TANK.bumpStop - w.len) + this.c * 2 * Math.max(0, compVel)
      f = Math.max(0, f)
      const j = f * dt
      _imp.copy(_up).multiplyScalar(j)
      b.applyImpulseAtPoint(_imp, w.o, true)
      // Newton's third law: a tank parked on another pushes it down.
      const other = tankByCollider.get(w.hitCollider.handle)
      if (other && other !== this) other.body.applyImpulseAtPoint(_imp.negate(), w.o, true)
      w.len = Math.max(0, w.len)
      w.load = j
      contacts++
      load += j
    }

    // Landing: a real touchdown after some air time.
    if (contacts >= 3 && this.airT > 0.22) {
      const strength = clamp(this.fallSpeed / 14, 0, 1)
      this.events.onLand?.(this, strength)
    }
    if (contacts === 0) {
      this.airT += dt
      this.fallSpeed = Math.max(0, -lv.y)
    } else if (contacts >= 3) this.airT = 0
    this.contacts = contacts

    // --- Driver -> throttle + steer ---
    const c = this.controls
    this.resolveDrive(c)
    const throttle = this.alive ? this.throttle : 0
    const steer = this.alive ? this.steer : 0

    const vF = lv.x * _fwd.x + lv.y * _fwd.y + lv.z * _fwd.z
    this.speed = vF
    const yawRate = av.x * _up.x + av.y * _up.y + av.z * _up.z
    const boost = this.boostT > 0
    const g = contacts / N_WHEELS
    const S = this.stats

    if (contacts > 0 && load > 1e-5) {
      // Longitudinal drive / braking, limited by grip.
      const eng = this.dmg.speedFactor // a damaged engine is down on power
      const maxF = S.maxSpeed * (boost ? S.boost.speed : 1) * eng
      const target = throttle >= 0 ? throttle * maxF : throttle * S.reverseSpeed
      let rate
      if (Math.abs(throttle) < 0.05) rate = Math.abs(vF) < 1.2 ? S.brake : S.coast // parking brake holds on ramps
      else if (target * vF < 0) rate = S.brake
      else rate = S.accel * (boost ? S.boost.accel : 1) * eng
      // Track grip and drive, per loaded wheel, limited by that wheel's load.
      // Slip is measured from the hull's travel (not its rocking), and the push is applied
      // only a short lever below the centre of mass: the hull still squats when it pulls
      // away, dives when it brakes and leans in turns, but the tracks never prop it up at an
      // angle: after a hit or a shot it rocks and settles back onto its springs.
      const grip = S.lateralGrip * (this.slipT > 0 ? 0.18 : 1)
      for (const w of this.wheels) {
        if (!w.contact || w.load <= 0) continue
        const share = w.load / load
        const m = TANK.mass * share
        const n = w.n
        _v.copy(_fwd).addScaledVector(n, -_fwd.dot(n)).normalize()
        _w.copy(_right).addScaledVector(n, -_right.dot(n)).normalize()
        const vLong = lv.x * _v.x + lv.y * _v.y + lv.z * _v.z
        const vLat = lv.x * _w.x + lv.y * _w.y + lv.z * _w.z
        // A damaged track (or a lost wheel) drives weaker, so the tank pulls toward that side.
        const jD = clamp(m * clamp(target - vLong, -rate * dt, rate * dt), -S.driveGrip * w.load, S.driveGrip * w.load) * this.dmg.driveFactor(w.side)
        const jS = clamp(-m * vLat * 0.55, -grip * w.load, grip * w.load)
        // Application points: lifted from the ground patch toward the centre of mass.
        const drop = (_com.x - w.p.x) * _up.x + (_com.y - w.p.y) * _up.y + (_com.z - w.p.z) * _up.z
        _pt.copy(w.p).addScaledVector(_up, drop * (1 - TANK.driveLever))
        _imp.copy(_v).multiplyScalar(jD)
        b.applyImpulseAtPoint(_imp, _pt, true)
        _pt.copy(w.p).addScaledVector(_up, drop * (1 - TANK.gripLever))
        _imp.copy(_w).multiplyScalar(jS)
        b.applyImpulseAtPoint(_imp, _pt, true)
      }
      // Track steering (pivot about the hull's up axis).
      // Read the spin fresh: the suspension and grip impulses above already changed it this
      // tick, and writing back the tick-start value would erase their pitch/roll torques.
      const w = b.angvel()
      const yr = w.x * _up.x + w.y * _up.y + w.z * _up.z
      const targetYaw = steer * S.turnRate * (boost ? 1.15 : 1)
      const dYaw = clamp(targetYaw - yr, -S.turnAccel * dt, S.turnAccel * dt) * Math.min(1, g * 1.6)
      b.setAngvel({ x: w.x + _up.x * dYaw, y: w.y + _up.y * dYaw, z: w.z + _up.z * dYaw }, true)
    } else if (this.alive && Math.abs(steer) > 0.01) {
      const w = b.angvel()
      const yr = w.x * _up.x + w.y * _up.y + w.z * _up.z
      const dYaw = clamp(steer * S.turnRate - yr, -S.turnAccel * dt, S.turnAccel * dt) * TANK.airYaw
      b.setAngvel({ x: w.x + _up.x * dYaw, y: w.y + _up.y * dYaw, z: w.z + _up.z * dYaw }, true)
    }

    // Track surface speeds (for the tread scroll, wheel spin and dust).
    const turnPart = yawRate * TANK.wheelX
    this.trackSpeed[0] = vF + turnPart
    this.trackSpeed[1] = vF - turnPart
    for (let s = 0; s < 2; s++) this.trackDist[s] += this.trackSpeed[s] * dt

    // --- Abilities ---
    if (this.alive) {
      if (c.jump) {
        c.jump = false
        if (this.jumpCd <= 0 && contacts >= 2) {
          _imp.copy(_up).multiplyScalar(0.6).addScaledVector(WORLD_UP, 0.4).normalize().multiplyScalar(TANK.mass * S.jumpSpeed)
          b.applyImpulse(_imp, true)
          // A little nose-up as the front springs unload first.
          _imp.copy(_right).multiplyScalar(-TANK.inertia.x * TANK.jumpPitch)
          b.applyTorqueImpulse(_imp, true)
          this.jumpCd = S.jumpCooldown
          this.events.onJump?.(this)
        }
      }
      if (c.dash) {
        c.dash = false
        if (this.dashCd <= 0) {
          let dx = c.wishX
          let dz = c.wishZ
          if (c.direct) {
            // Tank controls: dash the way the keys point, relative to the hull (A/D = sideways dodge).
            dx = _fwd.x * c.throttle + _right.x * c.steer
            dz = _fwd.z * c.throttle + _right.z * c.steer
          }
          if (c.mag < 0.2) {
            dx = _fwd.x
            dz = _fwd.z
          }
          const l = Math.hypot(dx, dz) || 1
          dx /= l
          dz /= l
          b.applyImpulse({ x: dx * TANK.mass * S.dashSpeed, y: TANK.mass * (contacts ? 2.2 : 0.5), z: dz * TANK.mass * S.dashSpeed }, true)
          // Kick a slight yaw so the slide looks like the tracks broke loose.
          const kick = (dx * _fwd.z - dz * _fwd.x > 0 ? 1 : -1) * 45
          b.applyTorqueImpulse({ x: _up.x * kick, y: _up.y * kick, z: _up.z * kick }, true)
          this.slipT = S.dashSlip
          this.dashCd = S.dashCooldown
          this.events.onDash?.(this, dx, dz)
        }
      }
      if (c.boost) {
        c.boost = false
        if (this.boostCd <= 0) {
          this.boostT = S.boost.duration
          this.boostCd = S.boost.cooldown
          this.events.onBoost?.(this)
        }
      }
    } else {
      c.jump = c.dash = c.boost = false
    }

    // --- Air attitude ---
    // Airborne, pitch/roll spin bleeds off (drag on a slab of armour + the crew's
    // weight shift), so a jump or a ramp launch lands on the tracks with a thump.
    if (this.alive && contacts === 0) {
      const w = b.angvel()
      const yr = w.x * _up.x + w.y * _up.y + w.z * _up.z
      const k = Math.exp(-TANK.airAttitude * dt)
      b.setAngvel({ x: (w.x - _up.x * yr) * k + _up.x * yr, y: (w.y - _up.y * yr) * k + _up.y * yr, z: (w.z - _up.z * yr) * k + _up.z * yr }, true)
    }

    // --- Stability ---
    // A live tank's pitch/roll spin is limited (a 30-tonne hull doesn't cartwheel from a
    // shove), and past a steep tilt a gentle torque eases it back onto its tracks.
    if (this.alive) {
      const w = b.angvel() // fresh: steering above already changed it this tick
      const yr = w.x * _up.x + w.y * _up.y + w.z * _up.z
      const ax = w.x - _up.x * yr
      const ay = w.y - _up.y * yr
      const az = w.z - _up.z * yr
      const tumble = Math.hypot(ax, ay, az)
      const tilt = Math.acos(clamp(_up.y, -1, 1))
      let k = tumble > TANK.maxTumble ? TANK.maxTumble / tumble : 1
      let cx = 0
      let cy = 0
      let cz = 0
      if (tilt > TANK.assistTilt && tilt < 2.6) {
        _v.crossVectors(_up, WORLD_UP).normalize()
        const s = (tilt - TANK.assistTilt) * TANK.assistRate * dt
        cx = _v.x * s
        cy = _v.y * s
        cz = _v.z * s
        k = Math.min(k, 0.97) // and bleed the spin that's tipping it over
      }
      if (k < 1 || cx || cy || cz) {
        b.setAngvel({ x: ax * k + _up.x * yr + cx, y: ay * k + _up.y * yr + cy, z: az * k + _up.z * yr + cz }, true)
      }
    }

    // --- Self-righting ---
    if (_up.y < 0.35 && Math.hypot(lv.x, lv.y, lv.z) < 6) this.flipT += dt
    else this.flipT = 0
    if (this.flipT > TANK.selfRight.delay) {
      _v.crossVectors(_up, WORLD_UP)
      const l = _v.length()
      if (l < 0.05) _v.copy(_fwd) // upside down exactly: roll about the hull's length
      else _v.divideScalar(l)
      const w = b.angvel()
      b.setAngvel({ x: w.x * 0.9 + _v.x * 3.2, y: w.y * 0.9 + _v.y * 3.2, z: w.z * 0.9 + _v.z * 3.2 }, true)
      if (_up.y < 0) b.applyImpulse({ x: 0, y: TANK.mass * 0.25, z: 0 }, true)
    }

    // --- Turret + gun ---
    this.aimTurret(dt, _q, t)
    this.placeBarrelBox()

    // --- Weapons ---
    for (const key of WEAPON_KEYS) {
      const spec = S.weapons[key]
      if (this.ammo[key] < spec.magazine) {
        this.reloadT[key] += dt
        if (this.reloadT[key] >= spec.reload) {
          this.ammo[key] = spec.magazine
          this.reloadT[key] = 0
          if (this.alive) this.events.onReload?.(this, key)
        }
      }
    }
    // Fire: a magazine's rounds go `interval` apart; a charging weapon (railgun) needs the
    // trigger held for `charge` s first (letting go early starts over).
    if (this.shotT > 0) this.shotT -= dt
    const wSpec = S.weapons[this.weapon]
    let trigger = this.alive && c.fire && this.ammo[this.weapon] > 0 && this.shotT <= 0
    // chargeFirst: only a full magazine's first round charges (a missile pair locks once).
    const needsCharge = wSpec.charge && (!wSpec.chargeFirst || this.ammo[this.weapon] === wSpec.magazine)
    if (needsCharge) {
      if (trigger) {
        if (this.chargeT === 0) this.events.onChargeStart?.(this, this.weapon)
        this.chargeT += dt
        if (wSpec.lockOn) this.lockCandidate = this.findLock(wSpec)
        trigger = this.chargeT >= wSpec.charge
        if (trigger && wSpec.lockOn) this.lockTarget = this.lockCandidate
      } else if (this.chargeT > 0) {
        this.chargeT = 0
        this.lockCandidate = null
        this.events.onChargeStop?.(this)
      }
    } else if (!wSpec.lockOn) this.lockCandidate = null
    if (trigger) {
      const key = this.weapon
      const spec = S.weapons[key]
      this.ammo[key]--
      this.reloadT[key] = 0
      this.shotT = spec.interval ?? 0
      this.chargeT = 0
      const pos = new Vector3()
      const dir = new Vector3()
      this.muzzle(pos, dir)
      // Twin guns fire from each barrel in turn.
      if (spec.twin) {
        this.twinSide = -this.twinSide
        _v.set(dir.z, 0, -dir.x).normalize()
        pos.addScaledVector(_v, 0.17 * this.twinSide)
      }
      // A bent barrel throws its rounds off line.
      const spread = this.dmg.spread
      if (spread > 0) {
        dir.x += (Math.random() - 0.5) * 2 * spread
        dir.y += (Math.random() - 0.5) * 2 * spread
        dir.z += (Math.random() - 0.5) * 2 * spread
        dir.normalize()
      }
      // Recoil: the breech's shove back along the barrel, at the gun trunnions. High above
      // the centre of mass, so the hull rocks back on its springs (and sideways when the
      // turret is traversed), then settles: a few degrees, never a flip.
      if (spec.recoil > 0) {
        _imp.copy(dir).multiplyScalar(-spec.recoil)
        _pt.copy(pos).addScaledVector(dir, -MUZZLE_LEN)
        b.applyImpulseAtPoint(_imp, _pt, true)
      }
      this.recoil = 1
      this.flashT = spec.flash ?? 0.05
      const vel = spec.kind === 'lob' ? lobVelocity(pos, this.lobTarget, spec, new Vector3()) : null
      if (vel && spread > 0) {
        const l = vel.length()
        vel.x += (Math.random() - 0.5) * 2 * spread * l
        vel.z += (Math.random() - 0.5) * 2 * spread * l
      }
      this.events.onFire?.(this, key, pos, dir, vel)
      if (!this.isPlayer) c.fire = false
    }

    if (t.y < TANK.killY && this.alive) this.damage(9999, null, null, null)
  }

  // A remote (Free-for-All) tank: no suspension, drive or fire rules; the body moves to the pose
  // ffa.js interpolated from the server, the turret and tracks follow it.
  stepRemote(dt) {
    const p = this.remote
    const b = this.body
    if (this.alive) {
      b.setNextKinematicTranslation({ x: p.x, y: p.y, z: p.z })
      b.setNextKinematicRotation({ x: p.qx, y: p.qy, z: p.qz, w: p.qw })
      this.turretYaw = p.turret
      this.gunElev = p.gun
    }
    this.speed = this.alive ? p.speed : 0
    this.throttle = Math.sign(this.speed) * Math.min(1, Math.abs(this.speed) / 8)
    for (let s = 0; s < 2; s++) {
      this.trackSpeed[s] = this.speed
      this.trackDist[s] += this.speed * dt
    }
    this.contacts = 0
    this.accel.set(0, 0, 0)
    for (const w of this.wheels) w.len = TANK.restLength
    if (this.burning > 0) this.burning = Math.max(0, this.burning - dt)
    this.dmg.tick(dt) // fires riding on the hull (their damage is reported like a hit)
    this.placeBarrelBox()
  }

  // The gun's hitbox along the barrel, in the hull frame (turret yaw, then elevation).
  placeBarrelBox() {
    if (!this.barrelBox.isEnabled()) return
    _qa.setFromAxisAngle(Y_AXIS, this.turretYaw)
    _qi.setFromAxisAngle(X_AXIS, -this.gunElev)
    _qa.multiply(_qi)
    _v.set(0, 0, 1.95).applyQuaternion(_qi)
    _v.add(GUN_OFFSET).applyAxisAngle(Y_AXIS, this.turretYaw).add(TURRET_OFFSET)
    this.barrelBox.setTranslationWrtParent({ x: _v.x, y: _v.y, z: _v.z })
    this.barrelBox.setRotationWrtParent({ x: _qa.x, y: _qa.y, z: _qa.z, w: _qa.w })
  }

  // Lock-on: the live enemy nearest the aim line, inside lockCone (rad) and lockRange (m).
  findLock(spec) {
    const t = this.body.translation()
    const ax = this.aim.x - t.x
    const ay = this.aim.y - t.y
    const az = this.aim.z - t.z
    const al = Math.hypot(ax, ay, az) || 1
    let best = null
    let bestAng = spec.lockCone
    for (const o of tanks) {
      if (o === this || !o.active || !o.alive) continue
      const p = o.body.translation()
      const dx = p.x - t.x
      const dy = p.y - t.y
      const dz = p.z - t.z
      const d = Math.hypot(dx, dy, dz)
      if (d > spec.lockRange || d < 3) continue
      const ang = Math.acos(Math.max(-1, Math.min(1, (dx * ax + dy * ay + dz * az) / (d * al))))
      if (ang < bestAng) {
        bestAng = ang
        best = o
      }
    }
    return best
  }

  // Throttle/steer from the wish direction: drive toward it, or back toward it
  // when it points behind (with hysteresis so it doesn't flicker at 90 deg).
  resolveDrive(c) {
    if (c.direct) {
      // Standard tank controls: throttle drives along the hull, steer pivots it on its tracks.
      this.throttle = clamp(c.throttle, -1, 1)
      this.steer = clamp(c.steer, -1, 1)
      return
    }
    if (c.mag < 0.05) {
      this.throttle = 0
      this.steer = 0
      return
    }
    const hullYaw = Math.atan2(_fwd.x, _fwd.z)
    const want = Math.atan2(c.wishX, c.wishZ)
    const diff = wrap(want - hullYaw)
    const ad = Math.abs(diff)
    if (this.reverse ? ad < (95 * Math.PI) / 180 : ad > (125 * Math.PI) / 180) this.reverse = !this.reverse
    const err = this.reverse ? wrap(diff - Math.PI) : diff
    this.steer = clamp(err * 2.4, -1, 1)
    const align = clamp(Math.cos(err) * 1.25 - 0.25, 0, 1) // pivot first on sharp turns
    this.throttle = (this.reverse ? -1 : 1) * c.mag * align
  }

  aimTurret(dt, q, t) {
    // Desired barrel direction in world: toward the aim point, raised for shell drop.
    const spec = this.stats.weapons[this.weapon]
    _v.copy(TURRET_OFFSET).applyQuaternion(q).add(_o.set(t.x, t.y, t.z))
    _v.y += GUN_OFFSET.y
    const dx = this.aim.x - _v.x
    const dy = this.aim.y - _v.y
    const dz = this.aim.z - _v.z
    const d = Math.hypot(dx, dz)
    if (spec.kind === 'lob') {
      // Lobbed round: the landing spot is the aim, clamped to range, dropped onto the ground.
      const k = clamp(d, spec.minRange, spec.maxRange) / (d || 1)
      const lx = _v.x + dx * k
      const lz = _v.z + dz * k
      const ly = k < 0.999 || k > 1.001 ? groundHeight(lx, lz, Math.max(this.aim.y, _v.y) + 6, this.aim.y) : this.aim.y
      this.lobTarget.set(lx, ly, lz)
      lobVelocity(_v, this.lobTarget, spec, _w).normalize()
    } else {
      const ang = ballisticAngle(Math.max(0.1, d - 1), dy, spec.speed, spec.gravity)
      const ca = Math.cos(ang)
      _w.set((dx / (d || 1)) * ca, Math.sin(ang), (dz / (d || 1)) * ca)
    }
    // Into the hull frame.
    _qi.copy(q).invert()
    _w.applyQuaternion(_qi)
    const wantYaw = Math.atan2(_w.x, _w.z)
    const wantElev = clamp(Math.atan2(_w.y, Math.hypot(_w.x, _w.z)), spec.elevMin ?? TANK.elevMin, spec.elevMax ?? TANK.elevMax)
    if (!this.alive) return
    const yawErr = wrap(wantYaw - this.turretYaw)
    const trav = this.stats.turretTraverse * this.dmg.traverseFactor // a hit turret ring grinds round slower
    this.turretYaw = wrap(this.turretYaw + clamp(yawErr, -trav * dt, trav * dt))
    this.gunElev += clamp(wantElev - this.gunElev, -this.stats.elevRate * dt * (spec.kind === 'lob' ? 1.6 : 1), this.stats.elevRate * dt * (spec.kind === 'lob' ? 1.6 : 1))
    this.aimError = Math.abs(yawErr) + Math.abs(wantElev - this.gunElev)
  }

  // --- Damage -----------------------------------------------------------------------------------
  // point/dir (world) may be null; impulse is applied by the caller.
  // quiet: damage over time from a fire on the hull (no flash, no flinch).
  damage(amount, attacker, point, normal, quiet = false) {
    if (!this.alive) return
    // Free-for-All: the server owns every tank's armour. ffa.js reports the local player's hits on
    // the others; everything else here is only seen (a flash, the flinch), never counted.
    if (this.netDamage) {
      if (!(amount > 0)) return
      this.netDamage(this, amount, attacker)
      if (!quiet) {
        this.hitFlash = 1
        this.duck = 1
      }
      if (attacker) this.lastAttacker = attacker
      this.events.onDamage?.(this, amount, attacker, point, normal)
      return
    }
    // A Shield Bubble (support.js) soaks damage first; what gets through hits the armour.
    if (this.shieldHp > 0 && amount > 0) {
      const soak = Math.min(this.shieldHp, amount)
      this.shieldHp -= soak
      amount -= soak
      this.shieldFlash = 1
      this.events.onShieldHit?.(this, soak, this.shieldHp <= 0)
      if (amount <= 0) return
    }
    this.hp = Math.max(0, this.hp - amount)
    if (!quiet) {
      this.hitFlash = 1
      this.duck = 1
    }
    if (attacker) this.lastAttacker = attacker
    this.events.onDamage?.(this, amount, attacker, point, normal)
    if (this.hp <= 0) this.die(attacker)
  }

  die(attacker) {
    this.alive = false
    this.deadT = 0
    this.boostT = 0
    if (this.crew) this.crew.visible = false
    const b = this.body
    const t = b.translation()
    // The ammo cooks off: the hull is thrown up and twisted.
    b.applyImpulseAtPoint({ x: (Math.random() - 0.5) * 60, y: TANK.mass * 7, z: (Math.random() - 0.5) * 60 }, { x: t.x + (Math.random() - 0.5) * 2, y: t.y, z: t.z + (Math.random() - 0.5) * 3 }, true)
    this.popTurret()
    this.barrelBox.setEnabled(false) // the gun went with the turret
    this.events.onDeath?.(this, attacker)
  }

  // The turret becomes its own rigid body and is blown off.
  popTurret() {
    const tur = this.model.turret
    if (this.turretBody) return
    tur.updateWorldMatrix(true, false)
    const p = new Vector3()
    const q = new Quaternion()
    tur.getWorldPosition(p)
    tur.getWorldQuaternion(q)
    this.model.root.remove(tur)
    this.scene.add(tur)
    tur.position.copy(p)
    tur.quaternion.copy(q)
    const lv = this.body.linvel()
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(p.x, p.y + 0.4, p.z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setLinvel(lv.x + (Math.random() - 0.5) * 6, 13 + Math.random() * 5, lv.z + (Math.random() - 0.5) * 6)
        .setAngvel({ x: (Math.random() - 0.5) * 9, y: (Math.random() - 0.5) * 12, z: (Math.random() - 0.5) * 9 })
        .setCcdEnabled(true),
    )
    world.createCollider(RAPIER.ColliderDesc.cuboid(1.0, 0.38, 1.1).setTranslation(0, 0.38, 0).setDensity(1.2).setFriction(0.6).setRestitution(0.2).setCollisionGroups(TANK_GROUPS), body)
    this.turretBody = body
    this.turretSync = bindMesh(body, tur)
  }

  restoreTurret() {
    this.barrelBox?.setEnabled(true)
    if (!this.turretBody) return
    unbindMesh(this.model.turret)
    world.removeRigidBody(this.turretBody)
    this.turretBody = null
    const tur = this.model.turret
    this.scene.remove(tur)
    this.model.root.add(tur)
    tur.position.copy(TURRET_OFFSET)
    tur.quaternion.identity()
  }

  // Extra push from a hit (world impulse at a world point).
  shove(ix, iy, iz, px, py, pz) {
    this.body.applyImpulseAtPoint({ x: ix, y: iy, z: iz }, { x: px, y: py, z: pz }, true)
  }

  // --- Per-frame visuals ---------------------------------------------------------------------------
  updateVisual(dt, elapsed, fx, camPos) {
    const M = this.model
    const root = M.root
    const d2 = root.position.distanceToSquared(camPos)
    // LOD distances shrink when perf.js says so (quality.lod).
    const L2 = quality.lod * quality.lod
    const near = d2 < 70 * 70 * L2
    // A far-off enemy's commander is a few pixels tall: skip their 7 draw calls (LOD).
    if (this.crew && this.alive && !this.isPlayer) this.crew.visible = d2 < 32 * 32 * L2
    // Far-off enemies show their road wheels as one merged mesh (1 draw call, not 10), unless
    // a wheel has been hit (bent / lost wheels need the real ones).
    const wheelLod = !this.isPlayer && d2 > 35 * 35 * L2 && !this.dmg.wheelHits[0].some((h) => h) && !this.dmg.wheelHits[1].some((h) => h)

    if (!this.turretBody) {
      M.turret.rotation.y = this.turretYaw
      M.gun.rotation.x = -this.gunElev
    }
    // Weapon swap: the barrel and the launcher trade places with a quick pop (the selected
    // weapon's mount decides which is up).
    const onLauncher = this.stats.weapons[this.weapon].mount === 'launcher'
    const ks = 1 - Math.exp(-dt * 14)
    this.swapCannon = (this.swapCannon ?? 1) + ((onLauncher ? 0 : 1) - (this.swapCannon ?? 1)) * ks
    this.swapLauncher = (this.swapLauncher ?? 0) + ((onLauncher ? 1 : 0) - (this.swapLauncher ?? 0)) * ks
    const pop = (k) => (k < 0.02 ? 0.001 : k * (1 + Math.sin(k * Math.PI) * 0.18))
    M.barrel.scale.setScalar(pop(this.swapCannon))
    M.barrel.visible = this.swapCannon > 0.02
    M.launcher.scale.setScalar(pop(this.swapLauncher))
    M.launcher.visible = this.swapLauncher > 0.02

    // Barrel: snaps back, then eases forward.
    if (this.recoil > 0) this.recoil = Math.max(0, this.recoil - dt * 1.6)
    const rk = this.recoil
    const kick = (rk > 0.85 ? (1 - rk) / 0.15 : rk / 0.85) * (rk > 0 ? 1 : 0)
    M.barrel.position.z = -0.6 * kick
    M.launcher.position.z = -0.3 * kick
    const muzzleNode = onLauncher ? M.launcherMuzzle : M.muzzle
    if (M.flash.parent !== muzzleNode) muzzleNode.add(M.flash)
    if (this.flashT > 0) {
      this.flashT -= dt
      M.flash.visible = true
      M.flash.rotation.z = Math.random() * Math.PI
      M.flash.scale.setScalar(0.8 + Math.random() * 0.6)
    } else M.flash.visible = false

    // Wheels follow the suspension; everything spins with its track.
    const wheelY = this._wheelY || (this._wheelY = [new Float32Array(TANK.wheelsPerSide), new Float32Array(TANK.wheelsPerSide)])
    const kk = 1 - Math.exp(-dt * 30)
    let sumY = 0
    for (const w of this.wheels) {
      w.vis += (w.len - w.vis) * kk
      const y = TANK.rayY - w.vis
      const g = M.wheels[w.side][w.i]
      wheelY[w.side][w.i] = y
      sumY += y
      if (wheelLod) {
        g.visible = false
        continue
      }
      if (this._wheelLod) g.visible = !this.dmg.isWheelLost(w.side, w.i) // back from the LOD
      g.position.y = y
      g.rotation.x += (this.trackSpeed[w.side] * dt) / TANK.wheelRadius
    }
    M.wheelLod.visible = wheelLod
    if (wheelLod) M.wheelLod.position.y = sumY / this.wheels.length
    this._wheelLod = wheelLod
    for (let s = 0; s < 2; s++) {
      for (const sp of M.spinners[s]) sp.rotation.x += (this.trackSpeed[s] * dt) / 0.3
      M.treadMats[s].map.offset.y = -this.trackDist[s] / 0.5
      if (near) M.belts[s].update(wheelY[s])
    }

    // Antenna whip: a damped spring driven by the hull's acceleration (in turret space).
    _q.copy(root.quaternion)
    _qi.copy(_q).invert()
    _v.copy(this.accel).applyQuaternion(_qi)
    _v.applyAxisAngle(Y_AXIS, -this.turretYaw)
    const wh = this.whip
    const ax = clamp(_v.z * 0.018, -0.6, 0.6)
    const az = clamp(-_v.x * 0.018, -0.6, 0.6)
    wh.vx += (-140 * wh.x - 5 * wh.vx + ax * 140) * dt
    wh.vz += (-140 * wh.z - 5 * wh.vz + az * 140) * dt
    wh.x += wh.vx * dt
    wh.z += wh.vz * dt
    M.mast.rotation.x = clamp(wh.x, -0.7, 0.7)
    M.mast.rotation.z = clamp(wh.z, -0.7, 0.7)
    const u = M.flagMat.userData.uniforms
    u.uTime.value = elapsed
    u.uWind.value = Math.min(1, Math.abs(this.speed) / 12 + 0.15)

    // Hit flash, burnt look.
    const mats = M.materials
    if (this.hitFlash > 0) this.hitFlash = Math.max(0, this.hitFlash - dt * 5)
    const f = this.hitFlash
    // Soot builds up on a battered hull (damage.js grime: hits, blasts, napalm).
    const grime = this.dmg.grime
    const grimeNow = this.alive && Math.abs(grime - this.grimeShown) > 0.005
    if (grimeNow) this.grimeShown += (grime - this.grimeShown) * Math.min(1, dt * 4)
    for (let i = 0; i < mats.length; i++) {
      if (!this.alive) {
        this.deadT += dt / mats.length
        mats[i].color.copy(M.baseColors[i]).lerp(GRIME, this.grimeShown * 0.45).lerp(CHARRED, Math.min(1, this.deadT * 3))
      } else if (grimeNow) mats[i].color.copy(M.baseColors[i]).lerp(GRIME, this.grimeShown * 0.45)
      mats[i].emissive.setRGB(f * 1.2, f * 0.35, f * 0.2)
    }
    // Upgrade glow: the barrel heats up after a shot, the Mk V armour shimmers when hit,
    // the engine burns brighter on boost; a wreck's glow dies down.
    const G = M.glowMats
    if (G) {
      const live = this.alive ? 1 : 0.12
      // A charging railgun's coils build up to a glare.
      const charge = this.weapon === this.loadout.main && this.chargeT > 0 ? Math.min(1, this.chargeT / (this.stats.weapons[this.weapon].charge || 1)) : 0
      if (G.main) G.main.emissiveIntensity = (0.9 + this.recoil * 2.6 + charge * charge * 6) * live
      if (G.secondary) G.secondary.emissiveIntensity = (1 + this.recoil * 1.5) * live
      if (G.armour) G.armour.emissiveIntensity = (1.1 + f * 4) * live
      if (G.tracks) G.tracks.emissiveIntensity = 1.1 * live
      if (G.engine) G.engine.emissiveIntensity = (this.boostT > 0 ? 2.6 : 1.1) * live
    }

    // Crew pose.
    this.updateCrew(dt, _v)

    // Hit-location damage: hole heat and smoke, fires on the hull, damaged-part effects.
    this.dmg.updateVisual(dt, near, fx)

    // Particles: dust behind moving tracks, exhaust, smoke when hurt, fire when burning or dead.
    if (!near) return
    const speedAbs = Math.abs(this.speed)
    if (this.contacts > 0 && speedAbs > 2.5) {
      this.dustAcc += dt * Math.min(30, speedAbs * 1.6)
      while (this.dustAcc > 1) {
        this.dustAcc -= 1
        const w = this.wheels[(Math.random() < 0.5 ? 0 : TANK.wheelsPerSide) + (this.speed > 0 ? TANK.wheelsPerSide - 1 : 0)]
        if (w.contact) fx.trackDust(w.p.x, w.p.y, w.p.z, -this.velocity.x, -this.velocity.z, Math.min(1, speedAbs / 14))
      }
    }
    // Track prints every few tens of cm.
    for (let s = 0; s < 2; s++) {
      const w = this.wheels[s * TANK.wheelsPerSide + 2]
      if (!w.contact) continue
      this.printDist[s] += Math.abs(this.trackSpeed[s]) * dt
      if (this.printDist[s] > 0.55) {
        this.printDist[s] = 0
        fx.trackPrint(w.p.x, w.p.y, w.p.z, w.n.x, w.n.y, w.n.z, this.facing)
      }
    }
    if (this.alive) {
      this.exhaustAcc += dt * (this.boostT > 0 ? 40 : 8)
      while (this.exhaustAcc > 1) {
        this.exhaustAcc -= 1
        _fwd.set(0, 0, 1).applyQuaternion(_q)
        // Two puffs per beat, taking turns round the engine tier's stacks (2 or 4).
        const stacks = M.exhaustPoints
        const hot = this.tiers.engine >= 4 // afterburners: a blue flame even at idle
        for (let k = 0; k < 2; k++) {
          const e = stacks[this.exhaustIdx++ % stacks.length]
          _o.set(e[0], e[1], e[2]).applyQuaternion(_q).add(root.position)
          fx.exhaust(_o.x, _o.y, _o.z, -_fwd.x, -_fwd.z, this.boostT > 0, Math.min(1, Math.abs(this.throttle)), hot)
        }
      }
      if (this.hp < this.maxHp * 0.3 && Math.random() < dt * (this.hp < this.maxHp * 0.15 ? 16 : 6)) {
        _o.set(0, 0.5, -1.6).applyQuaternion(_q).add(root.position)
        fx.wreckSmoke(_o.x, _o.y, _o.z, false)
      }
    } else if (Math.random() < dt * 22) {
      _o.set(0, 0.6, -0.4).applyQuaternion(_q).add(root.position)
      fx.wreckSmoke(_o.x, _o.y, _o.z, true)
    }
    if (this.burning > 0 && Math.random() < dt * 30) {
      _o.set((Math.random() - 0.5) * 3, 0.4, (Math.random() - 0.5) * 4.5).applyQuaternion(_q).add(root.position)
      fx.burn(_o.x, _o.y, _o.z, 0.2, 0.8)
    }
  }

  // The commander: braces against acceleration (spring-damped lean), ducks when
  // hit, turns their head toward the aim and leans on the hatch rim.
  updateCrew(dt, localAccel) {
    if (!this.crew || !this.crewRig || !this.crew.visible) return
    const L = this.lean
    // Accelerating forward pushes the body back (+X = lean back in character space).
    const tx = clamp(localAccel.z * 0.03, -0.5, 0.5)
    const tz = clamp(-localAccel.x * 0.03, -0.45, 0.45)
    L.vx += (-60 * (L.x - tx) - 7 * L.vx) * dt
    L.vz += (-60 * (L.z - tz) - 7 * L.vz) * dt
    L.x += L.vx * dt
    L.z += L.vz * dt
    if (this.duck > 0) this.duck = Math.max(0, this.duck - dt * 1.4)
    const duck = Math.sin(Math.min(1, this.duck) * Math.PI) // dip and come back up
    this.crew.position.y = -duck * 0.32
    // Look at the aim relative to the turret (the head leads the turret).
    _o.copy(this.aim).sub(this.model.root.position).applyQuaternion(_qi)
    const lookYaw = clamp(wrap(Math.atan2(_o.x, _o.z) - this.turretYaw), -1.1, 1.1)
    const breath = Math.sin(performance.now() * 0.0022) * 0.02
    const P = this.crewPose
    P.reset()
    P.set('Spine1', L.x + breath - duck * 0.3, 0, L.z)
    P.set('Neck1', -L.x * 0.6 - breath + duck * 0.2, lookYaw * 0.8, -L.z * 0.5)
    // Forearms resting on the rim, elbows out.
    P.set('ArmL1', -1.05 + L.x * 0.4, -0.25, 0.42)
    P.set('ArmR1', -1.05 + L.x * 0.4, 0.25, -0.42)
    P.set('ArmL2', -0.75, 0, 0)
    P.set('ArmR2', -0.75, 0, 0)
    this.crewRig.applyPose(P)
    this.emoteFx?.apply(dt) // a Boxity emote plays over the crew's own pose
  }
}
