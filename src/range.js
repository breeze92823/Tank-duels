// The Test Range: a walled firing lane (RANGE in config) reached from the Hub's Test
// Range booth. A firing line, distance markers every 10 m, sandbag walls, an earth
// berm at the far end, pop-up targets (real dynamic bodies: a hit knocks them flying,
// they stand back up after RANGE.targetReset) and a marked bay for the target dummy
// (game.js parks a Tank there).
// Cost: like the Hub, the lane is one vertex-coloured mesh + the ground + the targets.
import { BoxGeometry, CircleGeometry, ConeGeometry, CylinderGeometry, Group, Matrix4, Mesh, MeshStandardMaterial } from 'three'
import { RANGE } from './config.js'
import { RAPIER, TANK_GROUPS, addFixed, bindMesh, world } from './physics.js'
import { yawQuat } from './propkit.js'
import { paintTarget, tex } from './gameTextures.js'
import { Batch, at } from './hub.js'
import { mulberry32 } from './textures.js'

export function buildRange(scene, { weapons, onTargetHit }) {
  const O = RANGE.origin
  const W = RANGE.halfWidth
  const L = RANGE.halfLength
  const group = new Group()
  group.position.set(O.x, 0, O.z)
  const ID = new Matrix4()
  const solid = new Batch()
  const B = (w, h, d) => new BoxGeometry(w, h, d)
  const box = (hx, hy, hz, x, y, z, yaw = 0) => addFixed(RAPIER.ColliderDesc.cuboid(hx, hy, hz), { x: O.x + x, y, z: O.z + z }, yawQuat(yaw))

  // --- Ground: the lane (packed sand) and grass round it ---
  const lane = new Mesh(new BoxGeometry(W * 2, 0.2, L * 2 + 8).translate(0, -0.1, 0), new MeshStandardMaterial({ color: '#cdb98f', roughness: 0.95 }))
  lane.receiveShadow = true
  const grass = new Mesh(new CircleGeometry(300, 40).rotateX(-Math.PI / 2).translate(0, -0.05, 0), new MeshStandardMaterial({ color: '#9fb27a', roughness: 1 }))
  grass.receiveShadow = true
  addFixed(RAPIER.ColliderDesc.cuboid(W + 2, 1, L + 6), { x: O.x, y: -1, z: O.z }, null, { friction: 0.9 })

  // Firing line, distance stripes and their numbers' blocks.
  solid.add(B(W * 2 - 1, 0.03, 0.6), '#ffd23f', at(ID, 0, 0.02, RANGE.spawn.z - 4))
  for (let d = 10; d <= 70; d += 10) {
    const z = RANGE.spawn.z - 4 - d
    if (z < -L + 2) break
    for (const s of [-1, 1]) solid.add(B(3, 0.03, 0.35), '#f2ead6', at(ID, s * (W - 2.5), 0.02, z))
    for (let k = 0; k < d / 10; k++) solid.add(B(0.3, 0.6, 0.3), '#e8443a', at(ID, -(W - 0.8), 0.3, z + 0.5 - k * 0.45))
  }

  // Side walls: sandbags; the colliders reach RANGE.wallBlock.
  for (const s of [-1, 1]) {
    for (let i = 0; i < 16; i++) {
      const z = -L + (i + 0.5) * ((L * 2 + 8) / 16) - 4
      solid.add(B(1.5, 1, (L * 2 + 8) / 16), i % 2 ? '#b9a479' : '#a8936a', at(ID, s * (W + 0.75), 0.5, z))
      solid.add(B(1.2, 0.8, (L * 2 + 8) / 16 - 0.1), i % 2 ? '#a8936a' : '#c2ad82', at(ID, s * (W + 0.75), 1.4, z))
    }
    box(0.75, RANGE.wallBlock / 2, L + 4, s * (W + 0.75), RANGE.wallBlock / 2, 0)
  }
  // The near end (behind the firing line) and the far berm.
  solid.add(B(W * 2 + 3, 1.8, 1.5), '#a8936a', at(ID, 0, 0.9, L + 4.75))
  box(W + 1.5, RANGE.wallBlock / 2, 0.75, 0, RANGE.wallBlock / 2, L + 4.75)
  solid.add(B(W * 2 + 3, 7, 6), '#8f7a52', at(ID, 0, 3.5, -L - 3))
  solid.add(B(W * 2 + 3, 2, 4), '#7d6a46', at(ID, 0, 8, -L - 3.5))
  box(W + 1.5, RANGE.wallBlock, 3, 0, RANGE.wallBlock, -L - 3)

  // Dummy bay: a painted box on the floor and two posts.
  const Dm = RANGE.dummy
  for (const s of [-1, 1]) {
    solid.add(B(0.25, 0.03, 8), '#e8443a', at(ID, Dm.x + s * 3, 0.025, Dm.z))
    solid.add(B(6.2, 0.03, 0.25), '#e8443a', at(ID, Dm.x, 0.025, Dm.z + s * 4))
    solid.add(new CylinderGeometry(0.12, 0.12, 3, 8), '#3b3f48', at(ID, Dm.x + s * 4, 1.5, Dm.z - 3))
    solid.add(B(0.5, 0.5, 0.1), '#ffd23f', at(ID, Dm.x + s * 4, 2.9, Dm.z - 3))
  }

  // A few trees outside.
  const rand = mulberry32(911)
  for (let i = 0; i < 26; i++) {
    const side = i % 2 ? 1 : -1
    const x = side * (W + 6 + rand() * 30)
    const z = -L + rand() * L * 2
    const s = 0.8 + rand() * 0.8
    solid.add(new CylinderGeometry(0.3 * s, 0.4 * s, 2 * s, 6), '#6b4a2f', at(ID, x, s, z))
    for (let k = 0; k < 3; k++) solid.add(new ConeGeometry((2.6 - k * 0.6) * s, 2.6 * s, 7), k % 2 ? '#3f7a3a' : '#356b31', at(ID, x, (2.6 + k * 1.5) * s, z, rand()))
  }

  const solidMesh = solid.build(new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true }))
  group.add(lane, grass, solidMesh)
  scene.add(group)

  // --- Pop-up targets: knocked flying by a hit, back on their stand after a while ---
  // Physics places them in world space, so they live in their own group at the origin.
  const targetGroup = new Group()
  scene.add(targetGroup)
  const faceMat = new MeshStandardMaterial({ map: tex(paintTarget(128)), roughness: 0.8 })
  const woodMat = new MeshStandardMaterial({ color: '#a7774a', roughness: 0.9 })
  const boardGeo = new BoxGeometry(2.4, 2.4, 0.22)
  const legGeo = new CylinderGeometry(0.09, 0.09, 1.2, 6)
  const targets = RANGE.targets.map(([lx, lz]) => {
    const x = O.x + lx
    const z = O.z + lz
    const yaw = Math.atan2(RANGE.spawn.x - lx, RANGE.spawn.z - lz) // face the firing line
    const g = new Group()
    const board = new Mesh(boardGeo, [woodMat, woodMat, woodMat, woodMat, faceMat, faceMat])
    board.castShadow = true
    g.add(board)
    const leg = new Mesh(legGeo, woodMat)
    leg.position.y = -1.6
    g.add(leg)
    targetGroup.add(g)
    const rot = yawQuat(yaw)
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, 2.3, z).setRotation(rot).setCanSleep(true))
    const col = world.createCollider(RAPIER.ColliderDesc.cuboid(1.2, 1.2, 0.11).setDensity(0.35).setCollisionGroups(TANK_GROUPS), body)
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.4, 0.6, 0.4).setTranslation(0, -1.6, 0).setDensity(0.6).setCollisionGroups(TANK_GROUPS), body)
    const sync = bindMesh(body, g)
    const t = { g, body, sync, x, z, rot, down: 0 }
    const knock = (owner) => {
      if (t.down > 0 || !owner?.isPlayer) return
      t.down = RANGE.targetReset
      onTargetHit?.()
    }
    weapons.registerHittable(col, {
      body,
      onHit(point, dir, kind, owner) {
        body.applyImpulseAtPoint({ x: dir.x * 30, y: 12, z: dir.z * 30 }, point, true)
        knock(owner)
      },
      onSplash(f, owner) {
        if (f > 0.35) knock(owner)
      },
    })
    return t
  })
  // Stand a target back up (and snap its interpolation so it doesn't slide there).
  function standUp(t) {
    t.body.setTranslation({ x: t.x, y: 2.3, z: t.z }, true)
    t.body.setRotation(t.rot, true)
    t.body.setLinvel({ x: 0, y: 0, z: 0 }, true)
    t.body.setAngvel({ x: 0, y: 0, z: 0 }, true)
    t.sync.prev.p.set(t.x, 2.3, t.z)
    t.sync.curr.p.copy(t.sync.prev.p)
    t.sync.prev.q.set(t.rot.x, t.rot.y, t.rot.z, t.rot.w)
    t.sync.curr.q.copy(t.sync.prev.q)
  }
  // Targets only simulate while the range is in use.
  function setTargetsLive(on) {
    for (const t of targets) {
      t.body.setEnabled(on)
      if (on) {
        t.down = 0
        standUp(t)
      }
    }
  }
  setTargetsLive(false)
  group.visible = targetGroup.visible = false

  const world2 = (p) => ({ x: O.x + p.x, z: O.z + p.z, facing: p.facing })
  return {
    group,
    spawn: world2(RANGE.spawn),
    dummySpawn: world2(Dm),
    center: { x: O.x, z: O.z },
    setVisible(on) {
      group.visible = on
      targetGroup.visible = on
      setTargetsLive(on)
    },
    update(dt) {
      if (!group.visible) return
      for (const t of targets) {
        if (t.down <= 0) continue
        t.down -= dt
        if (t.down <= 0) standUp(t)
      }
    },
  }
}
