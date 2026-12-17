// Boot camp: the commander walks a new player through the controls one step at
// a time (driving, aiming, firing at targets, jumping, dashing, napalm, speed).
// Each step has a progress bar; when it fills, a check pops, a chime plays and
// the next step follows. The firing step puts up three wooden targets: real
// dynamic bodies that a hit knocks flying.
import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial } from 'three'
import { RAPIER, TANK_GROUPS, bindMesh, unbindMesh, world } from './physics.js'
import { paintTarget, tex } from './gameTextures.js'
import { keycap } from './hud.js'
import * as audio from './audio.js'

const TARGETS = [
  [-13, 24],
  [0, 29],
  [13, 24],
]

export function createTutorial({ scene, weapons, hud, isTouch, stats, onDone }) {
  const targets = []
  const faceMat = new MeshStandardMaterial({ map: tex(paintTarget(128)), roughness: 0.8 })
  const woodMat = new MeshStandardMaterial({ color: '#a7774a', roughness: 0.9 })

  function spawnTargets() {
    for (const [x, z] of TARGETS) {
      const g = new Group()
      const board = new Mesh(new BoxGeometry(2.4, 2.4, 0.22), [woodMat, woodMat, woodMat, woodMat, faceMat, faceMat])
      board.castShadow = true
      g.add(board)
      const leg = new Mesh(new CylinderGeometry(0.09, 0.09, 1.2, 6), woodMat)
      leg.position.set(0, -1.6, 0)
      g.add(leg)
      g.position.set(x, 2.3, z)
      g.rotation.y = Math.atan2(0 - x, 48 - z) // face the spawn
      scene.add(g)
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(x, 2.3, z)
          .setRotation({ x: 0, y: Math.sin(g.rotation.y / 2), z: 0, w: Math.cos(g.rotation.y / 2) })
          .setCanSleep(true),
      )
      const col = world.createCollider(RAPIER.ColliderDesc.cuboid(1.2, 1.2, 0.11).setDensity(0.35).setCollisionGroups(TANK_GROUPS), body)
      world.createCollider(RAPIER.ColliderDesc.cuboid(0.4, 0.6, 0.4).setTranslation(0, -1.6, 0).setDensity(0.6).setCollisionGroups(TANK_GROUPS), body)
      bindMesh(body, g)
      const t = { g, body, hit: false, fade: 0 }
      const knock = (owner) => {
        if (t.hit || !owner?.isPlayer) return
        t.hit = true
        t.fade = 4
        stats.hits++
        audio.hitConfirm(stats.hits === TARGETS.length)
        hud.hitMarker(true)
      }
      t.off = weapons.registerHittable(col, {
        body,
        onHit(point, dir, kind, owner) {
          body.applyImpulseAtPoint({ x: dir.x * 30, y: 12, z: dir.z * 30 }, point, true)
          knock(owner)
        },
        onSplash(f, owner) {
          if (f > 0.35) knock(owner)
        },
      })
      targets.push(t)
    }
  }

  function clearTargets() {
    for (const t of targets) removeTarget(t)
    targets.length = 0
  }
  function removeTarget(t) {
    t.off?.()
    unbindMesh(t.g)
    scene.remove(t.g)
    world.removeRigidBody(t.body)
  }

  const touchLine = (desk, touch) => () => (isTouch() ? touch : desk)
  const steps = [
    {
      title: 'Driving',
      line: touchLine(`${keycap('W')}${keycap('S')} to drive, ${keycap('A')}${keycap('D')} to turn`, 'Left stick: up to drive, sideways to turn'),
      progress: () => stats.dist / 40,
    },
    {
      title: 'Aiming',
      line: touchLine('Move the mouse to turn your turret', 'Drag on the right side to aim'),
      progress: () => stats.turn / (Math.PI * 1.3),
    },
    {
      title: 'Firing',
      line: touchLine(`Click to fire — knock down the targets (${'{h}'}/3)`, `Tap FIRE — knock down the targets (${'{h}'}/3)`),
      progress: () => stats.hits / TARGETS.length,
      enter: spawnTargets,
    },
    {
      title: 'Jumping',
      line: touchLine(`Press ${keycap('SPACE')} to jump`, 'Tap JUMP to jump'),
      progress: () => stats.jumps,
    },
    {
      title: 'Dodging',
      line: touchLine(`Press ${keycap('Q', 'green')} to dash — hold ${keycap('A')} or ${keycap('D')} to dodge sideways`, 'Tap DASH — push the stick sideways to dodge'),
      progress: () => stats.dashes,
    },
    {
      title: 'Napalm',
      line: touchLine(`Press ${keycap('2')}, put the red circle on a target and click`, 'Tap Napalm, aim the red circle, tap FIRE'),
      progress: () => stats.napalm,
    },
    {
      title: 'Speed',
      line: touchLine(`Press ${keycap('3')} for a Speed boost`, 'Tap Speed for a boost'),
      progress: () => stats.boosts,
    },
  ]

  let index = -1
  let doneT = 0
  let active = false

  function enter(i) {
    index = i
    doneT = 0
    steps[i]?.enter?.()
  }

  return {
    stats,
    get active() {
      return active
    },
    start() {
      active = true
      for (const k of Object.keys(stats)) stats[k] = 0
      enter(0)
    },
    finish() {
      active = false
      hud.tutorial(null)
      clearTargets()
      onDone?.()
    },
    update(dt) {
      // Knocked-down targets sink away after a while.
      for (let i = targets.length - 1; i >= 0; i--) {
        const t = targets[i]
        if (!t.hit) continue
        t.fade -= dt
        if (t.fade < 1) t.g.scale.setScalar(Math.max(0.01, t.fade))
        if (t.fade <= 0) {
          removeTarget(t)
          targets.splice(i, 1)
        }
      }
      if (!active) return
      const s = steps[index]
      if (!s) {
        this.finish()
        return
      }
      const p = Math.min(1, Math.max(0, s.progress()))
      if (p >= 1 && doneT === 0) {
        doneT = 0.0001
        audio.chime(index === steps.length - 1)
      }
      if (doneT > 0) {
        doneT += dt
        if (doneT > 1.4) {
          if (index + 1 >= steps.length) this.finish()
          else enter(index + 1)
          return
        }
      }
      hud.tutorial({ title: s.title, line: s.line().replace('{h}', String(stats.hits)), progress: p, done: p >= 1, skippable: true })
    },
  }
}
