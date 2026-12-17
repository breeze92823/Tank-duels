// The duel arena: a square yard of pale tiles walled in by tall grey tiled
// walls, with raised terraces, a centre mesa, wedge ramps and low cover walls
// (ARENA in config). Every surface uses one tile texture mapped in world space
// (box-projected), so tiles line up across separate pieces. Geometry is merged
// per material (floor / walls / blocks), so the whole arena is 3 draw calls.
// Colliders: cuboids for boxes, convex hulls for the ramps.
import { BoxGeometry, BufferAttribute, Group, IcosahedronGeometry, InstancedMesh, Mesh, MeshLambertMaterial, MeshStandardMaterial, Vector3 } from 'three'
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { ARENA } from './config.js'
import { RAPIER, addFixed } from './physics.js'
import { yawQuat } from './propkit.js'
import { paintArenaTile, tex } from './gameTextures.js'
import { mulberry32 } from './textures.js'

// World-space box projection: each face takes the two world axes it spans.
function worldUV(geo, tile) {
  const g = geo.index ? geo.toNonIndexed() : geo
  g.computeVertexNormals()
  const p = g.attributes.position
  const n = g.attributes.normal
  const uv = new Float32Array(p.count * 2)
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i))
    const ay = Math.abs(n.getY(i))
    const az = Math.abs(n.getZ(i))
    let u
    let v
    if (ay >= ax && ay >= az) {
      u = p.getX(i)
      v = p.getZ(i)
    } else if (ax >= az) {
      u = p.getZ(i)
      v = p.getY(i)
    } else {
      u = p.getX(i)
      v = p.getY(i)
    }
    uv[i * 2] = u / tile
    uv[i * 2 + 1] = v / tile
  }
  g.setAttribute('uv', new BufferAttribute(uv, 2))
  return g
}

function box(w, h, d, x, y, z) {
  const g = new BoxGeometry(w, h, d)
  g.translate(x, y, z)
  return g
}

// Wedge corners (local: rises along +Z from y=0 at -len/2 to y=h at +len/2).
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
  // Rotate about Y by dir (local +Z -> (sin dir, cos dir)) and move into place.
  return local.map(([x, y, z]) => new Vector3(r.x + x * c + z * s, y, r.z - x * s + z * c))
}

export function buildArena(scene) {
  const { half, wallHeight: H, wallThickness: T, tile } = ARENA
  const map = tex(paintArenaTile(256), { repeat: true })
  const mat = (color) => new MeshStandardMaterial({ color, map, roughness: 0.92, metalness: 0 })

  // Floor: a thick slab whose top is y = 0.
  const floorGeo = worldUV(box(half * 2 + T * 2, 2, half * 2 + T * 2, 0, -1, 0), tile)
  const floor = new Mesh(floorGeo, mat(ARENA.floorColor))
  floor.receiveShadow = true
  addFixed(RAPIER.ColliderDesc.cuboid(half + T, 1, half + T), { x: 0, y: -1, z: 0 }, null, { friction: 0.9 })

  // Walls.
  const walls = [
    [half * 2 + T * 2, T, 0, -half - T / 2],
    [half * 2 + T * 2, T, 0, half + T / 2],
    [T, half * 2, -half - T / 2, 0],
    [T, half * 2, half + T / 2, 0],
  ]
  const wallGeos = walls.map(([w, d, x, z]) => {
    addFixed(RAPIER.ColliderDesc.cuboid(w / 2, H / 2, d / 2), { x, y: H / 2, z })
    return worldUV(box(w, H, d, x, H / 2, z), tile)
  })
  const wallMesh = new Mesh(mergeGeometries(wallGeos), mat(ARENA.wallColor))
  wallMesh.receiveShadow = true

  // Raised blocks: platforms, covers, ramps.
  const blockGeos = []
  for (const p of [...ARENA.platforms, ...ARENA.covers]) {
    blockGeos.push(worldUV(box(p.w, p.h, p.d, p.x, p.h / 2, p.z), tile))
    addFixed(RAPIER.ColliderDesc.cuboid(p.w / 2, p.h / 2, p.d / 2), { x: p.x, y: p.h / 2, z: p.z }, yawQuat(0))
  }
  for (const r of ARENA.ramps) {
    const pts = wedgePoints(r)
    blockGeos.push(worldUV(new ConvexGeometry(pts), tile))
    const flat = new Float32Array(pts.length * 3)
    pts.forEach((v, i) => flat.set([v.x, v.y, v.z], i * 3))
    addFixed(RAPIER.ColliderDesc.convexHull(flat), { x: 0, y: 0, z: 0 }, null, { friction: 0.9 })
  }
  const blocks = new Mesh(mergeGeometries(blockGeos), mat(ARENA.platformColor))
  blocks.castShadow = true
  blocks.receiveShadow = true

  const group = new Group()
  group.add(floor, wallMesh, blocks)
  scene.add(group)
  return group
}

// Puffy cartoon clouds drifting above the walls.
export function buildClouds(scene) {
  const rand = mulberry32(2024)
  const geo = new IcosahedronGeometry(1, 2)
  const mat = new MeshLambertMaterial({ color: '#ffffff', emissive: '#dcebff', emissiveIntensity: 0.6, fog: false })
  // Laid out as a scene graph (clouds of puffs), then baked into ONE instanced mesh:
  // ~100 puffs = 1 draw call instead of 1 each.
  const layout = new Group()
  for (let i = 0; i < 16; i++) {
    const ang = rand() * Math.PI * 2
    const dist = 170 + rand() * 160
    const cloud = new Group()
    const puffs = 5 + Math.floor(rand() * 4)
    const len = 24 + rand() * 26
    for (let p = 0; p < puffs; p++) {
      const t = p / (puffs - 1) - 0.5
      const r = (1 - Math.abs(t) * 1.1) * (9 + rand() * 6)
      const puff = new Mesh(geo, mat)
      puff.scale.set(r, r * 0.8, r)
      puff.position.set(t * len, r * 0.25 + rand() * 3, (rand() - 0.5) * 8)
      cloud.add(puff)
    }
    cloud.position.set(Math.cos(ang) * dist, 50 + rand() * 70, Math.sin(ang) * dist)
    cloud.lookAt(0, cloud.position.y, 0)
    layout.add(cloud)
  }
  layout.updateMatrixWorld(true)
  const puffs = []
  layout.traverse((o) => o.isMesh && puffs.push(o))
  const inst = new InstancedMesh(geo, mat, puffs.length)
  puffs.forEach((p, i) => inst.setMatrixAt(i, p.matrixWorld))
  inst.instanceMatrix.needsUpdate = true
  inst.computeBoundingSphere()
  const group = new Group()
  group.add(inst)
  scene.add(group)
  return {
    update(dt) {
      group.rotation.y += dt * 0.004
    },
    // The clouds ring the active area (arena or hub).
    setCenter(x, z) {
      group.position.set(x, 0, z)
    },
  }
}
