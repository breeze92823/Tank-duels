// The Hub: a paved plaza ringed by a sandbag wall, with stall booths facing its centre
// (Garage, Armory, Rocket Bay, Paint Shop; Drone Hangar and Test Range shuttered for
// now) and the Launch Pad under an arch at the north end. Players drive their own tank
// round it; driving onto a booth's turntable pad or the Launch Pad puts up its prompt.
//
// Built once at boot, HUB.origin away from the arena, in the same physics world.
// Cost: every solid prop is vertex-coloured and merged into ONE mesh (one material),
// every glowing strip into one neon mesh, every sign into one atlas-textured mesh;
// with the paved plaza, the grass beyond, the trees and the Launch Pad's spinning ring
// that is 7 draw calls for the whole hub. Colliders are plain cuboids/cylinders.
import { BoxGeometry, BufferAttribute, CanvasTexture, CircleGeometry, Color, ConeGeometry, CylinderGeometry, Euler, Group, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, RingGeometry, SRGBColorSpace, TorusGeometry } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { HUB } from './config.js'
import { RAPIER, addFixed } from './physics.js'
import { fontReady, neon, yawQuat } from './propkit.js'
import { paintArenaTile, tex } from './gameTextures.js'
import { mulberry32 } from './textures.js'

// --- Merging helpers ----------------------------------------------------------------------
const _m = new Matrix4()
const _r = new Matrix4()
const _e = new Euler()

// A transform: place (x, y, z) turned by yaw ry (and a tilt rx), inside `parent`.
export function at(parent, x = 0, y = 0, z = 0, ry = 0, rx = 0) {
  _e.set(rx, ry, 0, 'YXZ')
  const m = new Matrix4().makeRotationFromEuler(_e).setPosition(x, y, z)
  return parent ? m.premultiply(parent) : m
}

function paint(geo, hex) {
  const c = new Color(hex)
  const n = geo.attributes.position.count
  const a = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    a[i * 3] = c.r
    a[i * 3 + 1] = c.g
    a[i * 3 + 2] = c.b
  }
  geo.setAttribute('color', new BufferAttribute(a, 3))
  return geo
}

// Collects vertex-coloured parts; build() merges them into one mesh.
export class Batch {
  constructor() {
    this.geos = []
  }
  add(geo, color, matrix) {
    this.geos.push(paint(geo, color).applyMatrix4(matrix))
  }
  build(material, shadows = true) {
    const geo = mergeGeometries(this.geos)
    for (const g of this.geos) g.dispose()
    const mesh = new Mesh(geo, material)
    mesh.castShadow = shadows
    mesh.receiveShadow = true
    return mesh
  }
}

// --- Sign atlas: one canvas, a row per sign ----------------------------------------------------
const SIGN_ROWS = 8
function signAtlas(entries) {
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = 128 * SIGN_ROWS
  const draw = () => {
    const ctx = c.getContext('2d')
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    entries.forEach(({ text, color }, row) => {
      const y = row * 128 + 66
      ctx.font = '700 88px Fredoka, system-ui, sans-serif'
      const w = ctx.measureText(text).width
      if (w > 980) ctx.font = `700 ${Math.floor((88 * 980) / w)}px Fredoka, system-ui, sans-serif`
      ctx.lineJoin = 'round'
      ctx.lineWidth = 14
      ctx.strokeStyle = '#15171c'
      ctx.strokeText(text, 512, y)
      ctx.fillStyle = color
      ctx.fillText(text, 512, y)
    })
  }
  draw()
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  t.anisotropy = 4
  fontReady.then(() => {
    draw()
    t.needsUpdate = true
  })
  return t
}
// A sign plane (8:1) showing atlas row `row`.
function signPlane(width, row) {
  const g = new PlaneGeometry(width, width / 8)
  const uv = g.attributes.uv
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - (row + 1) / SIGN_ROWS + uv.getY(i) / SIGN_ROWS)
  return g
}

// --- Builder ----------------------------------------------------------------------------------
export function buildHub(scene) {
  const O = HUB.origin
  const R = HUB.radius
  const group = new Group()
  group.position.set(O.x, 0, O.z)
  const ID = new Matrix4()
  const solid = new Batch() // props, walls, booths: one vertex-coloured mesh
  const lit = new Batch() // glowing strips: one neon mesh
  const trees = new Batch() // outside the wall (no shadows)
  const signs = [] // plane geometries in hub space
  const signRows = []

  // Hub-local -> a fixed world collider.
  const box = (hx, hy, hz, x, y, z, yaw = 0) => addFixed(RAPIER.ColliderDesc.cuboid(hx, hy, hz), { x: O.x + x, y, z: O.z + z }, yawQuat(yaw))
  const B = (w, h, d) => new BoxGeometry(w, h, d)
  const C = (r0, r1, h, seg = 16) => new CylinderGeometry(r0, r1, h, seg)

  // --- Ground: paved plaza (tiled) + grass to the horizon ---
  const tile = tex(paintArenaTile(256), { repeat: true })
  const plazaGeo = new CircleGeometry(R + 2, 72).rotateX(-Math.PI / 2)
  const uv = plazaGeo.attributes.uv
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * ((R + 2) / 2), uv.getY(i) * ((R + 2) / 2))
  const plaza = new Mesh(plazaGeo, new MeshStandardMaterial({ color: HUB.groundColor, map: tile, roughness: 0.92 }))
  plaza.receiveShadow = true
  const outer = new Mesh(new CircleGeometry(420, 48).rotateX(-Math.PI / 2).translate(0, -0.04, 0), new MeshStandardMaterial({ color: HUB.outerColor, roughness: 1 }))
  outer.receiveShadow = true
  addFixed(RAPIER.ColliderDesc.cuboid(R + 6, 1, R + 6), { x: O.x, y: -1, z: O.z }, null, { friction: 0.9 })

  // Painted ring and a chevron path to the Launch Pad.
  solid.add(new RingGeometry(9, 9.6, 64).rotateX(-Math.PI / 2), '#e9dfc4', at(ID, 0, 0.02, 0))
  for (let i = 0; i < 6; i++) {
    for (const s of [-1, 1]) solid.add(B(2.4, 0.03, 0.55), '#ffd23f', at(ID, s * 0.85, 0.015, -12 - i * 2.4, s * 0.6))
  }

  // --- Ring wall: sandbag segments; colliders reach HUB.wallBlock so jumps can't clear it ---
  const SEG = 40
  const segLen = ((2 * Math.PI * (R + 0.8)) / SEG) * 1.04
  for (let i = 0; i < SEG; i++) {
    const a = (i / SEG) * Math.PI * 2
    const x = Math.sin(a) * (R + 0.8)
    const z = Math.cos(a) * (R + 0.8)
    const m = at(ID, x, 0, z, a)
    solid.add(B(segLen, HUB.wallHeight * 0.55, 1.6), i % 2 ? '#b9a479' : '#a8936a', at(m, 0, HUB.wallHeight * 0.275, 0))
    solid.add(B(segLen * 0.96, HUB.wallHeight * 0.45, 1.3), i % 2 ? '#a8936a' : '#c2ad82', at(m, 0, HUB.wallHeight * 0.775, 0))
    box(segLen / 2, HUB.wallBlock / 2, 0.8, x, HUB.wallBlock / 2, z, a)
  }

  // --- Lamp posts round the plaza ---
  for (let i = 0; i < 10; i++) {
    const a = ((i + 0.5) / 10) * Math.PI * 2
    const x = Math.sin(a) * (R - 3)
    const z = Math.cos(a) * (R - 3)
    solid.add(C(0.14, 0.18, 5.2, 8), '#3b3f48', at(ID, x, 2.6, z))
    solid.add(B(0.9, 0.18, 0.5), '#3b3f48', at(ID, x, 5.2, z, a))
    lit.add(B(0.7, 0.1, 0.36), '#ffd59a', at(ID, x, 5.08, z, a))
  }

  // --- Stall booths (local +Z faces the plaza centre) ---
  const zones = []
  HUB.stalls.forEach((s, row) => {
    const yaw = Math.atan2(-s.x, -s.z)
    const M = at(ID, s.x, 0, s.z, yaw)
    const P = (x, y, z, ry = 0, rx = 0) => at(M, x, y, z, ry, rx)
    solid.add(B(10.6, 0.3, 7.2), '#a89f8a', P(0, 0.15, -1.9))
    solid.add(B(10, 4.8, 0.5), '#ece4d1', P(0, 2.4, -5.2))
    for (const sx of [-1, 1]) {
      solid.add(B(0.5, 4.4, 6), '#e0d6bf', P(sx * 5.05, 2.2, -2.4))
      solid.add(B(0.45, 5.1, 0.45), '#6b5a48', P(sx * 5.05, 2.55, 0.95))
    }
    solid.add(B(8.6, 1.15, 1.1), s.color, P(0, 0.88, 0.5))
    solid.add(B(9, 0.12, 1.4), '#6a5240', P(0, 1.52, 0.5))
    solid.add(B(11.2, 0.35, 7.4), '#594a3c', P(0, 5.2, -1.9))
    // Striped awning, tilted down toward the plaza.
    for (let k = 0; k < 7; k++) solid.add(B(11.2 / 7 - 0.02, 0.12, 2.7), k % 2 ? '#f6f1e4' : s.color, P(-5.6 + (k + 0.5) * (11.2 / 7), 4.78, 2.05, 0, 0.38))
    // Sign board + its text.
    solid.add(B(7.6, 1.3, 0.25), '#2b2f3a', P(0, 6.2, 1.15))
    signs.push(signPlane(7, row).applyMatrix4(P(0, 6.2, 1.29)))
    signRows.push({ text: s.name, color: s.color })
    lit.add(B(7.7, 0.08, 0.08), s.color, P(0, 5.5, 1.3))
    // Turntable pad in front: where the tank parks to use the stall.
    solid.add(C(3.2, 3.2, 0.1, 40), '#3a3f4b', P(0, 0.05, HUB.stallPad))
    lit.add(new TorusGeometry(3.3, 0.06, 6, 48).rotateX(Math.PI / 2), s.color, P(0, 0.12, HUB.stallPad))
    // What's on the shelves.
    decorate(solid, s, P)
    const [bx, bz] = xz(M, 0, -2.15) // the booth is one solid block (back wall to counter)
    box(5.4, 2.6, 3.3, bx, 2.6, bz, yaw)
    const pad = xz(M, 0, HUB.stallPad)
    // yaw: from the booth out toward the plaza (the showcase camera starts on that side).
    zones.push({ kind: 'stall', id: s.id, name: s.name, open: s.open, color: s.color, x: pad[0], z: pad[1], yaw })
  })

  // --- Launch Pad: raised disc, neon rings, an arch with its sign, a spinning ring above ---
  const L = HUB.launchPad
  const LM = at(ID, L.x, 0, L.z)
  solid.add(C(L.r, L.r + 0.3, 0.2, 48), '#3a3f4b', at(LM, 0, 0.1, 0))
  solid.add(C(L.r * 0.78, L.r * 0.78, 0.22, 6), '#2b2f3a', at(LM, 0, 0.11, 0))
  addFixed(RAPIER.ColliderDesc.cylinder(0.1, L.r + 0.15), { x: O.x + L.x, y: 0.1, z: O.z + L.z }, null, { friction: 0.9 })
  lit.add(new TorusGeometry(L.r - 0.4, 0.09, 6, 64).rotateX(Math.PI / 2), L.color, at(LM, 0, 0.24, 0))
  lit.add(new TorusGeometry(L.r * 0.55, 0.07, 6, 48).rotateX(Math.PI / 2), L.color, at(LM, 0, 0.24, 0))
  for (const sx of [-1, 1]) {
    solid.add(B(1, 7.6, 1), '#4a5060', at(LM, sx * 8.3, 3.8, -1))
    lit.add(B(0.14, 7, 0.14), L.color, at(LM, sx * 8.3, 3.8, -0.42))
    box(0.5, 3.8, 0.5, L.x + sx * 8.3, 3.8, L.z - 1)
  }
  solid.add(B(17.6, 1.3, 1.2), '#4a5060', at(LM, 0, 8.1, -1))
  signs.push(signPlane(8, HUB.stalls.length).applyMatrix4(at(LM, 0, 8.1, -0.39)))
  signRows.push({ text: 'LAUNCH PAD', color: L.color })
  zones.push({ kind: 'launch', id: 'launch', name: 'LAUNCH PAD', open: true, color: L.color, x: L.x, z: L.z })
  const holoMat = neon(L.color)
  const holo = new Mesh(new TorusGeometry(3.2, 0.07, 6, 64), holoMat)
  holo.position.set(L.x, 3.4, L.z)
  holo.rotation.x = Math.PI / 2

  // --- Decor: crates and flags by the entrance, trees beyond the wall ---
  const rand = mulberry32(4242)
  for (const [x, z, k] of [
    [-9, 38, 3],
    [9, 38, 2],
    [-40, 0, 3],
    [40, 0, 2],
  ]) {
    for (let i = 0; i < k; i++) solid.add(B(1.2, 1.2, 1.2), i % 2 ? '#9c7a4a' : '#b08a55', at(ID, x + (i % 2) * 1.3, 0.6 + Math.floor(i / 2) * 1.2, z + (i === 2 ? 0.2 : 0), rand() * 0.4))
    box(1.3, 1.2, 1.3, x + 0.6, 1.2, z)
  }
  for (const x of [-5, 5]) {
    solid.add(C(0.1, 0.12, 8, 8), '#d9dde6', at(ID, x, 4, 41))
    solid.add(B(0.06, 1.2, 2), x < 0 ? '#2f6b3a' : '#f2c230', at(ID, x, 7.2, 40))
  }
  for (let i = 0; i < 46; i++) {
    const a = rand() * Math.PI * 2
    const d = R + 8 + rand() * 60
    const x = Math.sin(a) * d
    const z = Math.cos(a) * d
    const s = 0.8 + rand() * 0.9
    trees.add(C(0.3 * s, 0.4 * s, 2 * s, 6), '#6b4a2f', at(ID, x, s, z))
    for (let k = 0; k < 3; k++) trees.add(new ConeGeometry((2.6 - k * 0.6) * s, 2.6 * s, 7), k % 2 ? '#3f7a3a' : '#356b31', at(ID, x, (2.6 + k * 1.5) * s, z, rand()))
  }

  // --- Merge ---
  const solidMesh = solid.build(new MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.02, flatShading: true }))
  const litMesh = lit.build(neon('#ffffff', undefined, { vertexColors: true }), false)
  const treeMesh = trees.build(new MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true }), false)
  const signGeo = mergeGeometries(signs)
  for (const g of signs) g.dispose()
  const signMesh = new Mesh(signGeo, new MeshBasicMaterial({ map: signAtlas(signRows), transparent: true, depthWrite: false }))
  group.add(plaza, outer, solidMesh, litMesh, treeMesh, signMesh, holo)
  scene.add(group)

  const world = (x, z) => ({ x: O.x + x, z: O.z + z })
  return {
    group,
    // Where the player's tank appears (world).
    spawn: { ...world(HUB.spawn.x, HUB.spawn.z), facing: HUB.spawn.facing },
    // The centre of the hub (clouds and the shadow box follow the active area).
    center: world(0, 0),
    // The stall / Launch Pad zone a world point is in, or null.
    zoneAt(x, z) {
      const lx = x - O.x
      const lz = z - O.z
      let best = null
      let bestD = Infinity
      for (const zone of zones) {
        const d = Math.hypot(lx - zone.x, lz - zone.z)
        const r = zone.kind === 'launch' ? HUB.launchPad.r : HUB.zoneRadius
        if (d < r && d < bestD) {
          best = zone
          bestD = d
        }
      }
      return best
    },
    // World position of a zone's centre (the camera frames it).
    zoneCenter: (zone) => world(zone.x, zone.z),
    // A spawn on a stall's pad, facing the plaza (where you come back from the Test Range).
    padSpawn(id) {
      const zone = zones.find((z) => z.id === id)
      return { ...world(zone.x, zone.z), facing: zone.yaw ?? 0 }
    },
    setVisible(on) {
      group.visible = on
    },
    update(dt, elapsed) {
      if (!group.visible) return
      holo.rotation.z += dt * 0.8
      holo.position.y = 3.4 + Math.sin(elapsed * 1.6) * 0.25
    },
  }
}

// A booth-local point (x, z) -> hub-local [x, z].
function xz(M, x, z) {
  const e = M.elements
  return [e[0] * x + e[8] * z + e[12], e[2] * x + e[10] * z + e[14]]
}

// What each booth shows behind its counter (booth-local coordinates).
function decorate(batch, s, P) {
  const B = (w, h, d) => new BoxGeometry(w, h, d)
  const C = (r0, r1, h, seg = 12) => new CylinderGeometry(r0, r1, h, seg)
  if (!s.open) {
    // Shuttered: a rolled-down door with stripes and a padlock.
    batch.add(B(9.4, 4.3, 0.2), '#8d939c', P(0, 2.45, 0.05))
    for (let i = 0; i < 9; i++) batch.add(B(9.42, 0.06, 0.22), '#6f747c', P(0, 0.6 + i * 0.45, 0.06))
    batch.add(B(0.5, 0.6, 0.3), '#d9b43a', P(0, 1.2, 0.2))
    return
  }
  if (s.id === 'garage') {
    for (const sx of [-3.2, 3.2]) for (let i = 0; i < 3; i++) batch.add(C(0.55, 0.55, 0.36, 14), '#2a2a2e', P(sx, 0.5 + i * 0.37, -3.8)) // tyre stacks
    batch.add(B(1.6, 1, 0.8), '#d8322b', P(0, 0.8, -4.4))
    batch.add(B(4, 0.12, 0.6), '#7a7f8a', P(0, 2.8, -4.7))
    for (let i = 0; i < 5; i++) batch.add(B(0.12, 0.7, 0.08), '#c7ccd6', P(-1.6 + i * 0.8, 3.3, -4.85))
  } else if (s.id === 'armory') {
    batch.add(B(7, 0.15, 0.5), '#6a5240', P(0, 2.2, -4.6))
    for (let i = 0; i < 7; i++) {
      batch.add(C(0.17, 0.17, 1.1), '#d4a73a', P(-3 + i, 0.85, -3.9))
      batch.add(C(0.01, 0.17, 0.35), '#b8862a', P(-3 + i, 1.58, -3.9))
    }
    for (let i = 0; i < 3; i++) batch.add(B(1.8, 0.25, 0.25), '#555b66', P(-2.2 + i * 2.2, 3, -4.75))
  } else if (s.id === 'rocketBay') {
    for (let i = 0; i < 3; i++) {
      const x = -2.6 + i * 2.6
      batch.add(C(0.32, 0.32, 2.2), i === 1 ? '#f2f2f2' : '#e8443a', P(x, 1.4, -3.6))
      batch.add(new ConeGeometry(0.32, 0.7, 12), '#2b2f3a', P(x, 2.85, -3.6))
      batch.add(B(0.9, 0.06, 0.06), '#2b2f3a', P(x, 0.55, -3.6))
    }
  } else if (s.id === 'drones') {
    // Drones on a shelf, landing pads with glowing rings, a charging rack.
    for (let i = 0; i < 3; i++) {
      const x = -2.8 + i * 2.8
      batch.add(C(0.7, 0.75, 0.12, 12), '#2b2f3a', P(x, 0.85, -3.8))
      batch.add(B(0.6, 0.18, 0.6), '#5a6170', P(x, 1.05, -3.8))
      for (const [dx, dz] of [
        [0.4, 0.4],
        [-0.4, 0.4],
        [0.4, -0.4],
        [-0.4, -0.4],
      ])
        batch.add(C(0.2, 0.2, 0.03, 8), '#9aa1b2', P(x + dx, 1.15, -3.8 + dz))
    }
    batch.add(B(7, 0.15, 0.5), '#6a5240', P(0, 2.6, -4.6))
    for (let i = 0; i < 5; i++) batch.add(B(0.5, 0.15, 0.5), '#3b3f48', P(-2.4 + i * 1.2, 2.8, -4.6))
  } else if (s.id === 'testRange') {
    // Target boards on the back wall and a sandbag firing step.
    for (let i = 0; i < 3; i++) {
      batch.add(B(1.6, 1.6, 0.12), '#f2f2f2', P(-3 + i * 3, 3, -4.85))
      batch.add(B(1.0, 1.0, 0.14), '#e8443a', P(-3 + i * 3, 3, -4.84))
      batch.add(B(0.4, 0.4, 0.16), '#f2f2f2', P(-3 + i * 3, 3, -4.83))
    }
    for (let i = 0; i < 5; i++) batch.add(B(1.3, 0.45, 0.7), i % 2 ? '#b9a479' : '#a8936a', P(-2.8 + i * 1.4, 0.55, -3.8))
  } else if (s.id === 'paint') {
    const cans = ['#e8443a', '#ffd23f', '#20c997', '#3aa0ff', '#9b5bff', '#ff8a1f']
    cans.forEach((c, i) => batch.add(C(0.3, 0.3, 0.5), c, P(-2.5 + i, 0.55, -3.8)))
    cans.slice(0, 4).forEach((c, i) => batch.add(C(0.3, 0.3, 0.5), c, P(-1.5 + i, 1.05, -3.8)))
    cans.forEach((c, i) => batch.add(B(1, 1, 0.08), c, P(-3.75 + i * 1.5, 3, -4.9)))
  }
}
