// The tank's look, built procedurally in the hull's local frame (origin = the
// physics body origin = hull centre, +Z forward, +Y up). Static parts of the
// hull and of the turret are merged per material (bake), so a tank costs about
// a dozen draw calls. Moving parts stay separate:
//   turret (yaw) > gun (elevation) > barrel (recoil slide)
//   road wheels (suspension travel + spin), sprockets/idlers (spin)
//   track belts: rebuilt each frame round the wheels, so the belt's lower run
//     follows every wheel over bumps; the tread texture scrolls with the track speed
//   antenna (spring whip) + a cloth flag waving in a vertex shader
//   hatch: open, with a mount where the crew avatar stands, head and shoulders out
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Shape,
  Color,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { bake } from './bake.js'
import { TANK } from './config.js'
import { paintFlag, paintFlash, paintTread, tex } from './gameTextures.js'

const treadCanvas = paintTread()
const flashTexture = tex(paintFlash(128))

// Side profile (z, y) extruded across X, centred.
function profile(points, width, bevel = 0.06) {
  const s = new Shape()
  points.forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y)))
  s.closePath()
  const g = new ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1 })
  // Shape x -> world z, shape y -> world y, extrusion z -> world x.
  g.rotateY(-Math.PI / 2)
  g.computeBoundingBox()
  const bb = g.boundingBox
  g.translate(-(bb.min.x + bb.max.x) / 2, 0, 0)
  return g
}

function part(parent, geo, mat, x = 0, y = 0, z = 0) {
  const m = new Mesh(geo, mat)
  m.position.set(x, y, z)
  m.castShadow = true
  m.receiveShadow = true
  parent.add(m)
  return m
}

const wheelGeo = new CylinderGeometry(TANK.wheelRadius, TANK.wheelRadius, 0.5, 14).rotateZ(Math.PI / 2)
const hubGeo = new CylinderGeometry(0.15, 0.15, 0.56, 8).rotateZ(Math.PI / 2)
// A road wheel and its hub as ONE vertex-coloured mesh (one draw call per wheel, not two).
function tint(geo, hex) {
  const c = new Color(hex)
  const n = geo.attributes.position.count
  const a = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3)
  geo.setAttribute('color', new BufferAttribute(a, 3))
  return geo
}
const wheelHubGeo = mergeGeometries([tint(wheelGeo.clone(), '#6f7a8c'), tint(hubGeo.clone(), '#5d6672')])
const wheelHubMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.4, flatShading: true })
// Wheel LOD (Phase 2 milestone 8): all ten road wheels merged at their places, one draw call
// instead of ten; tank.js shows it instead of the wheels on far-off tanks.
const wheelLodGeo = mergeGeometries([0, 1].flatMap((si) => Array.from({ length: TANK.wheelsPerSide }, (_, i) => wheelHubGeo.clone().translate((si ? 1 : -1) * TANK.wheelX, 0, TANK.wheelZ[i]))))
const sprocketGeo = new CylinderGeometry(0.3, 0.3, 0.46, 10).rotateZ(Math.PI / 2)

// --- Track belt ------------------------------------------------------------------
const BELT_W = 0.62
const SPROCKET = { z: 2.38, y: -0.34, r: 0.3 } // front drive sprocket (hull local)
const IDLER = { z: -2.38, y: -0.34, r: 0.3 }
const ARC_STEPS = 5

class TrackBelt {
  constructor(x, material) {
    this.x = x
    const wheels = TANK.wheelsPerSide
    this.count = ARC_STEPS * 2 + 2 + wheels + 2 // arcs, front/rear tangents, wheel bottoms, loop closure
    const n = this.count
    this.pos = new Float32Array(n * 2 * 3)
    this.nrm = new Float32Array(n * 2 * 3)
    this.uv = new Float32Array(n * 2 * 2)
    const idx = []
    for (let i = 0; i < n - 1; i++) {
      const a = i * 2
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
    }
    this.geo = new BufferGeometry()
    this.geo.setAttribute('position', new BufferAttribute(this.pos, 3))
    this.geo.setAttribute('normal', new BufferAttribute(this.nrm, 3))
    this.geo.setAttribute('uv', new BufferAttribute(this.uv, 2))
    this.geo.setIndex(idx)
    this.mesh = new Mesh(this.geo, material)
    this.mesh.castShadow = true
    this.mesh.receiveShadow = true
    this.mesh.frustumCulled = false
    this.zs = new Float32Array(n)
    this.ys = new Float32Array(n)
  }

  // wheelY: centre heights of the road wheels (front to back), hull local.
  update(wheelY) {
    const R = TANK.wheelRadius + 0.05
    const zs = this.zs
    const ys = this.ys
    let k = 0
    const put = (z, y) => {
      zs[k] = z
      ys[k] = y
      k++
    }
    // Over the top of the sprocket and down its front: 90 deg -> -50 deg.
    for (let i = 0; i < ARC_STEPS; i++) {
      const a = Math.PI / 2 - (i / (ARC_STEPS - 1)) * ((Math.PI * 140) / 180)
      put(SPROCKET.z + Math.cos(a) * (SPROCKET.r + 0.05), SPROCKET.y + Math.sin(a) * (SPROCKET.r + 0.05))
    }
    const zf = TANK.wheelZ[0]
    put(zf + R * 0.55, wheelY[0] - R * 0.84)
    for (let i = 0; i < TANK.wheelsPerSide; i++) put(TANK.wheelZ[i], wheelY[i] - R)
    const zr = TANK.wheelZ[TANK.wheelsPerSide - 1]
    put(zr - R * 0.55, wheelY[TANK.wheelsPerSide - 1] - R * 0.84)
    // Round the idler: -130 deg -> -270 deg (= 90, its top).
    for (let i = 0; i < ARC_STEPS; i++) {
      const a = -((Math.PI * 130) / 180) - (i / (ARC_STEPS - 1)) * ((Math.PI * 140) / 180)
      put(IDLER.z + Math.cos(a) * (IDLER.r + 0.05), IDLER.y + Math.sin(a) * (IDLER.r + 0.05))
    }
    put(zs[0], ys[0]) // top run closes the loop
    const n = k

    let s = 0
    const hw = BELT_W / 2
    for (let i = 0; i < n; i++) {
      if (i > 0) s += Math.hypot(zs[i] - zs[i - 1], ys[i] - ys[i - 1])
      const a = Math.max(0, i - 1)
      const b = Math.min(n - 1, i + 1)
      let tz = zs[b] - zs[a]
      let ty = ys[b] - ys[a]
      const l = Math.hypot(tz, ty) || 1
      tz /= l
      ty /= l
      // Outward normal of a clockwise loop (z right, y up): tangent turned +90 deg.
      const nz = -ty
      const ny = tz
      for (let side = 0; side < 2; side++) {
        const v = i * 2 + side
        this.pos[v * 3] = this.x + (side ? hw : -hw)
        this.pos[v * 3 + 1] = ys[i]
        this.pos[v * 3 + 2] = zs[i]
        this.nrm[v * 3] = 0
        this.nrm[v * 3 + 1] = ny
        this.nrm[v * 3 + 2] = nz
        this.uv[v * 2] = side
        this.uv[v * 2 + 1] = s / 0.5
      }
    }
    this.geo.attributes.position.needsUpdate = true
    this.geo.attributes.normal.needsUpdate = true
    this.geo.attributes.uv.needsUpdate = true
  }
}

// --- Flag cloth: waves in the vertex shader (no CPU work) ---------------------------
function flagMaterial(map) {
  const m = new MeshStandardMaterial({ map, side: DoubleSide, roughness: 0.85 })
  m.userData.uniforms = { uTime: { value: 0 }, uWind: { value: 0.3 } }
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, m.userData.uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWind;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float k = clamp(uv.x, 0.0, 1.0);
        float w = sin(uv.x * 7.0 - uTime * (6.0 + uWind * 10.0)) + 0.5 * sin(uv.x * 13.0 - uTime * 11.0 + uv.y * 2.0);
        transformed.z += w * k * (0.05 + uWind * 0.07);
        transformed.y -= k * k * 0.06 * (1.0 - uWind);`,
      )
  }
  return m
}

// Breakable fitting ids (userData.part) and what each one is, for damage.js. at: the frame
// its centre is in (hull = tank root, turret = turret group); c: centre; kind drives the effect.
export const PART = { binRear: 0, binFront: 2, light: 4, fuel: 6, scope: 8, rail: 9, smoke: 11 }
export const PART_INFO = [
  { kind: 'bin', at: 'hull', c: [-1.845, 0.2, -0.9], role: 'light' },
  { kind: 'bin', at: 'hull', c: [1.845, 0.2, -0.9], role: 'light' },
  { kind: 'bin', at: 'hull', c: [-1.845, 0.21, 0.55], role: 'light' },
  { kind: 'bin', at: 'hull', c: [1.845, 0.21, 0.55], role: 'light' },
  { kind: 'light', at: 'hull', c: [-1.15, 0.1, 2.55], role: 'steel' },
  { kind: 'light', at: 'hull', c: [1.15, 0.1, 2.55], role: 'steel' },
  { kind: 'fuel', at: 'hull', c: [-1.5, 0.62, -1.95], role: 'dark' },
  { kind: 'fuel', at: 'hull', c: [1.5, 0.62, -1.95], role: 'dark' },
  { kind: 'scope', at: 'turret', c: [-0.55, 0.8, 0.45], role: 'steel' },
  { kind: 'rail', at: 'turret', c: [-1.02, 0.6, -0.2], role: 'steel' },
  { kind: 'rail', at: 'turret', c: [1.02, 0.6, -0.2], role: 'steel' },
  { kind: 'smoke', at: 'turret', c: [-0.82, 0.66, 0.7], role: 'dark' },
  { kind: 'smoke', at: 'turret', c: [0.82, 0.66, 0.7], role: 'dark' },
]

// colors: { hull, dark, light }; flag: [main, band, star]
export function buildTankModel(colors, flagColors) {
  const hullMat = new MeshStandardMaterial({ color: colors.hull, roughness: 0.62, metalness: 0.08, flatShading: true })
  const darkMat = new MeshStandardMaterial({ color: colors.dark, roughness: 0.7, metalness: 0.05, flatShading: true })
  const lightMat = new MeshStandardMaterial({ color: colors.light, roughness: 0.6, metalness: 0.05, flatShading: true })
  const steelMat = new MeshStandardMaterial({ color: '#5d6672', roughness: 0.45, metalness: 0.55, flatShading: true })
  const hatchInside = new MeshBasicMaterial({ color: '#111111' })
  const treadMap = tex(treadCanvas, { repeat: true })
  const treadMats = [0, 1].map(() => {
    const t = treadMap.clone()
    t.needsUpdate = true
    return new MeshStandardMaterial({ color: '#ffffff', map: t, roughness: 0.85, metalness: 0.2, side: DoubleSide })
  })
  const materials = [hullMat, darkMat, lightMat]

  const root = new Group()
  root.name = 'tank'

  // --- Hull (static, baked) ---
  const hullParts = new Group()
  // Lower hull between the tracks: a tub with a sloped nose.
  part(hullParts, profile([[-2.5, -0.46], [2.2, -0.46], [2.75, -0.05], [-2.62, -0.05]], 2.3, 0.04), darkMat)
  // Upper hull + fenders over the tracks: sloped glacis, flat deck, raked tail.
  part(hullParts, profile([[-2.7, -0.06], [2.95, -0.06], [1.55, 0.44], [-2.15, 0.44], [-2.7, 0.16]], 3.55, 0.07), hullMat)
  // Fender lips along each side.
  // Breakable fittings (damage.js knocks them off where a shell lands): tagged with
  // userData.part, baked into the same meshes (no extra draw calls), collapsed when lost.
  const breakable = (parent, geo, mat, id, x, y, z) => {
    const m = part(parent, geo, mat, x, y, z)
    m.userData.part = id
    return m
  }
  for (const [i, sx] of [
    [0, -1],
    [1, 1],
  ]) {
    part(hullParts, new BoxGeometry(0.12, 0.08, 5.4), darkMat, sx * 1.76, -0.08, 0.1)
    // Stowage bins hung on the fender sides.
    breakable(hullParts, new BoxGeometry(0.14, 0.3, 0.9), lightMat, PART.binRear + i, sx * 1.845, 0.2, -0.9)
    breakable(hullParts, new BoxGeometry(0.14, 0.26, 0.6), lightMat, PART.binFront + i, sx * 1.845, 0.21, 0.55)
    // Headlight.
    breakable(hullParts, new CylinderGeometry(0.1, 0.12, 0.14, 8).rotateX(Math.PI / 2), steelMat, PART.light + i, sx * 1.15, 0.1, 2.55)
    // Jerry can on each rear deck corner (fuel: it flares up when shot).
    breakable(hullParts, new BoxGeometry(0.3, 0.36, 0.18), darkMat, PART.fuel + i, sx * 1.5, 0.62, -1.95)
    // Exhaust stacks.
    part(hullParts, new CylinderGeometry(0.09, 0.09, 0.4, 8).rotateX(Math.PI / 2), steelMat, sx * 0.7, 0.18, -2.78)
  }
  // Engine deck grille slats.
  for (let i = 0; i < 4; i++) part(hullParts, new BoxGeometry(1.1, 0.05, 0.1), darkMat, 0, 0.47, -1.55 - i * 0.18)
  // Driver's hatch on the glacis.
  part(hullParts, new BoxGeometry(0.62, 0.08, 0.5).rotateX(-0.34), lightMat, -0.55, 0.36, 1.75)
  const hull = bake(hullParts, true)
  hull.userData.zone = 'hull'
  hull.traverse((o) => {
    if (o.isMesh) o.receiveShadow = true
  })
  root.add(hull)

  // --- Running gear ---
  const wheels = [] // [side][i] meshes
  let wheelLod = null
  const spinners = [] // sprockets/idlers [side] -> meshes
  for (const [si, sx] of [
    [0, -1],
    [1, 1],
  ]) {
    const row = []
    for (let i = 0; i < TANK.wheelsPerSide; i++) {
      const w = new Group()
      // Road wheels, hubs and sprockets cast no shadow: they sit under the fenders inside the
      // track belt (which does), and skipping them saves ~24 shadow draw calls per tank.
      part(w, wheelHubGeo, wheelHubMat).castShadow = false
      w.position.set(sx * TANK.wheelX, -0.54, TANK.wheelZ[i])
      root.add(w)
      row.push(w)
    }
    wheels.push(row)
    if (si === 1) {
      wheelLod = part(root, wheelLodGeo, wheelHubMat, 0, -0.54, 0)
      wheelLod.castShadow = false
      wheelLod.visible = false
      wheelLod.raycast = () => {} // damage.js finds hits on the real wheels, never on this
    }
    const sp = []
    for (const g of [SPROCKET, IDLER]) {
      const m = part(root, sprocketGeo, steelMat, sx * TANK.wheelX, g.y, g.z)
      m.castShadow = false
      sp.push(m)
    }
    spinners.push(sp)
  }
  const belts = [new TrackBelt(-TANK.wheelX, treadMats[0]), new TrackBelt(TANK.wheelX, treadMats[1])]
  for (const b of belts) root.add(b.mesh)

  // --- Turret ---
  const turret = new Group()
  turret.position.set(0, 0.44, -0.3)
  root.add(turret)
  const turretParts = new Group()
  const tGeo = new CylinderGeometry(1.0, 1.15, 0.74, 8)
  tGeo.rotateY(Math.PI / 8)
  tGeo.scale(1, 1, 1.12)
  part(turretParts, tGeo, hullMat, 0, 0.37, 0)
  part(turretParts, new BoxGeometry(1.5, 0.5, 0.7), darkMat, 0, 0.32, -1.15) // bustle
  part(turretParts, new BoxGeometry(1.0, 0.56, 0.42), darkMat, 0, 0.38, 1.12) // mantlet
  // Cupola ring (open top) where the commander stands.
  const cupolaGeo = new CylinderGeometry(0.46, 0.5, 0.26, 8, 1, true)
  cupolaGeo.rotateY(Math.PI / 8)
  const cup = part(turretParts, cupolaGeo, lightMat, 0.12, 0.86, -0.25)
  cup.material = lightMat
  part(turretParts, new CylinderGeometry(0.44, 0.44, 0.02, 8).rotateY(Math.PI / 8), hatchInside, 0.12, 0.8, -0.25)
  // Periscope block, grab rails and smoke dischargers (all breakable).
  breakable(turretParts, new BoxGeometry(0.2, 0.12, 0.16), steelMat, PART.scope, -0.55, 0.8, 0.45)
  breakable(turretParts, new BoxGeometry(0.06, 0.06, 0.9), steelMat, PART.rail, -1.02, 0.6, -0.2)
  breakable(turretParts, new BoxGeometry(0.06, 0.06, 0.9), steelMat, PART.rail + 1, 1.02, 0.6, -0.2)
  for (const [i, sx] of [
    [0, -1],
    [1, 1],
  ]) {
    const tubes = new Group()
    for (let k = -1; k <= 1; k++) {
      const t = new Mesh(new CylinderGeometry(0.06, 0.06, 0.28, 6).rotateX(Math.PI / 2 - 0.55), darkMat)
      t.position.set(k * 0.13, 0, 0)
      t.userData.part = PART.smoke + i
      tubes.add(t)
    }
    tubes.position.set(sx * 0.82, 0.66, 0.7)
    tubes.rotation.y = sx * 0.35
    turretParts.add(tubes)
  }
  const turretBaked = bake(turretParts, true)
  turretBaked.userData.zone = 'turret'
  turret.add(turretBaked)

  // Hatch lid, hinged at the back of the cupola, swung open.
  const hatchHinge = new Group()
  hatchHinge.position.set(0.12, 0.99, -0.7)
  turret.add(hatchHinge)
  const lid = new CylinderGeometry(0.47, 0.47, 0.07, 8).rotateY(Math.PI / 8)
  part(hatchHinge, lid, lightMat, 0, 0, 0.45)
  hatchHinge.rotation.x = -2.55

  // Where the crew avatar stands (feet), inside the cupola.
  const crewMount = new Object3D()
  crewMount.position.set(0.12, -0.14, -0.25)
  turret.add(crewMount)

  // Gun: elevation pivot at the mantlet, recoiling barrel inside.
  const gun = new Group()
  gun.position.set(0, 0.4, 1.15)
  turret.add(gun)
  const barrel = new Group()
  gun.add(barrel)
  // The Mk I barrel; higher cannon tiers hide it and show their own (tankKits.js).
  const barrelBase = new Group()
  barrel.add(barrelBase)
  part(barrelBase, new CylinderGeometry(0.12, 0.15, 2.9, 10).rotateX(Math.PI / 2), hullMat, 0, 0, 1.45)
  part(barrelBase, new CylinderGeometry(0.17, 0.17, 0.55, 10).rotateX(Math.PI / 2), darkMat, 0, 0, 0.45) // recoil sleeve
  part(barrelBase, new CylinderGeometry(0.2, 0.2, 0.42, 8).rotateX(Math.PI / 2), steelMat, 0, 0, 2.98) // muzzle brake
  const muzzle = new Object3D()
  muzzle.position.set(0, 0, 3.25)
  barrel.add(muzzle)

  // Napalm launcher: swapped in for the cannon when Napalm is selected (tank.js
  // scales one down and the other up). A stubby silver tube with a red band, a
  // flared orange mouth and a fuel canister strapped to its side.
  const launcher = new Group()
  launcher.visible = false
  gun.add(launcher)
  const launcherBase = new Group() // the Mk I launcher, swapped like the barrel
  launcher.add(launcherBase)
  const silver = new MeshStandardMaterial({ color: '#d9dde6', roughness: 0.35, metalness: 0.45, flatShading: true })
  const flame = new MeshStandardMaterial({ color: '#ff9b1a', emissive: '#ff6a00', emissiveIntensity: 0.35, roughness: 0.5, flatShading: true, side: DoubleSide })
  const rim = new MeshStandardMaterial({ color: '#ffd23f', emissive: '#ffb000', emissiveIntensity: 0.3, roughness: 0.4, flatShading: true })
  const red = new MeshStandardMaterial({ color: '#d8322b', roughness: 0.55, flatShading: true })
  const fuel = new MeshStandardMaterial({ color: '#a8573a', roughness: 0.6, flatShading: true })
  part(launcherBase, new CylinderGeometry(0.3, 0.34, 0.5, 12).rotateX(Math.PI / 2), silver, 0, 0, 0.15) // breech
  part(launcherBase, new CylinderGeometry(0.24, 0.28, 0.9, 12).rotateX(Math.PI / 2), silver, 0, 0, 0.75) // tube
  part(launcherBase, new CylinderGeometry(0.29, 0.29, 0.16, 12).rotateX(Math.PI / 2), red, 0, 0, 0.62) // band
  part(launcherBase, new CylinderGeometry(0.46, 0.25, 0.34, 14, 1, true).rotateX(Math.PI / 2), flame, 0, 0, 1.3) // flared mouth
  part(launcherBase, new CylinderGeometry(0.48, 0.48, 0.06, 14).rotateX(Math.PI / 2), rim, 0, 0, 1.47) // mouth rim
  part(launcherBase, new CylinderGeometry(0.16, 0.16, 0.9, 10).rotateZ(Math.PI / 2), fuel, 0, -0.34, 0.3) // fuel canister, crosswise
  const launcherMuzzle = new Object3D()
  launcherMuzzle.position.set(0, 0, 1.35)
  launcher.add(launcherMuzzle)

  // Muzzle flash: three crossed additive planes, hidden until a shot.
  const flashMat = new MeshBasicMaterial({ map: flashTexture, color: new Color(4, 2.6, 1.2), transparent: true, depthWrite: false, blending: 2, side: DoubleSide, toneMapped: false })
  const flash = new Group()
  const fp = new PlaneGeometry(1.6, 1.6)
  const f1 = new Mesh(fp, flashMat)
  const f2 = new Mesh(fp, flashMat)
  f2.rotation.y = Math.PI / 2
  f2.scale.set(1.9, 1, 1)
  f2.position.z = 0.55
  const f3 = new Mesh(fp, flashMat)
  f3.rotation.x = Math.PI / 2
  f3.scale.set(1, 1.9, 1)
  f3.position.z = 0.55
  flash.add(f1, f2, f3)
  flash.visible = false
  muzzle.add(flash)

  // Antenna with a flag, on a spring base (tank.js drives the whip).
  const antenna = new Group()
  antenna.position.set(-0.72, 0.74, -0.95)
  turret.add(antenna)
  part(antenna, new CylinderGeometry(0.06, 0.08, 0.12, 6), steelMat, 0, 0.06, 0)
  const mast = new Group()
  antenna.add(mast)
  part(mast, new CylinderGeometry(0.014, 0.022, 2.1, 5), steelMat, 0, 1.05, 0)
  const flagMat = flagMaterial(tex(paintFlag(...flagColors)))
  const flagGeo = new PlaneGeometry(0.62, 0.38, 10, 2)
  flagGeo.translate(0.31, 0, 0)
  const flag = new Mesh(flagGeo, flagMat)
  flag.position.set(0, 1.86, 0)
  flag.castShadow = true
  mast.add(flag)

  return {
    root,
    hull,
    turretBaked,
    turret,
    gun,
    barrel,
    barrelBase,
    muzzle,
    launcher,
    launcherBase,
    flameMat: flame, // the launcher's flared mouth (tankKits.js recolours it per napalm tier)
    launcherMuzzle,
    flash,
    flashMat,
    wheels,
    wheelLod,
    spinners,
    belts,
    treadMats,
    crewMount,
    antenna,
    mast,
    flag,
    flagMat,
    hatchHinge,
    materials,
    // Shared looks for the upgrade kits (tankKits.js): body colours + gun steel.
    roleMats: { hull: hullMat, dark: darkMat, light: lightMat, steel: steelMat },
    // Body-colour materials, for the hit flash and the burnt wreck look.
    baseColors: materials.map((m) => m.color.clone()),
  }
}
