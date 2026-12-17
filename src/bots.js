// Bot drivers. A bot writes the same controls a player does (wish direction,
// fire, jump, dash, boost, weapon) and an aim point, so it obeys exactly the
// same physics. Skill (0..1, grows each round) sets aim error, reaction time
// and how often it dodges.
//
// Behaviour: keep a preferred range from the target, circling it (the orbit
// direction flips now and then); close in when there is no line of sight; back
// off when too close; steer away from walls; detour (and maybe hop) when stuck.
// Aim leads the target by its velocity over the shell's flight time, plus a
// wandering error. Incoming shells may trigger a dash or a jump.
import { Vector3 } from 'three'
import { ARENA, BOTS } from './config.js'
import { segmentClear } from './physics.js'

const lerp = (a, b, t) => a + (b - a) * t
const _v = new Vector3()

export class BotBrain {
  constructor(tank, skill) {
    this.tank = tank
    this.skill = skill
    this.orbit = Math.random() < 0.5 ? 1 : -1
    this.orbitT = 2 + Math.random() * 3
    this.errT = 0
    this.err = new Vector3()
    this.stuckT = 0
    this.detourT = 0
    this.detourDir = 1
    this.dodgeCd = 0
    this.pendingDodge = -1
    this.fireDelay = 0.6 + Math.random()
    this.napalmMode = false
    this.thinkT = 0
    this.los = true
  }

  stat(spec) {
    const k = Math.min(1, this.skill)
    return lerp(spec.start, spec.end, k)
  }

  update(dt, target, projectiles) {
    const t = this.tank
    const c = t.controls
    if (!t.alive) {
      c.mag = 0
      c.fire = false
      return
    }
    const p = t.body.translation()
    if (!target || !target.alive) {
      // Nobody to fight: idle, turret drifts.
      c.mag = 0
      c.fire = false
      return
    }
    const tp = target.body.translation()
    const tv = target.body.linvel()
    const dx = tp.x - p.x
    const dz = tp.z - p.z
    const dist = Math.hypot(dx, dz) || 1
    const ux = dx / dist
    const uz = dz / dist

    // Line of sight is checked a few times a second (rays are cheap, but not free).
    this.thinkT -= dt
    if (this.thinkT <= 0) {
      this.thinkT = 0.25
      this.los = segmentClear(p.x, p.y + 1.2, p.z, tp.x, tp.y + 0.8, tp.z) >= 0.999
    }

    // --- Movement ---
    this.orbitT -= dt
    if (this.orbitT <= 0) {
      this.orbit = -this.orbit
      this.orbitT = 2.5 + Math.random() * 4
    }
    const [near, far] = BOTS.preferredRange
    let wx = 0
    let wz = 0
    if (!this.los || dist > far) {
      wx = ux
      wz = uz
    } else if (dist < near) {
      wx = -ux * 0.8 + -uz * this.orbit * 0.6
      wz = -uz * 0.8 + ux * this.orbit * 0.6
    } else {
      wx = -uz * this.orbit + ux * 0.15
      wz = ux * this.orbit + uz * 0.15
    }
    // Keep off the walls.
    const edge = ARENA.half - 12
    if (Math.abs(p.x) > edge) wx -= Math.sign(p.x) * 1.5
    if (Math.abs(p.z) > edge) wz -= Math.sign(p.z) * 1.5

    // Stuck: wanting to move but not moving.
    const speed = Math.hypot(t.body.linvel().x, t.body.linvel().z)
    if (this.detourT > 0) {
      this.detourT -= dt
      const a = this.detourDir * 1.9
      const cx = wx * Math.cos(a) - wz * Math.sin(a)
      const cz = wx * Math.sin(a) + wz * Math.cos(a)
      wx = cx
      wz = cz
    } else if (speed < 1.2) {
      this.stuckT += dt
      if (this.stuckT > 1.3) {
        this.stuckT = 0
        this.detourT = 1.4
        this.detourDir = Math.random() < 0.5 ? 1 : -1
        if (Math.random() < 0.4) c.jump = true
      }
    } else this.stuckT = 0

    const l = Math.hypot(wx, wz) || 1
    c.wishX = wx / l
    c.wishZ = wz / l
    c.mag = 1

    // --- Boost when far away ---
    if (dist > 50 && t.boostCd <= 0 && Math.random() < dt * 0.5) c.boost = true

    // --- Aim: lead + wandering error ---
    const spec = t.weaponSpec(t.weapon)
    const flight = dist / spec.speed
    this.errT -= dt
    if (this.errT <= 0) {
      this.errT = 0.5 + Math.random() * 0.6
      const e = this.stat(BOTS.aimError)
      this.err.set((Math.random() - 0.5) * 2 * e, (Math.random() - 0.3) * e, (Math.random() - 0.5) * 2 * e)
    }
    const lead = lerp(0.4, 1, this.skill)
    t.aim.set(tp.x + tv.x * flight * lead, tp.y + 0.2, tp.z + tv.z * flight * lead).add(this.err)

    // --- Weapon choice ---
    const [nMin, nMax] = BOTS.napalmRange
    if (!this.napalmMode && t.ammo.napalm > 0 && dist > nMin && dist < nMax && this.los && Math.random() < dt * 0.18) this.napalmMode = true
    if (this.napalmMode && t.ammo.napalm === 0) this.napalmMode = false
    t.weapon = this.napalmMode ? 'napalm' : 'cannon'

    // --- Fire when lined up ---
    this.fireDelay -= dt
    const aimed = (t.aimError ?? 1) < 0.06
    if (this.los && aimed && t.ammo[t.weapon] > 0 && this.fireDelay <= 0) {
      c.fire = true
      // Early rounds pause between shots so a new player has time to react.
      this.fireDelay = lerp(1.6, 0.35, this.skill) + Math.random() * lerp(1.8, 0.4, this.skill)
    }

    // --- Dodge incoming shells ---
    this.dodgeCd -= dt
    if (this.pendingDodge >= 0) {
      this.pendingDodge -= dt
      if (this.pendingDodge < 0) {
        if (Math.random() < 0.3) c.jump = true
        else {
          // Dash sideways relative to the threat.
          c.wishX = -uz * this.orbit
          c.wishZ = ux * this.orbit
          c.mag = 1
          c.dash = true
        }
      }
    } else if (this.dodgeCd <= 0) {
      for (const pr of projectiles) {
        if (!pr.live || pr.owner === t) continue
        // Closest approach of the shell's straight path to this tank.
        _v.set(p.x - pr.pos.x, p.y - pr.pos.y, p.z - pr.pos.z)
        const vl = pr.vel.length()
        const along = _v.dot(pr.vel) / vl
        if (along < 0 || along > 60) continue
        const miss = Math.sqrt(Math.max(0, _v.lengthSq() - along * along))
        if (miss < 3.5) {
          this.dodgeCd = 1.2
          if (Math.random() < this.stat(BOTS.dodgeChance) && (t.dashCd <= 0 || t.jumpCd <= 0)) this.pendingDodge = Math.min(along / vl - 0.08, this.stat(BOTS.reaction))
          break
        }
      }
    }
  }
}
