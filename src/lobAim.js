// Aiming preview for lobbed weapons (Napalm): a dotted red arc out of the launcher
// and a red landing circle sized to the fire spread. It traces the exact launch
// velocity the shot will use (tank.js lobVelocity), sweeping a ray per segment, so
// the circle sits where the round will really land, walls and ramps included.
// Two draw calls (instanced dots + the circle), no per-frame allocation.
import { AdditiveBlending, CanvasTexture, CircleGeometry, Color, DoubleSide, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Quaternion, SphereGeometry, SRGBColorSpace, Vector3 } from 'three'
import { raycast } from './physics.js'
import { lobVelocity } from './tank.js'

const DOTS = 22
const STEP = 0.045 // s per trace segment

function paintTarget(size = 256) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const ctx = c.getContext('2d')
  const m = size / 2
  const g = ctx.createRadialGradient(m, m, 0, m, m, m)
  g.addColorStop(0, 'rgba(255,70,60,0.55)')
  g.addColorStop(0.8, 'rgba(255,60,50,0.42)')
  g.addColorStop(0.93, 'rgba(255,90,80,0.75)')
  g.addColorStop(1, 'rgba(255,90,80,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  return t
}

export function createLobAim(scene) {
  const dotMat = new MeshBasicMaterial({ color: new Color('#ff3b30'), transparent: true, opacity: 0.95, depthWrite: false })
  const dots = new InstancedMesh(new SphereGeometry(0.13, 8, 6), dotMat, DOTS)
  dots.frustumCulled = false
  dots.renderOrder = 5
  const disc = new Mesh(
    new CircleGeometry(1, 48),
    new MeshBasicMaterial({ map: paintTarget(), transparent: true, depthWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
  )
  disc.renderOrder = 4
  const glow = new Mesh(new CircleGeometry(1, 32), new MeshBasicMaterial({ color: '#ff5040', transparent: true, opacity: 0.18, blending: AdditiveBlending, depthWrite: false, side: DoubleSide }))
  disc.add(glow)
  glow.position.z = 0.01
  dots.visible = disc.visible = false
  scene.add(dots, disc)

  const pos = new Vector3()
  const dir = new Vector3()
  const vel = new Vector3()
  const pts = []
  for (let i = 0; i < 200; i++) pts.push(new Vector3())
  const m = new Matrix4()
  const q = new Quaternion()
  const one = new Vector3(1, 1, 1)
  const zAxis = new Vector3(0, 0, 1)
  const n = new Vector3()
  const s = new Vector3()
  let pulse = 0

  return {
    // tank: the player's tank; show: a lobbed weapon selected and alive.
    update(dt, tank, show) {
      const spec = tank.weaponSpec(tank.weapon)
      if (!show) {
        dots.visible = disc.visible = false
        return
      }
      pulse += dt
      tank.muzzle(pos, dir)
      lobVelocity(pos, tank.lobTarget, spec, vel)
      // Trace the arc to its first hit.
      let count = 0
      pts[count++].copy(pos)
      let hitN = null
      for (let i = 0; i < 199; i++) {
        const vx = vel.x
        const vy = vel.y - spec.gravity * STEP * 0.5
        const vz = vel.z
        const len = Math.hypot(vx, vy, vz)
        const hit = raycast(pos.x, pos.y, pos.z, vx / len, vy / len, vz / len, len * STEP, undefined, tank.body)
        if (hit) {
          pos.set(pos.x + (vx / len) * hit.toi, pos.y + (vy / len) * hit.toi, pos.z + (vz / len) * hit.toi)
          pts[count++].copy(pos)
          hitN = hit.normal
          break
        }
        pos.x += vx * STEP
        pos.y += vy * STEP
        pos.z += vz * STEP
        vel.y -= spec.gravity * STEP
        pts[count++].copy(pos)
        if (pos.y < -5) break
      }
      // Dots evenly along the traced points (skipping the first bit inside the launcher's flash).
      const loaded = tank.ammo[tank.weapon] > 0
      dotMat.opacity = loaded ? 0.95 : 0.35
      const first = 3
      const usable = Math.max(1, count - first)
      for (let i = 0; i < DOTS; i++) {
        const f = (i + ((pulse * 2) % 1)) / DOTS // dots drift along the arc toward the target
        const k = first + Math.min(usable - 1, Math.floor(f * usable))
        const sc = 0.75 + 0.5 * (i / DOTS)
        s.setScalar(sc)
        m.compose(pts[k], q.identity(), s)
        dots.setMatrixAt(i, m)
      }
      dots.instanceMatrix.needsUpdate = true
      dots.visible = true
      // Landing circle on the surface it hits.
      const last = pts[count - 1]
      n.set(hitN ? hitN.x : 0, hitN ? hitN.y : 1, hitN ? hitN.z : 0)
      disc.position.copy(last).addScaledVector(n, 0.05)
      disc.quaternion.setFromUnitVectors(zAxis, n)
      const r = spec.spread + spec.puddleRadius * 0.6
      const breathe = 1 + Math.sin(pulse * 5) * 0.03
      disc.scale.copy(one).multiplyScalar(r * breathe)
      disc.material.opacity = loaded ? 1 : 0.45
      glow.material.opacity = loaded ? 0.12 + Math.sin(pulse * 5) * 0.06 : 0.04
      disc.visible = true
    },
  }
}
