// Hit-location damage. Every direct hit is traced onto the tank's real (visual) armour,
// so what a round does depends on exactly where and how it lands:
//  - Zone (DAMAGE.zones): glacis, sides, engine deck/rear, tracks, mantlet, turret cheeks,
//    turret roof, ammo bustle, the gun. Each has its own damage multiplier.
//  - Slope: the visual face's normal vs the round's path. A grazing hit on sloped armour
//    ricochets (the shell flies on, weapons.js), a glancing one does less.
//  - Components wear down with their own gameplay cost: engine (speed, then fire), each
//    track (drive on that side: the tank pulls), turret ring (traverse), gun (bent barrel,
//    dispersion), ammo rack (one cook-off).
//  - Breakable fittings (tankModel.js PART_INFO) are knocked off where the shell lands;
//    road wheels hit twice fly off; the antenna can be shot away.
//  - Marks stay on the armour: glowing penetration holes that smoulder, ricochet gouges,
//    soot from near misses, napalm char. One shared instanced draw for all tanks
//    (+ one additive draw for the hot glow), matrices rebuilt per frame from each tank.
// Cheap by design: the visual trace runs once per hit, per-frame work is a few matrix
// multiplies per decal and rate-limited particles near the camera only.
import {
  AdditiveBlending,
  Color,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  Quaternion,
  Raycaster,
  Vector3,
  DynamicDrawUsage,
} from 'three'
import { DAMAGE, TANK } from './config.js'
import { PART_INFO } from './tankModel.js'
import { tex } from './gameTextures.js'

const rand = Math.random
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v)
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

// Decal atlas cells (2x2): what a mark looks like.
const CELL = { hole: 0, gouge: 1, soot: 2, char: 3 }
const ONE = new Vector3(1, 1, 1)
const Z = new Vector3(0, 0, 1)

// Scratch.
const _m = new Matrix4()
const _mi = new Matrix4()
const _mh = new Matrix4()
const _mt = new Matrix4()
const _mw = new Matrix4()
const _q = new Quaternion()
const _v = new Vector3()
const _w = new Vector3()
const _p = new Vector3()
const _n = new Vector3()
const _d = new Vector3()
const _o = new Vector3()
const _x = new Vector3()
const _y = new Vector3()
const _c = new Color()
const ray = new Raycaster()
const targets = []

// --- Atlas painting -----------------------------------------------------------------------
function cellCtx(ctx, i, size) {
  ctx.save()
  ctx.translate((i % 2) * size, (i >> 1) * size)
}

// Marks: alpha-blended, lit (so they sit in the scene's light, day or night).
function paintMarks(size = 128) {
  const c = document.createElement('canvas')
  c.width = c.height = size * 2
  const ctx = c.getContext('2d')
  const h = size / 2
  let seed = 7
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)

  // Penetration hole: scorched halo, torn petals of bright bare steel, black core.
  cellCtx(ctx, CELL.hole, size)
  let g = ctx.createRadialGradient(h, h, 0, h, h, h)
  g.addColorStop(0, 'rgba(10,8,7,0.95)')
  g.addColorStop(0.35, 'rgba(25,20,17,0.85)')
  g.addColorStop(0.7, 'rgba(40,34,30,0.35)')
  g.addColorStop(1, 'rgba(40,34,30,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  ctx.beginPath()
  for (let i = 0; i <= 14; i++) {
    const a = (i / 14) * Math.PI * 2
    const rr = size * (0.2 + r() * 0.1)
    const px = h + Math.cos(a) * rr
    const py = h + Math.sin(a) * rr
    i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)
  }
  ctx.closePath()
  ctx.fillStyle = 'rgba(150,146,140,0.95)' // torn steel lip
  ctx.fill()
  ctx.beginPath()
  ctx.arc(h, h, size * 0.13, 0, Math.PI * 2)
  ctx.fillStyle = '#050403'
  ctx.fill()
  ctx.strokeStyle = 'rgba(200,196,188,0.8)'
  ctx.lineWidth = 1.5
  for (let i = 0; i < 9; i++) {
    const a = r() * Math.PI * 2
    ctx.beginPath()
    ctx.moveTo(h + Math.cos(a) * size * 0.16, h + Math.sin(a) * size * 0.16)
    ctx.lineTo(h + Math.cos(a) * size * (0.3 + r() * 0.12), h + Math.sin(a) * size * (0.3 + r() * 0.12))
    ctx.stroke()
  }
  ctx.restore()

  // Ricochet gouge: a long scrape of bright metal with dark burred edges (along +x).
  cellCtx(ctx, CELL.gouge, size)
  g = ctx.createLinearGradient(0, h - size * 0.2, 0, h + size * 0.2)
  g.addColorStop(0, 'rgba(30,26,22,0)')
  g.addColorStop(0.3, 'rgba(30,26,22,0.7)')
  g.addColorStop(0.5, 'rgba(205,202,196,0.95)')
  g.addColorStop(0.7, 'rgba(30,26,22,0.7)')
  g.addColorStop(1, 'rgba(30,26,22,0)')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.moveTo(size * 0.06, h)
  ctx.quadraticCurveTo(size * 0.5, h - size * 0.2, size * 0.94, h - size * 0.03)
  ctx.quadraticCurveTo(size * 0.5, h + size * 0.22, size * 0.06, h)
  ctx.fill()
  ctx.strokeStyle = 'rgba(240,238,232,0.6)'
  ctx.lineWidth = 1
  for (let i = 0; i < 5; i++) {
    const y = h + (r() - 0.5) * size * 0.14
    ctx.beginPath()
    ctx.moveTo(size * (0.15 + r() * 0.2), y)
    ctx.lineTo(size * (0.6 + r() * 0.3), y + (r() - 0.5) * 3)
    ctx.stroke()
  }
  ctx.restore()

  // Soot: a blast-blackened smudge with speckles.
  cellCtx(ctx, CELL.soot, size)
  g = ctx.createRadialGradient(h, h, 0, h, h, h)
  g.addColorStop(0, 'rgba(14,12,11,0.75)')
  g.addColorStop(0.6, 'rgba(20,18,16,0.4)')
  g.addColorStop(1, 'rgba(20,18,16,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  for (let i = 0; i < 60; i++) {
    const a = r() * Math.PI * 2
    const rr = Math.sqrt(r()) * h * 0.95
    ctx.fillStyle = `rgba(8,7,6,${0.3 + r() * 0.5})`
    ctx.fillRect(h + Math.cos(a) * rr, h + Math.sin(a) * rr, 1 + r() * 2.5, 1 + r() * 2.5)
  }
  ctx.restore()

  // Napalm char: blotchy, blistered paint.
  cellCtx(ctx, CELL.char, size)
  for (let i = 0; i < 18; i++) {
    const a = r() * Math.PI * 2
    const rr = r() * h * 0.55
    const s = size * (0.1 + r() * 0.22)
    g = ctx.createRadialGradient(h + Math.cos(a) * rr, h + Math.sin(a) * rr, 0, h + Math.cos(a) * rr, h + Math.sin(a) * rr, s)
    g.addColorStop(0, 'rgba(12,9,7,0.7)')
    g.addColorStop(1, 'rgba(12,9,7,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, size, size)
  }
  for (let i = 0; i < 22; i++) {
    ctx.fillStyle = `rgba(${90 + r() * 60},${50 + r() * 30},30,${0.4 + r() * 0.4})` // blisters
    ctx.beginPath()
    ctx.arc(h + (r() - 0.5) * size * 0.7, h + (r() - 0.5) * size * 0.7, 1 + r() * 2.5, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
  return c
}

// Glow: additive, white where hot (instance colour ramps it white -> orange -> red -> off).
function paintGlowMarks(size = 128) {
  const c = document.createElement('canvas')
  c.width = c.height = size * 2
  const ctx = c.getContext('2d')
  const h = size / 2
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, size * 2, size * 2)
  // Hole: the glowing rim of molten steel round the core.
  cellCtx(ctx, CELL.hole, size)
  let g = ctx.createRadialGradient(h, h, size * 0.08, h, h, size * 0.38)
  g.addColorStop(0, 'rgba(255,255,255,0)')
  g.addColorStop(0.2, 'rgba(255,255,255,1)')
  g.addColorStop(0.45, 'rgba(180,180,180,0.6)')
  g.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  ctx.restore()
  // Gouge: a hot streak along the scrape.
  cellCtx(ctx, CELL.gouge, size)
  g = ctx.createLinearGradient(0, h - size * 0.08, 0, h + size * 0.08)
  g.addColorStop(0, 'rgba(0,0,0,0)')
  g.addColorStop(0.5, 'rgba(255,255,255,1)')
  g.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.moveTo(size * 0.1, h)
  ctx.quadraticCurveTo(size * 0.55, h - size * 0.1, size * 0.92, h - size * 0.02)
  ctx.quadraticCurveTo(size * 0.55, h + size * 0.1, size * 0.1, h)
  ctx.fill()
  ctx.restore()
  // Char: embers dotted through it.
  cellCtx(ctx, CELL.char, size)
  for (let i = 0; i < 26; i++) {
    const x = h + (Math.sin(i * 12.9898) * 0.5) * size * 0.7
    const y = h + (Math.sin(i * 78.233) * 0.5) * size * 0.7
    g = ctx.createRadialGradient(x, y, 0, x, y, 3 + (i % 4))
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = g
    ctx.fillRect(x - 8, y - 8, 16, 16)
  }
  ctx.restore()
  return c
}

// Picks a 2x2 atlas cell per instance (attribute aCell = the cell's uv offset).
function atlasMaterial(mat, key) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aCell;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\n  vMapUv = vMapUv * 0.5 + aCell;')
  }
  mat.customProgramCacheKey = () => key
  return mat
}

const cellU = (i) => (i % 2) * 0.5
const cellV = (i) => 0.5 - (i >> 1) * 0.5 // canvas row 0 = top = v 0.5..1

// --- Shared decal renderer ------------------------------------------------------------------
class DecalRenderer {
  constructor(scene) {
    const cap = DAMAGE.decalsPerTank * DAMAGE.maxTanks
    this.cap = cap
    const geo = new PlaneGeometry(1, 1)
    this.cellA = new InstancedBufferAttribute(new Float32Array(cap * 2), 2).setUsage(DynamicDrawUsage)
    this.cellB = new InstancedBufferAttribute(new Float32Array(cap * 2), 2).setUsage(DynamicDrawUsage)
    const gA = geo.clone()
    gA.setAttribute('aCell', this.cellA)
    const gB = geo.clone()
    gB.setAttribute('aCell', this.cellB)
    const marks = atlasMaterial(
      new MeshLambertMaterial({ map: tex(paintMarks()), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
      'dmg-marks',
    )
    const glow = atlasMaterial(
      new MeshBasicMaterial({ map: tex(paintGlowMarks()), transparent: true, depthWrite: false, blending: AdditiveBlending, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 }),
      'dmg-glow',
    )
    this.marks = new InstancedMesh(gA, marks, cap)
    this.glow = new InstancedMesh(gB, glow, cap)
    this.glow.instanceColor = new InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(DynamicDrawUsage)
    for (const m of [this.marks, this.glow]) {
      m.instanceMatrix.setUsage(DynamicDrawUsage)
      m.frustumCulled = false
      m.count = 0
      m.renderOrder = m === this.glow ? 2 : 1
      scene.add(m)
    }
  }

  // All live decals of all tanks, placed on their tanks as they are this frame.
  flush(tanks) {
    let n = 0
    let g = 0
    for (const t of tanks) {
      const d = t.dmg
      if (!d || !d.decals.length || !t.active || !t.model.root.visible) continue
      d.frames(_mh, _mt)
      for (const dec of d.decals) {
        if (n >= this.cap) break
        _mw.multiplyMatrices(dec.at === 'turret' ? _mt : _mh, dec.m)
        this.marks.setMatrixAt(n, _mw)
        this.cellA.setXY(n, cellU(dec.cell), cellV(dec.cell))
        n++
        if (dec.heat > 0) {
          const k = dec.heat / dec.heatMax // 1 = fresh
          // White-hot -> orange -> deep red -> off (HDR, so bloom catches it on Ultra).
          _c.setRGB(0.5 + k * k * 3.2, 0.06 + k * k * 1.6, 0.02 + k * k * k * 0.9).multiplyScalar(Math.min(1, k * 3))
          this.glow.setMatrixAt(g, _mw)
          this.glow.setColorAt(g, _c)
          this.cellB.setXY(g, cellU(dec.cell), cellV(dec.cell))
          g++
        }
      }
    }
    if (n || this.marks.count) {
      this.marks.count = n
      this.marks.instanceMatrix.needsUpdate = true
      this.cellA.needsUpdate = true
    }
    if (g || this.glow.count) {
      this.glow.count = g
      this.glow.instanceMatrix.needsUpdate = true
      this.glow.instanceColor.needsUpdate = true
      this.cellB.needsUpdate = true
    }
  }
}

let decalRenderer = null
// Per frame, after every tank's updateVisual (their frames are final).
export function updateDamageDecals(tanks) {
  decalRenderer?.flush(tanks)
}

// --- Per-tank damage model ------------------------------------------------------------------
// Component ids, also the HUD module order.
export const MODULES = ['engine', 'trackL', 'trackR', 'turret', 'gun', 'ammo']
const TRACK_KEY = ['trackR', 'trackL'] // wheel side 0 sits at -X = the tank's right (+Z forward)

export class DamageModel {
  constructor(tank, scene) {
    if (!decalRenderer) decalRenderer = new DecalRenderer(scene)
    this.tank = tank
    this.M = tank.model
    // Vertex slices of each breakable part in the baked hull/turret meshes.
    this.slices = PART_INFO.map(() => [])
    for (const group of [this.M.hull, this.M.turretBaked]) {
      for (const mesh of group.children) {
        const parts = mesh.userData.parts
        if (!parts) continue
        const pos = mesh.geometry.attributes.position
        for (const r of parts) this.slices[r.id].push({ attr: pos, start: r.start, count: r.count, orig: pos.array.slice(r.start * 3, (r.start + r.count) * 3) })
      }
    }
    this.decals = []
    this.fires = []
    this.wear = {}
    this.lost = new Array(PART_INFO.length).fill(false)
    this.wheelHits = [new Uint8Array(TANK.wheelsPerSide), new Uint8Array(TANK.wheelsPerSide)]
    this.wheelLost = [new Array(TANK.wheelsPerSide).fill(false), new Array(TANK.wheelsPerSide).fill(false)]
    this.hitT = {} // module -> seconds since it was last hit (HUD pulse)
    this.reset()
  }

  reset() {
    for (const k of MODULES) {
      this.wear[k] = 0
      this.hitT[k] = 99
    }
    this.decals.length = 0
    this.decalCursor = 0
    this.fires.length = 0
    this.engineFire = 0
    this.cookedOff = false
    this.grime = 0
    this.bend = { x: 0, y: 0 }
    this.smokeAcc = 0
    this.sparkAcc = 0
    this.lastYaw = 0
    for (let id = 0; id < this.lost.length; id++) if (this.lost[id]) this.restorePart(id)
    const M = this.M
    for (let s = 0; s < 2; s++) {
      this.wheelHits[s].fill(0)
      for (let i = 0; i < TANK.wheelsPerSide; i++) {
        this.wheelLost[s][i] = false
        const w = M.wheels[s][i]
        w.visible = true
        w.rotation.z = 0
      }
      M.treadMats[s].color.setScalar(1)
    }
    M.antenna.visible = true
    M.barrel.rotation.set(0, 0, 0)
    M.launcher.rotation.set(0, 0, 0)
  }

  // --- Gameplay factors (read by tank.js) ---
  get speedFactor() {
    return 1 - DAMAGE.engineSpeed * this.wear.engine
  }
  driveFactor(side) {
    const lost = this.wheelLost[side].reduce((a, b) => a + (b ? 1 : 0), 0)
    return Math.max(0.35, 1 - DAMAGE.trackDrive * this.wear[TRACK_KEY[side]] - lost * 0.06)
  }
  get traverseFactor() {
    return 1 - DAMAGE.turretTraverse * this.wear.turret
  }
  get spread() {
    return DAMAGE.gunSpread * this.wear.gun
  }
  isWheelLost(side, i) {
    return this.wheelLost[side][i]
  }

  // Hull and turret world frames as they are drawn this frame.
  frames(hullOut, turretOut) {
    const root = this.M.root
    const tur = this.M.turret
    hullOut.compose(root.position, root.quaternion, ONE)
    _m.compose(tur.position, tur.quaternion, ONE)
    if (tur.parent === root) turretOut.multiplyMatrices(hullOut, _m)
    else turretOut.copy(_m)
  }

  // --- Hits -----------------------------------------------------------------------------
  // A round struck this tank's collider at (x, y, z) travelling along dir (unit), with
  // the collider normal n. Traces it onto the real armour, works out the zone and slope,
  // wears components, knocks parts off, leaves a mark and plays the zone's effects.
  // Returns { amount, zone, tag, ricochet, normal } (amount already dealt).
  // kind: the weapon's damageType (config WEAPONS): 'kinetic' | 'fire' | 'energy' (never
  // ricochets, ignores slope, penetrates) | 'explosive' (rockets, mines: never ricochets,
  // ignores slope, x1.2 on the deck). spec.caliber 'small' (autocannon, flak pellets):
  // smaller holes and no fittings knocked off per round (a burst would strip a tank).
  hit(spec, kind, x, y, z, dir, n, attacker, fx, audio, blue = false) {
    const t = this.tank
    const M = this.M
    const root = M.root
    // Pose the model exactly as the physics has it this tick, so the trace is precise.
    const bt = t.body.translation()
    const br = t.body.rotation()
    root.position.set(bt.x, bt.y, bt.z)
    root.quaternion.set(br.x, br.y, br.z, br.w)
    if (M.turret.parent === root) {
      M.turret.rotation.y = t.turretYaw
      M.gun.rotation.x = -t.gunElev
    }
    root.updateMatrixWorld(true)

    const hitInfo = this.trace(x, y, z, dir, n)
    const point = hitInfo ? hitInfo.point : _p.set(x, y, z)
    const normal = hitInfo ? hitInfo.normal : _n.set(n.x, n.y, n.z)
    const obj = hitInfo?.object ?? null

    // Where on the tank.
    const c = this.classify(obj, point, normal, hitInfo)
    const cosI = Math.max(0, -(dir.x * normal.x + dir.y * normal.y + dir.z * normal.z))
    let mult = DAMAGE.zones[c.zone] ?? 1
    if (kind === 'explosive' && c.zone === 'deck') mult *= 1.2
    let ricochet = false
    if (kind === 'kinetic') {
      if (DAMAGE.canRicochet.includes(c.zone) && cosI < DAMAGE.ricochetCos && t.alive) {
        ricochet = true
        mult = DAMAGE.ricochetMult
      } else mult *= DAMAGE.angleMin + (1 - DAMAGE.angleMin) * smooth(DAMAGE.ricochetCos, DAMAGE.angleFullCos, cosI)
    }
    const amount = t.alive ? spec.damage * mult : 0
    const wasAlive = t.alive
    if (amount > 0) t.damage(amount, attacker, point, normal)

    // Components.
    if (wasAlive && amount > 0) this.wearFrom(c, amount * (ricochet ? 0.3 : 1), attacker, fx, audio, point)

    // Parts knocked off: the one struck, plus anything right next to a penetrating blast.
    const small = spec.caliber === 'small'
    if ((!ricochet || kind === 'fire') && !small) {
      if (c.part >= 0) this.losePart(c.part, fx, audio, dir)
      if (kind === 'kinetic' || kind === 'energy' || kind === 'explosive') this.loseNear(point, 0.55, fx, audio, dir)
    }
    if (c.antenna && M.antenna.visible) {
      M.antenna.visible = false
      M.mast.getWorldPosition(_o)
      fx.sparks(_o.x, _o.y + 0.3, _o.z, dir.x, 0.6, dir.z, 8, 6)
      fx.chunk(_o.x, _o.y + 0.5, _o.z, dir.x * 5, 5, dir.z * 5, '#5d6672')
    }
    if (c.wheel) this.hitWheel(c.wheel.side, c.wheel.i, fx, audio, dir)

    // A mark on the armour.
    if (c.frame) {
      if (ricochet) this.addDecal(c.frame, point, normal, dir, CELL.gouge, 0.8 + rand() * 0.3, 0.9, 1.2, 0)
      else if (kind === 'fire') this.addDecal(c.frame, point, normal, dir, CELL.char, 1.6 + rand() * 0.5, 1, 2, 0)
      else if (small) this.addDecal(c.frame, point, normal, dir, CELL.hole, 0.26 + rand() * 0.08, 1, DAMAGE.holeHeat * 0.5, 0)
      else this.addDecal(c.frame, point, normal, dir, CELL.hole, 0.62 + rand() * 0.18, 1, DAMAGE.holeHeat, DAMAGE.holeSmoke)
    }
    if (kind === 'fire') this.addFire(c.frame ?? 'hull', point, 0.5, 4 + rand() * 2, 0, null, blue)
    this.grime = Math.min(1, this.grime + (kind === 'fire' ? 0.18 : ricochet ? 0.01 : 0.05))

    // The zone's effects.
    const nx = normal.x
    const ny = normal.y
    const nz = normal.z
    if (ricochet) {
      // Mirror the path in the armour face: the sparks (and the shell, weapons.js) fly on.
      const dn = dir.x * nx + dir.y * ny + dir.z * nz
      _d.set(dir.x - 2 * dn * nx, dir.y - 2 * dn * ny, dir.z - 2 * dn * nz).normalize()
      fx.ricochet(point.x, point.y, point.z, _d.x, _d.y, _d.z)
      audio.ricochet?.(point, t.isPlayer)
    } else if ((kind === 'kinetic' || kind === 'energy') && !small) fx.penetration(point.x, point.y, point.z, nx, ny, nz, c.zone)

    return { amount, zone: c.zone, tag: ricochet ? 'ricochet' : c.tag, ricochet, normal: { x: nx, y: ny, z: nz }, point: { x: point.x, y: point.y, z: point.z }, reflect: ricochet ? { x: _d.x, y: _d.y, z: _d.z } : null }
  }

  // Near miss / splash: soot on the side facing the blast; a low blast hurts the tracks.
  splash(x, y, z, f, fx) {
    if (f < 0.25 || !this.tank.active) return
    const M = this.M
    const bt = this.tank.body.translation()
    const br = this.tank.body.rotation()
    M.root.position.set(bt.x, bt.y, bt.z)
    M.root.quaternion.set(br.x, br.y, br.z, br.w)
    M.root.updateMatrixWorld(true)
    _d.set(bt.x - x, bt.y + 0.2 - y, bt.z - z)
    const len = _d.length()
    if (len < 0.01) return
    _d.divideScalar(len)
    const h = this.trace(x - _d.x * 0.5, y - _d.y * 0.5, z - _d.z * 0.5, _d, null, len + 2)
    this.grime = Math.min(1, this.grime + f * 0.05)
    if (!h) return
    const c = this.classify(h.object, h.point, h.normal, h)
    if (c.frame) this.addDecal(c.frame, h.point, h.normal, _d, CELL.soot, 1.1 + f * 1.2, 0.85, 0, 0)
    if (c.zone === 'tracks' && this.tank.alive) {
      const k = TRACK_KEY[c.side]
      this.wear[k] = Math.min(1, this.wear[k] + f * 0.08)
      this.hitT[k] = 0
      this.applyTrackLook()
    }
  }

  // Visual trace along the round's path (from a little behind the collider hit), then
  // straight in along the collider normal. Returns { object, point, normal, face } (world).
  trace(x, y, z, dir, n, far = 5) {
    targets.length = 0
    gather(this.M, this.M.root)
    ray.near = 0
    ray.far = far
    ray.set(_o.set(x - dir.x * 2.5, y - dir.y * 2.5, z - dir.z * 2.5), dir)
    let hits = ray.intersectObjects(targets, false)
    if (!hits.length && n) {
      ray.set(_o.set(x + n.x * 1.5, y + n.y * 1.5, z + n.z * 1.5), _w.set(-n.x, -n.y, -n.z))
      hits = ray.intersectObjects(targets, false)
    }
    const h = hits[0]
    if (!h) return null
    const nrm = _n.copy(h.face.normal).transformDirection(h.object.matrixWorld)
    if (nrm.dot(ray.ray.direction) > 0) nrm.negate() // double-sided parts
    return { object: h.object, point: _p.copy(h.point), normal: nrm, face: h.face }
  }

  // Zone, component, frame (hull | turret | null = no mark) and any part/wheel struck.
  classify(obj, point, normal, hitInfo) {
    const M = this.M
    const out = { zone: 'side', tag: null, comp: null, frame: 'hull', part: -1, wheel: null, side: 0, antenna: false }
    // Which assembly?
    let o = obj
    let where = null
    while (o && o !== M.root) {
      if (o === M.gun) where = where ?? 'gun'
      else if (o === M.antenna) where = 'antenna'
      else if (o === M.turret) {
        where = where ?? 'turret'
        break
      }
      for (let s = 0; s < 2 && !where; s++) {
        const wi = M.wheels[s].indexOf(o)
        if (wi >= 0) {
          where = 'wheel'
          out.wheel = { side: s, i: wi }
          out.side = s
        } else if (o === M.belts[s].mesh || M.spinners[s].includes(o)) {
          where = 'track'
          out.side = s
        }
      }
      o = o.parent
    }
    // The breakable fitting under the hit, if any.
    if (obj?.userData.parts && hitInfo?.face) {
      const v = hitInfo.face.a
      for (const r of obj.userData.parts) if (v >= r.start && v < r.start + r.count) out.part = r.id
    }

    if (where === 'gun') {
      Object.assign(out, { zone: 'gun', comp: 'gun', tag: 'gun', frame: null })
      return out
    }
    if (where === 'antenna') {
      Object.assign(out, { zone: 'turretTop', comp: null, frame: null, antenna: true })
      return out
    }
    if (where === 'wheel' || where === 'track') {
      Object.assign(out, { zone: 'tracks', comp: TRACK_KEY[out.side], tag: 'track', frame: null })
      return out
    }
    if (where === 'turret') {
      _mi.copy(M.turret.matrixWorld).invert()
      const lp = _v.copy(point).applyMatrix4(_mi)
      const ln = _w.copy(normal).transformDirection(_mi)
      out.frame = 'turret'
      // The antenna base (it stands on the bustle's left corner).
      if (Math.hypot(lp.x + 0.72, lp.z + 0.95) < 0.3 && lp.y > 0.5) out.antenna = true
      if (lp.z > 0.85 && Math.abs(lp.x) < 0.7) Object.assign(out, { zone: 'mantlet', comp: 'gun', tag: 'armor' })
      else if (lp.z < -0.8) Object.assign(out, { zone: 'ammo', comp: 'ammo', tag: 'ammo' })
      else if (ln.y > 0.7) Object.assign(out, { zone: 'turretTop', comp: 'turret', tag: 'turret' })
      else Object.assign(out, { zone: 'turret', comp: 'turret', tag: 'turret' })
      return out
    }
    // Hull.
    _mi.copy(M.root.matrixWorld).invert()
    const lp = _v.copy(point).applyMatrix4(_mi)
    const ln = _w.copy(normal).transformDirection(_mi)
    out.side = lp.x < 0 ? 0 : 1
    if (Math.abs(lp.x) > 1.25 && lp.y < -0.1) Object.assign(out, { zone: 'tracks', comp: TRACK_KEY[out.side], tag: 'track' })
    else if (lp.z < -2.05 || (ln.y > 0.6 && lp.z < -1.3) || ln.z < -0.6) Object.assign(out, { zone: 'rear', comp: 'engine', tag: 'engine' })
    else if (ln.z > 0.25 && lp.z > 1.3) Object.assign(out, { zone: 'front', comp: null, tag: 'armor' })
    else if (ln.y > 0.7) Object.assign(out, { zone: 'deck', comp: Math.abs(lp.z + 0.3) < 1.3 ? 'turret' : null, tag: null })
    else Object.assign(out, { zone: 'side', comp: null, tag: null })
    // A low hit on the hull side still rattles the nearest road wheel.
    if (out.zone === 'tracks' && lp.y < -0.3 && !out.wheel) {
      let best = 0
      for (let i = 1; i < TANK.wheelsPerSide; i++) if (Math.abs(TANK.wheelZ[i] - lp.z) < Math.abs(TANK.wheelZ[best] - lp.z)) best = i
      if (Math.abs(TANK.wheelZ[best] - lp.z) < 0.5) out.wheel = { side: out.side, i: best }
    }
    return out
  }

  wearFrom(c, amount, attacker, fx, audio, point) {
    const comp = c.comp
    if (!comp) return
    const per = DAMAGE.wearPerDamage[comp === 'trackL' || comp === 'trackR' ? 'tracks' : comp === 'turret' ? 'turretRing' : comp]
    this.wear[comp] = Math.min(1, this.wear[comp] + amount * per)
    this.hitT[comp] = 0
    // The mantlet shakes the turret too.
    if (c.zone === 'mantlet') {
      this.wear.turret = Math.min(1, this.wear.turret + amount * DAMAGE.wearPerDamage.turretRing * 0.5)
      this.hitT.turret = 0
    }
    if (comp === 'trackL' || comp === 'trackR') this.applyTrackLook()
    if (comp === 'gun') {
      // The barrel takes a set: bent a little further each hit, in a direction that sticks.
      if (!this.bend.x && !this.bend.y) {
        const a = rand() * Math.PI * 2
        this.bend.x = Math.cos(a)
        this.bend.y = Math.sin(a)
      }
      const k = this.wear.gun * 0.05
      this.M.barrel.rotation.set(this.bend.x * k, this.bend.y * k, 0)
      this.M.launcher.rotation.set(this.bend.x * k * 0.6, this.bend.y * k * 0.6, 0)
      this.M.muzzle.getWorldPosition(_o)
      fx.sparks(_o.x, _o.y, _o.z, 0, 1, 0, 10, 5)
    }
    const t = this.tank
    // Engine fire.
    if (comp === 'engine' && this.wear.engine >= DAMAGE.engineFireAt && this.engineFire <= 0) {
      this.engineFire = DAMAGE.engineFireTime
      this.addFire('hull', _v.set(0, 0.5, -1.9).applyMatrix4(this.M.root.matrixWorld), 1.1, DAMAGE.engineFireTime, DAMAGE.engineFireDps, attacker, false, true)
      fx.penetration(_v.x, _v.y, _v.z, 0, 1, 0, 'rear')
      audio.engineFire?.(_v, t.isPlayer)
    }
    // Ammo cook-off: the bustle blows out once.
    if (comp === 'ammo' && this.wear.ammo >= DAMAGE.cookOffAt && !this.cookedOff && t.alive) {
      this.cookedOff = true
      const tw = this.M.turret.matrixWorld
      _v.set(0, 0.7, -1.15).applyMatrix4(tw)
      _w.set(0, 1, 0).transformDirection(tw)
      fx.cookOff(_v.x, _v.y, _v.z, _w.x, _w.y, _w.z)
      audio.explosion?.(_v, t.isPlayer)
      this.addFire('turret', _v, 0.7, 3.5, 0, null, false)
      t.damage(DAMAGE.cookOffDamage, attacker, null, null)
      t.shove(0, TANK.mass * 1.2, 0, _v.x, _v.y, _v.z)
    }
  }

  applyTrackLook() {
    for (let s = 0; s < 2; s++) this.M.treadMats[s].color.setScalar(1 - 0.5 * this.wear[TRACK_KEY[s]])
  }

  hitWheel(side, i, fx, audio, dir) {
    if (this.wheelLost[side][i]) return
    const w = this.M.wheels[side][i]
    this.wheelHits[side][i]++
    w.getWorldPosition(_o)
    if (this.wheelHits[side][i] >= DAMAGE.wheelHitsToLose) {
      // Knocked clean off: it bounces away, sparks where the hub was.
      this.wheelLost[side][i] = true
      w.visible = false
      const k = TRACK_KEY[side]
      this.wear[k] = Math.min(1, this.wear[k] + 0.15)
      this.hitT[k] = 0
      this.applyTrackLook()
      fx.chunk(_o.x, _o.y, _o.z, dir.x * 6 + (rand() - 0.5) * 3, 5 + rand() * 3, dir.z * 6 + (rand() - 0.5) * 3, '#6f7a8c', true)
      fx.chunk(_o.x, _o.y, _o.z, dir.x * 4, 4, dir.z * 4, '#2a2622')
      fx.sparks(_o.x, _o.y, _o.z, dir.x, 0.5, dir.z, 16, 9)
      audio.partBreak?.(_o, this.tank.isPlayer, true)
    } else {
      // Bent: the wheel runs canted, so it wobbles as it spins.
      w.rotation.z = (rand() < 0.5 ? -1 : 1) * (0.1 + rand() * 0.06)
      fx.sparks(_o.x, _o.y, _o.z, dir.x, 0.6, dir.z, 10, 7)
      fx.chunk(_o.x, _o.y - 0.3, _o.z, dir.x * 4, 3, dir.z * 4, '#2a2622') // a track link
    }
  }

  losePart(id, fx, audio, dir) {
    if (id < 0 || this.lost[id]) return
    this.lost[id] = true
    for (const s of this.slices[id]) {
      const a = s.attr.array
      const x0 = s.orig[0]
      const y0 = s.orig[1]
      const z0 = s.orig[2]
      for (let v = s.start * 3, e = (s.start + s.count) * 3; v < e; v += 3) {
        a[v] = x0
        a[v + 1] = y0
        a[v + 2] = z0
      }
      s.attr.needsUpdate = true
    }
    this.tank.partColliders?.[id]?.setEnabled(false)
    const info = PART_INFO[id]
    this.partWorld(info, _o)
    const col = '#' + this.M.roleMats[info.role].color.getHexString()
    fx.partBreak(_o.x, _o.y, _o.z, info.kind, col, dir.x, dir.y, dir.z)
    audio.partBreak?.(_o, this.tank.isPlayer, false)
    if (info.kind === 'fuel') this.addFire(info.at, _o, 0.55, 3 + rand() * 2, 0, null, false)
  }

  restorePart(id) {
    this.lost[id] = false
    this.tank.partColliders?.[id]?.setEnabled(true)
    for (const s of this.slices[id]) {
      s.attr.array.set(s.orig, s.start * 3)
      s.attr.needsUpdate = true
    }
  }

  // Fittings within r of a penetrating blast go too.
  loseNear(point, r, fx, audio, dir) {
    for (let id = 0; id < PART_INFO.length; id++) {
      if (this.lost[id]) continue
      this.partWorld(PART_INFO[id], _x)
      if (_x.distanceToSquared(point) < r * r) this.losePart(id, fx, audio, dir)
    }
  }

  partWorld(info, out) {
    const frame = info.at === 'turret' ? this.M.turret.matrixWorld : this.M.root.matrixWorld
    return out.set(info.c[0], info.c[1], info.c[2]).applyMatrix4(frame)
  }

  // A mark at a world point/normal, stored in the hull or turret frame. Gouges are
  // stretched along the round's path across the face.
  addDecal(frame, point, normal, dir, cell, size, stretch, heat, smoke) {
    const f = frame === 'turret' ? this.M.turret.matrixWorld : this.M.root.matrixWorld
    _mi.copy(f).invert()
    const lp = _v.copy(point).applyMatrix4(_mi)
    const ln = _w.copy(normal).transformDirection(_mi)
    // Basis: z = surface normal, x = the round's path across the face (or random).
    const ld = _d.copy(dir).transformDirection(_mi)
    _x.copy(ld).addScaledVector(ln, -ld.dot(ln))
    if (_x.lengthSq() < 1e-4 || cell !== CELL.gouge) {
      _x.set(1, 0, 0)
      if (Math.abs(ln.x) > 0.9) _x.set(0, 1, 0)
      _x.addScaledVector(ln, -_x.dot(ln)).normalize().applyAxisAngle(ln, rand() * Math.PI * 2)
    } else _x.normalize()
    _y.crossVectors(ln, _x)
    const lx = cell === CELL.gouge ? size * 1.9 : size
    const ly = cell === CELL.gouge ? size * 0.55 * stretch : size
    let dec
    if (this.decals.length < DAMAGE.decalsPerTank) {
      dec = { m: new Matrix4(), at: 'hull', cell: 0, heat: 0, heatMax: 1, smoke: 0, smokeAcc: 0 }
      this.decals.push(dec)
    } else {
      dec = this.decals[this.decalCursor]
      this.decalCursor = (this.decalCursor + 1) % DAMAGE.decalsPerTank
    }
    dec.m.set(_x.x * lx, _y.x * ly, ln.x, lp.x + ln.x * 0.02, _x.y * lx, _y.y * ly, ln.y, lp.y + ln.y * 0.02, _x.z * lx, _y.z * ly, ln.z, lp.z + ln.z * 0.02, 0, 0, 0, 1)
    dec.at = frame
    dec.cell = cell
    dec.heat = dec.heatMax = heat > 0 ? heat : 0
    if (heat > 0) dec.heatMax = heat
    dec.smoke = smoke
    dec.smokeAcc = 0
  }

  // A fire attached to the tank (follows it): engine fire, burning fuel can, napalm.
  addFire(frame, worldPoint, size, time, dps, attacker, blue, engine = false) {
    const f = frame === 'turret' ? this.M.turret.matrixWorld : this.M.root.matrixWorld
    _mi.copy(f).invert()
    const lp = _x.copy(worldPoint).applyMatrix4(_mi)
    if (this.fires.length >= 4) this.fires.shift()
    this.fires.push({ at: frame, x: lp.x, y: lp.y, z: lp.z, size, t: time, max: time, dps, attacker, blue, engine, acc: 0 })
  }

  // --- Physics tick: fire damage ---
  tick(dt) {
    const t = this.tank
    if (this.engineFire > 0) this.engineFire = Math.max(0, this.engineFire - dt)
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i]
      f.t -= dt
      if (f.t <= 0) {
        this.fires.splice(i, 1)
        continue
      }
      if (f.dps > 0 && t.alive) t.damage(f.dps * dt, f.attacker, null, null, true)
    }
    for (const k of MODULES) this.hitT[k] += dt
  }

  // --- Per frame: hole heat, smouldering, fires, damaged-component effects ---
  updateVisual(dt, near, fx) {
    const t = this.tank
    for (const d of this.decals) if (d.heat > 0) d.heat = Math.max(0, d.heat - dt)
    if (!near) {
      for (const d of this.decals) if (d.smoke > 0) d.smoke = Math.max(0, d.smoke - dt)
      for (const f of this.fires) f.acc = 0
      return
    }
    this.frames(_mh, _mt)
    // Smouldering holes: a thin wisp each, thinning out.
    for (const d of this.decals) {
      if (d.smoke <= 0) continue
      d.smoke = Math.max(0, d.smoke - dt)
      d.smokeAcc += dt * (2 + d.smoke * 1.2)
      if (d.smokeAcc < 1) continue
      d.smokeAcc = 0
      _mw.multiplyMatrices(d.at === 'turret' ? _mt : _mh, d.m)
      _o.setFromMatrixPosition(_mw)
      fx.holeSmoke(_o.x, _o.y, _o.z, d.smoke / DAMAGE.holeSmoke)
    }
    // Attached fires.
    for (const f of this.fires) {
      const k = Math.min(1, f.t / 1.2) * (f.engine ? 1 : 0.85)
      f.acc += dt * (f.engine ? 26 : 16) * k
      _o.set(f.x, f.y, f.z).applyMatrix4(f.at === 'turret' ? _mt : _mh)
      while (f.acc > 1) {
        f.acc -= 1
        fx.attachedFire(_o.x, _o.y, _o.z, f.size * (0.6 + k * 0.4), f.blue, f.engine)
      }
    }
    if (!t.alive) return
    const W = this.wear
    // Engine: oily black smoke from the deck grille, backfires from the stacks.
    if (W.engine > 0.3) {
      this.smokeAcc += dt * (W.engine * 10)
      if (this.smokeAcc > 1) {
        this.smokeAcc = 0
        _o.set((rand() - 0.5) * 0.9, 0.55, -1.8).applyMatrix4(_mh)
        fx.wreckSmoke(_o.x, _o.y, _o.z, W.engine > 0.75)
      }
      if (W.engine > 0.5 && rand() < dt * W.engine * 0.9) {
        const e = this.M.exhaustPoints[(rand() * this.M.exhaustPoints.length) | 0]
        _o.set(e[0], e[1], e[2]).applyMatrix4(_mh)
        _d.set(0, 0, -1).transformDirection(_mh)
        fx.backfire(_o.x, _o.y, _o.z, _d.x, _d.z)
      }
    }
    // Damaged tracks throw sparks off the bent wheels as they roll.
    for (let s = 0; s < 2; s++) {
      const wear = W[TRACK_KEY[s]]
      const sp = Math.abs(t.trackSpeed[s])
      if (wear < 0.3 || sp < 1.5 || rand() > dt * wear * sp * 1.6) continue
      const i = (rand() * TANK.wheelsPerSide) | 0
      const w = t.wheels[s * TANK.wheelsPerSide + i]
      if (!w.contact) continue
      fx.sparks(w.p.x, w.p.y + 0.15, w.p.z, 0, 0.5, 0, 4, 4)
    }
    // A damaged turret ring grinds when it traverses.
    const dy = Math.abs(Math.atan2(Math.sin(t.turretYaw - this.lastYaw), Math.cos(t.turretYaw - this.lastYaw)))
    this.lastYaw = t.turretYaw
    if (W.turret > 0.3 && dy / Math.max(dt, 1e-3) > 0.6 && rand() < dt * 30 * W.turret) {
      const a = rand() * Math.PI * 2
      _o.set(Math.cos(a) * 1.05, 0.46, -0.3 + Math.sin(a) * 1.15).applyMatrix4(_mh)
      fx.sparks(_o.x, _o.y, _o.z, 0, 0.6, 0, 3, 3)
    }
    // A battered gun trails smoke from the muzzle.
    if (W.gun > 0.5 && rand() < dt * 4 * W.gun) {
      const mz = t.weaponSpec(t.weapon).mount === 'launcher' ? this.M.launcherMuzzle : this.M.muzzle
      mz.getWorldPosition(_o)
      fx.holeSmoke(_o.x, _o.y, _o.z, 0.6)
    }
  }

  // HUD: wear and recent-hit per module, plus whether the engine burns.
  status() {
    return { wear: this.wear, hitT: this.hitT, fire: this.engineFire > 0 }
  }
}

// Every visible mesh of a tank the trace may hit (the crew, flash and decals excluded).
function gather(M, o) {
  if (!o.visible || o === M.crewMount || o === M.flash) return
  if (o.isMesh && !o.isSkinnedMesh && !o.material.transparent) targets.push(o)
  for (const c of o.children) gather(M, c)
}
