// The Scrapyard: Bot Hunt's map (HUNT in config), its own area 1000 m west of the arena
// in the same physics world. A square yard walled in by stacked shipping containers, with
// three gate bays (north, west, east) where the bots drive in, container stacks and car
// wrecks for cover, a wrecked tank, tyre piles, a scrap mound with a ramp, a free jump
// ramp, floodlights and a gantry crane outside. The repair crate (hunt.js) parachutes in
// between waves.
// Cost: like the Hub and the Range, everything solid is ONE vertex-coloured mesh, plus the
// ground, the grass and the crate (3 meshes): 4 draw calls.
import { BoxGeometry, CircleGeometry, ConeGeometry, CylinderGeometry, Group, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, TorusGeometry, Vector3 } from 'three'
import { HUNT } from './config.js'
import { RAPIER, addFixed } from './physics.js'
import { yawQuat } from './propkit.js'
import { Batch, at } from './hub.js'
import { mulberry32 } from './textures.js'

const CONTAINER = ['#a84a32', '#2f5f8a', '#3f7a4a', '#c8742a', '#7a7f88', '#8a3a3a', '#3a6f78']
const CL = 6.1 // container length, width, height (m)
const CW = 2.5
const CH = 2.6

export function buildScrapyard(scene) {
  const O = HUNT.origin
  const H = HUNT.half
  const group = new Group()
  group.position.set(O.x, 0, O.z)
  const ID = new Matrix4()
  const solid = new Batch()
  const rand = mulberry32(4242)
  const B = (w, h, d) => new BoxGeometry(w, h, d)
  const box = (hx, hy, hz, x, y, z, yaw = 0) => addFixed(RAPIER.ColliderDesc.cuboid(hx, hy, hz), { x: O.x + x, y, z: O.z + z }, yawQuat(yaw))

  // --- Ground: packed dirt with oil stains, grass beyond ---
  const ground = new Mesh(new BoxGeometry(H * 2 + 40, 0.2, H * 2 + 40).translate(0, -0.1, 0), new MeshStandardMaterial({ color: '#9c8a6e', roughness: 0.98 }))
  ground.receiveShadow = true
  const grass = new Mesh(new CircleGeometry(320, 40).rotateX(-Math.PI / 2).translate(0, -0.06, 0), new MeshStandardMaterial({ color: '#97a873', roughness: 1 }))
  grass.receiveShadow = true
  addFixed(RAPIER.ColliderDesc.cuboid(H + 20, 1, H + 20), { x: O.x, y: -1, z: O.z }, null, { friction: 0.9 })
  for (let i = 0; i < 26; i++) {
    const r = 1.2 + rand() * 3.5
    solid.add(new CylinderGeometry(r, r, 0.02, 12), rand() < 0.5 ? '#5e5244' : '#6b5e4c', at(ID, (rand() - 0.5) * H * 1.8, 0.012, (rand() - 0.5) * H * 1.8))
  }

  // One shipping container (centre on the ground at x, z; yaw; level 0 / 1 = stacked).
  function container(x, z, yaw, level = 0, color = CONTAINER[Math.floor(rand() * CONTAINER.length)]) {
    const y = CH / 2 + level * CH
    const M = at(ID, x, y, z, yaw)
    solid.add(B(CL, CH, CW), color, M)
    // Ribs along the sides, door frames at the ends (a shade darker).
    for (let i = -2; i <= 2; i++) solid.add(B(0.12, CH - 0.25, CW + 0.08), shade(color, 0.82), at(M, i * 1.15, 0, 0))
    for (const s of [-1, 1]) solid.add(B(0.1, CH + 0.04, CW + 0.04), shade(color, 0.7), at(M, s * (CL / 2 - 0.05), 0, 0))
  }
  // A stack: \`levels\` high, its collider covering all of it (yaw-aligned).
  function stack(x, z, yaw, levels = 1) {
    for (let l = 0; l < levels; l++) container(x, z, yaw + (l ? (rand() - 0.5) * 0.12 : 0), l)
    box(CL / 2, (CH * levels) / 2, CW / 2, x, (CH * levels) / 2, z, yaw)
  }

  // --- Perimeter: containers two high, with a gap per gate; colliders up to wallBlock ---
  const gateGap = 11
  const sides = [
    { axis: 'x', fixed: -H, yaw: 0 }, // north wall (z = -H), runs along x
    { axis: 'x', fixed: H, yaw: 0 }, // south
    { axis: 'z', fixed: -H, yaw: Math.PI / 2 }, // west (x = -H), runs along z
    { axis: 'z', fixed: H, yaw: Math.PI / 2 }, // east
  ]
  for (const s of sides) {
    const gates = HUNT.gates.filter((g) => (s.axis === 'x' ? g.z === s.fixed : g.x === s.fixed)).map((g) => (s.axis === 'x' ? g.x : g.z))
    // Segments between gates (and the corners).
    const cuts = [-H - CW, ...gates.flatMap((c) => [c - gateGap / 2, c + gateGap / 2]), H + CW]
    for (let k = 0; k < cuts.length; k += 2) {
      const a = cuts[k]
      const b = cuts[k + 1]
      const len = b - a
      const n = Math.max(1, Math.round(len / CL))
      for (let i = 0; i < n; i++) {
        const c = a + (i + 0.5) * (len / n)
        const [x, z] = s.axis === 'x' ? [c, s.fixed + Math.sign(s.fixed) * CW / 2] : [s.fixed + Math.sign(s.fixed) * CW / 2, c]
        container(x, z, s.yaw, 0)
        if (rand() < 0.8) container(x, z, s.yaw + (rand() - 0.5) * 0.06, 1)
      }
      const mid = (a + b) / 2
      const off = s.fixed + Math.sign(s.fixed) * CW / 2
      if (s.axis === 'x') box(len / 2, HUNT.wallBlock / 2, CW / 2, mid, HUNT.wallBlock / 2, off)
      else box(CW / 2, HUNT.wallBlock / 2, len / 2, off, HUNT.wallBlock / 2, mid)
    }
  }
  // Gate bays: two walls and a striped gate leaf behind each gap, a warning beam on top.
  for (const g of HUNT.gates) {
    const out = new Vector3(Math.sin(g.dir), 0, Math.cos(g.dir)).multiplyScalar(-1) // from the yard outwards
    const side = new Vector3(out.z, 0, -out.x)
    const yaw = Math.atan2(out.x, out.z)
    const depth = 9
    for (const s of [-1, 1]) {
      const p = new Vector3(g.x, 0, g.z).addScaledVector(side, s * (gateGap / 2 + 0.4)).addScaledVector(out, depth / 2)
      solid.add(B(0.8, 5.2, depth), '#5d5f66', at(ID, p.x, 2.6, p.z, yaw))
      box(0.4, HUNT.wallBlock / 2, depth / 2, p.x, HUNT.wallBlock / 2, p.z, yaw)
    }
    const back = new Vector3(g.x, 0, g.z).addScaledVector(out, depth)
    for (let i = 0; i < 7; i++) solid.add(B(gateGap / 7, 4.6, 0.3), i % 2 ? '#2a2a2e' : '#f2c230', at(ID, back.x + side.x * (i - 3) * (gateGap / 7), 2.3, back.z + side.z * (i - 3) * (gateGap / 7), yaw))
    box(gateGap / 2 + 0.8, HUNT.wallBlock / 2, 0.3, back.x, HUNT.wallBlock / 2, back.z, yaw)
    const top = new Vector3(g.x, 0, g.z)
    solid.add(B(gateGap + 1.8, 0.7, 0.8), '#f2c230', at(ID, top.x, 5.6, top.z, yaw))
    for (let i = -2; i <= 2; i++) solid.add(B(0.9, 0.72, 0.82), '#2a2a2e', at(ID, top.x + side.x * i * 2.2, 5.6, top.z + side.z * i * 2.2, yaw + 0.5))
    solid.add(B(0.6, 0.6, 0.6), '#ff4a3a', at(ID, top.x, 6.3, top.z, yaw))
  }

  // --- Cover: container stacks ---
  for (const [x, z, yaw, lv] of [
    [-18, -22, 0.2, 2],
    [20, -26, -0.4, 1],
    [-31, 8, Math.PI / 2, 1],
    [30, 16, 1.3, 2],
    [-3, -34, 0, 1],
    [3.5, -36.5, 0.05, 1],
    [-12, 22, 0.6, 1],
    [16, 30, -0.3, 1],
    [-40, -12, 0.1, 1],
  ])
    stack(x, z, yaw, lv)

  // --- Wrecks: cars (chassis + cabin + wheels) and a dead tank ---
  for (const [x, z, yaw] of [
    [-38, -38, 0.7],
    [38, -40, -0.5],
    [-41, 34, 2.2],
    [9, -9, 1.1],
    [40, 38, 0.4],
  ]) {
    const c = ['#8a5a3a', '#6e7a82', '#9a4a3a', '#7a6a4a'][Math.floor(rand() * 4)]
    const M = at(ID, x, 0, z, yaw, (rand() - 0.5) * 0.15)
    solid.add(B(4.4, 0.9, 1.9), c, at(M, 0, 0.75, 0))
    solid.add(B(2.2, 0.8, 1.7), shade(c, 0.8), at(M, -0.2, 1.55, 0))
    for (const [wx, wz] of [
      [1.4, 1],
      [-1.4, 1],
      [1.4, -1],
    ])
      solid.add(new CylinderGeometry(0.42, 0.42, 0.3, 10).rotateX(Math.PI / 2), '#2a2a2e', at(M, wx, 0.42, wz))
    box(2.2, 0.95, 1, x, 0.95, z, yaw)
  }
  {
    // The wrecked tank: hull, a turret knocked askew, a drooping barrel, scorch.
    const M = at(ID, -7, 0, -15, 0.5)
    solid.add(B(3.2, 1.1, 5.4), '#4a4a44', at(M, 0, 0.85, 0))
    solid.add(B(2, 0.8, 2.3), '#3d3d38', at(M, 0.5, 1.75, -0.3, 0.6, 0.12))
    solid.add(new CylinderGeometry(0.14, 0.17, 3.4, 8).rotateX(Math.PI / 2 - 0.25), '#2f2f2b', at(M, 1.1, 1.6, 1.4, 0.6))
    for (const s of [-1, 1]) solid.add(B(0.7, 0.9, 5.6), '#2a2a26', at(M, s * 1.75, 0.45, 0))
    solid.add(new CylinderGeometry(4, 4, 0.02, 14), '#3a332a', at(ID, -7, 0.015, -15))
    box(1.9, 1.2, 2.8, -7, 1.2, -15, 0.5)
  }
  // Tyre piles.
  for (const [x, z] of [
    [24, -4],
    [-24, -30],
    [-26, 30],
    [36, -18],
  ]) {
    const n = 3 + Math.floor(rand() * 3)
    for (let i = 0; i < n; i++) solid.add(new TorusGeometry(0.7, 0.32, 6, 12).rotateX(Math.PI / 2), '#26262a', at(ID, x + (rand() - 0.5) * 0.4, 0.3 + i * 0.6, z + (rand() - 0.5) * 0.4))
    addFixed(RAPIER.ColliderDesc.cylinder(n * 0.3, 1.05), { x: O.x + x, y: n * 0.3, z: O.z + z })
  }

  // --- Scrap mound (a raised platform) with a ramp, and a free jump ramp ---
  const ramps = []
  {
    const m = { x: 33, z: -4, w: 12, d: 10, h: 2.6 }
    solid.add(B(m.w, m.h, m.d), '#6e6253', at(ID, m.x, m.h / 2, m.z))
    for (let i = 0; i < 14; i++) solid.add(B(0.6 + rand() * 1.4, 0.3 + rand() * 0.6, 0.6 + rand() * 1.4), ['#7a5a3a', '#6e7a82', '#8a3a2a', '#5a5a5a'][i % 4], at(ID, m.x + (rand() - 0.5) * (m.w - 2), m.h + 0.2, m.z + (rand() - 0.5) * (m.d - 2), rand() * 3, (rand() - 0.5) * 0.4))
    box(m.w / 2, m.h / 2, m.d / 2, m.x, m.h / 2, m.z)
    ramps.push({ x: m.x - m.w / 2 - 5, z: m.z, w: 7, len: 10, h: m.h, dir: Math.PI / 2 })
    ramps.push({ x: -20, z: -2, w: 8, len: 8, h: 1.5, dir: -Math.PI / 2 })
  }
  for (const r of ramps) {
    const pts = wedgePoints(r)
    solid.add(wedgeGeo(r), '#8a7a5e', ID)
    const flat = new Float32Array(pts.length * 3)
    pts.forEach((v, i) => flat.set([v.x + O.x, v.y, v.z + O.z], i * 3))
    addFixed(RAPIER.ColliderDesc.convexHull(flat), { x: 0, y: 0, z: 0 }, null, { friction: 0.9 })
  }

  // --- Floodlights at the corners and a gantry crane outside the north-east corner ---
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ]) {
    const x = sx * (H + 4)
    const z = sz * (H + 4)
    solid.add(new CylinderGeometry(0.25, 0.35, 14, 8), '#55585f', at(ID, x, 7, z))
    solid.add(B(2.4, 0.9, 0.6), '#3b3f48', at(ID, x, 14, z, Math.atan2(-x, -z)))
    solid.add(B(2.1, 0.6, 0.1), '#fff3c4', at(ID, x - sx * 0.25, 14, z - sz * 0.25, Math.atan2(-x, -z)))
  }
  {
    const x = H + 14
    const z = -H - 14
    for (const s of [-1, 1]) solid.add(B(1.2, 24, 1.2), '#e0b030', at(ID, x + s * 3, 12, z))
    solid.add(B(30, 1.4, 1.4), '#e0b030', at(ID, x - 10, 24, z, 0.6))
    solid.add(B(2.2, 2, 2.2), '#3b3f48', at(ID, x - 4, 22.6, z, 0.6))
    solid.add(new CylinderGeometry(0.05, 0.05, 10, 4), '#222', at(ID, x - 18, 18, z + 10))
    solid.add(new CylinderGeometry(1.6, 1.6, 0.5, 14), '#55585f', at(ID, x - 18, 12.8, z + 10))
  }
  // Pines round the outside.
  for (let i = 0; i < 34; i++) {
    const a = rand() * Math.PI * 2
    const d = H + 22 + rand() * 60
    const x = Math.cos(a) * d
    const z = Math.sin(a) * d
    const s = 0.8 + rand() * 0.9
    solid.add(new CylinderGeometry(0.3 * s, 0.4 * s, 2 * s, 6), '#6b4a2f', at(ID, x, s, z))
    for (let k = 0; k < 3; k++) solid.add(new ConeGeometry((2.6 - k * 0.6) * s, 2.6 * s, 7), k % 2 ? '#3f7a3a' : '#356b31', at(ID, x, (2.6 + k * 1.5) * s, z, rand()))
  }

  const solidMesh = solid.build(new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true }))

  // --- The repair crate: a wooden box with a green cross, a glowing ring and a chute ---
  const crateParts = new Batch()
  crateParts.add(B(1.6, 1.2, 1.6), '#a8773e', ID)
  for (const s of [-1, 1]) {
    crateParts.add(B(1.64, 0.14, 0.14), '#6e4a22', at(ID, 0, s * 0.5, 0.78))
    crateParts.add(B(0.14, 1.24, 0.14), '#6e4a22', at(ID, s * 0.78, 0, 0.78))
  }
  for (const [rx, ry] of [
    [0, 0],
    [0, Math.PI / 2],
    [0, Math.PI],
    [0, -Math.PI / 2],
  ]) {
    crateParts.add(B(0.7, 0.2, 0.02), '#4fe36a', at(at(ID, 0, 0, 0, ry, rx), 0, 0, 0.81))
    crateParts.add(B(0.2, 0.7, 0.02), '#4fe36a', at(at(ID, 0, 0, 0, ry, rx), 0, 0, 0.81))
  }
  const crate = crateParts.build(new MeshStandardMaterial({ vertexColors: true, roughness: 0.8, flatShading: true }))
  crate.visible = false
  // The parachute: its own mesh on the crate, gone once it lands.
  const chuteParts = new Batch()
  chuteParts.add(new ConeGeometry(2.4, 1.4, 10, 1, true), '#f2f2f2', at(ID, 0, 4.2, 0))
  for (let i = 0; i < 4; i++) chuteParts.add(new CylinderGeometry(0.02, 0.02, 3.2, 3), '#dddddd', at(ID, Math.cos(i * 1.57 + 0.78) * 1.1, 2.1, Math.sin(i * 1.57 + 0.78) * 1.1))
  const chute = chuteParts.build(new MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: 2 }), false)
  crate.add(chute)
  const ring = new Mesh(new TorusGeometry(1.6, 0.08, 6, 28).rotateX(Math.PI / 2), new MeshBasicMaterial({ color: '#5bff7d', toneMapped: false, transparent: true, opacity: 0.8 }))
  ring.visible = false
  group.add(ground, grass, solidMesh, crate, ring)
  scene.add(group)
  group.visible = false

  const crateState = { active: false, t: 0, landed: false }
  const crateLocal = new Vector3(HUNT.crate.x, 0, HUNT.crate.z)
  return {
    group,
    spawn: { x: O.x + HUNT.playerSpawn.x, z: O.z + HUNT.playerSpawn.z, facing: HUNT.playerSpawn.facing },
    center: { x: O.x, z: O.z },
    bounds: { x: O.x, z: O.z, half: H },
    // Where a bot comes in: just inside gate i (world), facing into the yard.
    gate(i) {
      const g = HUNT.gates[i % HUNT.gates.length]
      const inX = Math.sin(g.dir)
      const inZ = Math.cos(g.dir)
      return { x: O.x + g.x - inX * 4, z: O.z + g.z - inZ * 4, facing: g.dir }
    },
    setVisible(on) {
      group.visible = on
    },
    // The repair crate: drop() parachutes it in; the world point to drive over; take() picks it up.
    crate: {
      get active() {
        return crateState.active
      },
      get landed() {
        return crateState.active && crateState.landed
      },
      pos: new Vector3(O.x + crateLocal.x, 0.6, O.z + crateLocal.z),
      drop() {
        crateState.active = true
        crateState.landed = false
        crateState.t = 0
        crate.visible = true
        chute.visible = true
      },
      hide() {
        crateState.active = false
        crateState.landed = false
        crate.visible = ring.visible = false
      },
    },
    // Per frame: the crate falls (3 s), then bobs and spins with its ring. Returns 'landed' once.
    update(dt, time) {
      if (!crateState.active) return null
      crateState.t += dt
      let ev = null
      const k = Math.min(1, crateState.t / 3)
      if (!crateState.landed && k >= 1) {
        crateState.landed = true
        chute.visible = false
        ev = 'landed'
      }
      const y = crateState.landed ? 0.75 + Math.sin(time * 2.4) * 0.12 : 0.75 + (1 - k) * 26
      crate.position.set(crateLocal.x, y, crateLocal.z)
      crate.rotation.y = crateState.landed ? time * 0.8 : Math.sin(time * 1.3) * 0.25
      ring.visible = crateState.landed
      ring.position.set(crateLocal.x, 0.05, crateLocal.z)
      ring.scale.setScalar(1 + Math.sin(time * 3) * 0.06)
      return ev
    },
  }
}

// A darker / lighter shade of a hex colour.
function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16)
  const c = (v) => Math.max(0, Math.min(255, Math.round(v * k)))
  return `#${((c(n >> 16) << 16) | (c((n >> 8) & 255) << 8) | c(n & 255)).toString(16).padStart(6, '0')}`
}

// A ramp mesh: a box whose top back edge is pulled down to the ground (keeps the box's
// attributes and index, so it merges with the rest of the batch). Same shape as wedgePoints.
function wedgeGeo(r) {
  const g = new BoxGeometry(r.w, r.h, r.len)
  const p = g.attributes.position
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0 && p.getZ(i) < 0) p.setY(i, -r.h / 2)
  return g.translate(0, r.h / 2, 0).rotateY(r.dir).translate(r.x, 0, r.z)
}

// Wedge corners (local: rises along +Z from y=0 at -len/2 to y=h at +len/2), like world.js.
function wedgePoints(r) {
  const hw = r.w / 2
  const hl = r.len / 2
  const local = [
    [-hw, 0, -hl],
    [hw, 0, -hl],
    [-hw, 0, hl],
    [hw, 0, hl],
    [-hw, r.h, hl],
    [hw, r.h, hl],
  ]
  const c = Math.cos(r.dir)
  const s = Math.sin(r.dir)
  return local.map(([x, y, z]) => new Vector3(r.x + x * c + z * s, y, r.z - x * s + z * c))
}
