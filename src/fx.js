// Visual effects, built for phones: every family is one pooled draw call.
//  - Particles: two Points systems (alpha-blended smoke/dust, additive fire/sparks)
//    with a small shader for per-particle size, rotation, colour ramp and fade.
//  - Debris: Rapier rigid bodies (they bounce off ramps and walls for real),
//    drawn by two InstancedMeshes (glowing embers that cool, dark chunks).
//  - Scorch decals and track prints: InstancedMesh ring buffers.
//  - Shockwave rings and one shared flash light (always in the scene, so
//    flashing it never triggers a shader recompile).
// Composite effects (explosion, muzzle blast, napalm fire, landing dust...) are
// recipes over these, at the bottom.
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  NormalBlending,
  Object3D,
  PlaneGeometry,
  PointLight,
  Points,
  Quaternion,
  ShaderMaterial,
  TetrahedronGeometry,
  BoxGeometry,
  Vector3,
} from 'three'
import { FX } from './config.js'
import { quality } from './perf.js'
import { DEBRIS_GROUPS, RAPIER, world } from './physics.js'
import { paintGlow, paintPuff, paintRing, paintScorch, paintTrackPrint, tex } from './gameTextures.js'

const rand = Math.random
const lerp = (a, b, t) => a + (b - a) * t

// --- Particle system ------------------------------------------------------------------
const VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute float aAngle;
  attribute vec3 aColor;
  uniform float uScale;
  uniform float uMaxSize;
  varying float vAlpha;
  varying float vAngle;
  varying vec3 vColor;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = min(uMaxSize, aSize * uScale / max(0.1, -mv.z)); // capped: huge sprites near the lens cost fill rate
    vAlpha = aAlpha;
    vAngle = aAngle;
    vColor = aColor;
  }`
const FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uAdditive;
  varying float vAlpha;
  varying float vAngle;
  varying vec3 vColor;
  void main() {
    if (vAlpha <= 0.002) discard;
    vec2 p = gl_PointCoord - 0.5;
    float c = cos(vAngle), s = sin(vAngle);
    p = vec2(c * p.x - s * p.y, s * p.x + c * p.y) + 0.5;
    vec4 t = texture2D(uMap, p);
    float a = t.a * vAlpha;
    if (uAdditive > 0.5) gl_FragColor = vec4(vColor * t.rgb * a, 1.0);
    else gl_FragColor = vec4(vColor * t.rgb, a);
  }`

class ParticleSystem {
  constructor(scene, max, map, additive) {
    this.max = max
    this.pos = new Float32Array(max * 3)
    this.col = new Float32Array(max * 3)
    this.size = new Float32Array(max)
    this.alpha = new Float32Array(max)
    this.angle = new Float32Array(max)
    // CPU-only state.
    this.vel = new Float32Array(max * 3)
    this.life = new Float32Array(max) // seconds left; <= 0 = dead
    this.maxLife = new Float32Array(max)
    this.s0 = new Float32Array(max)
    this.s1 = new Float32Array(max)
    this.a0 = new Float32Array(max)
    this.c0 = new Float32Array(max * 3)
    this.c1 = new Float32Array(max * 3)
    this.drag = new Float32Array(max)
    this.lift = new Float32Array(max)
    this.spin = new Float32Array(max)
    this.cursor = 0
    this.live = 0
    this.thin = 0 // perf.js particle budget: share of spawns kept, spread evenly
    const g = new BufferGeometry()
    const attr = (arr, n) => new BufferAttribute(arr, n).setUsage(DynamicDrawUsage)
    g.setAttribute('position', attr(this.pos, 3))
    g.setAttribute('aColor', attr(this.col, 3))
    g.setAttribute('aSize', attr(this.size, 1))
    g.setAttribute('aAlpha', attr(this.alpha, 1))
    g.setAttribute('aAngle', attr(this.angle, 1))
    this.geo = g
    this.material = new ShaderMaterial({
      uniforms: { uMap: { value: map }, uScale: { value: 400 }, uMaxSize: { value: 256 }, uAdditive: { value: additive ? 1 : 0 } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: additive ? AdditiveBlending : NormalBlending,
    })
    this.points = new Points(g, this.material)
    this.points.frustumCulled = false
    this.points.renderOrder = additive ? 3 : 2
    scene.add(this.points)
  }

  // o: { life, size0, size1, alpha, color0 [r,g,b], color1, drag, lift, spin }
  spawn(x, y, z, vx, vy, vz, o) {
    if (quality.particles < 1) {
      this.thin += quality.particles
      if (this.thin < 1) return
      this.thin -= 1
    }
    const i = this.cursor
    this.cursor = (this.cursor + 1) % this.max
    const i3 = i * 3
    this.pos[i3] = x
    this.pos[i3 + 1] = y
    this.pos[i3 + 2] = z
    this.vel[i3] = vx
    this.vel[i3 + 1] = vy
    this.vel[i3 + 2] = vz
    this.life[i] = this.maxLife[i] = o.life
    this.s0[i] = o.size0
    this.s1[i] = o.size1
    this.a0[i] = o.alpha ?? 1
    const c0 = o.color0
    const c1 = o.color1 ?? c0
    this.c0[i3] = c0[0]
    this.c0[i3 + 1] = c0[1]
    this.c0[i3 + 2] = c0[2]
    this.c1[i3] = c1[0]
    this.c1[i3 + 1] = c1[1]
    this.c1[i3 + 2] = c1[2]
    this.drag[i] = o.drag ?? 1
    this.lift[i] = o.lift ?? 0
    this.spin[i] = (rand() - 0.5) * (o.spin ?? 1.5)
    this.angle[i] = rand() * Math.PI * 2
    this.size[i] = o.size0
    this.alpha[i] = 0
  }

  update(dt) {
    let live = 0
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) {
        if (this.alpha[i] !== 0) {
          this.alpha[i] = 0
          this.size[i] = 0
        }
        continue
      }
      live++
      this.life[i] -= dt
      const t = 1 - Math.max(0, this.life[i]) / this.maxLife[i] // 0 -> 1 over the life
      const i3 = i * 3
      const d = Math.exp(-this.drag[i] * dt)
      this.vel[i3] *= d
      this.vel[i3 + 1] = this.vel[i3 + 1] * d + this.lift[i] * dt
      this.vel[i3 + 2] *= d
      this.pos[i3] += this.vel[i3] * dt
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt
      // Ease-out growth, quick fade-in, long fade-out.
      const grow = 1 - (1 - t) * (1 - t)
      this.size[i] = lerp(this.s0[i], this.s1[i], grow)
      const fadeIn = Math.min(1, t / 0.08)
      this.alpha[i] = this.a0[i] * fadeIn * Math.pow(1 - t, 1.3)
      this.angle[i] += this.spin[i] * dt
      this.col[i3] = lerp(this.c0[i3], this.c1[i3], t)
      this.col[i3 + 1] = lerp(this.c0[i3 + 1], this.c1[i3 + 1], t)
      this.col[i3 + 2] = lerp(this.c0[i3 + 2], this.c1[i3 + 2], t)
    }
    this.live = live
    if (live === 0 && this.points.visible === false) return
    this.points.visible = live > 0
    const a = this.geo.attributes
    a.position.needsUpdate = a.aColor.needsUpdate = a.aSize.needsUpdate = a.aAlpha.needsUpdate = a.aAngle.needsUpdate = true
  }
}

// --- Debris: real rigid bodies, instanced drawing ------------------------------------------
class DebrisPool {
  constructor(scene, max) {
    this.max = max
    this.items = []
    const emberGeo = new TetrahedronGeometry(0.22)
    const chunkGeo = new BoxGeometry(0.32, 0.18, 0.26)
    this.embers = new InstancedMesh(emberGeo, new MeshBasicMaterial({ color: '#ffffff', toneMapped: false }), max)
    this.chunks = new InstancedMesh(chunkGeo, new MeshLambertMaterial({ color: '#ffffff' }), max)
    for (const m of [this.embers, this.chunks]) {
      m.instanceMatrix.setUsage(DynamicDrawUsage)
      m.instanceColor = new InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(DynamicDrawUsage)
      m.count = 0
      m.frustumCulled = false
      scene.add(m)
    }
    this.chunks.castShadow = true
    this.m = new Matrix4()
    this.q = new Quaternion()
    this.p = new Vector3()
    this.s = new Vector3()
    this.c = new Color()
    this.cursor = 0
  }

  init() {
    for (let i = 0; i < this.max; i++) {
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, -100 - i, 0).setCcdEnabled(true).setLinearDamping(0.15).setAngularDamping(0.3))
      world.createCollider(RAPIER.ColliderDesc.cuboid(0.13, 0.09, 0.12).setDensity(2).setRestitution(0.35).setFriction(0.7).setCollisionGroups(DEBRIS_GROUPS), body)
      body.setEnabled(false)
      this.items.push({ body, life: 0, maxLife: 1, ember: true, color: new Color(), smoke: 0 })
    }
  }

  spawn(x, y, z, vx, vy, vz, ember, color) {
    if (!this.items.length) return
    // Debris are physics bodies (CPU): thinned by the same budget.
    if (quality.particles < 1) {
      this.thin = (this.thin ?? 0) + quality.particles
      if (this.thin < 1) return
      this.thin -= 1
    }
    const it = this.items[this.cursor]
    this.cursor = (this.cursor + 1) % this.max
    const b = it.body
    b.setEnabled(true)
    b.setTranslation({ x, y, z }, true)
    b.setRotation(this.q.random(), true)
    b.setLinvel({ x: vx, y: vy, z: vz }, true)
    b.setAngvel({ x: (rand() - 0.5) * 24, y: (rand() - 0.5) * 24, z: (rand() - 0.5) * 24 }, true)
    it.life = it.maxLife = 3.5 + rand() * 2.5
    it.ember = ember
    it.color.set(color)
    it.smoke = 0
  }

  update(dt, smoke) {
    let ne = 0
    let nc = 0
    for (const it of this.items) {
      if (it.life <= 0) continue
      it.life -= dt
      const b = it.body
      if (it.life <= 0) {
        b.setEnabled(false)
        continue
      }
      const t = b.translation()
      const r = b.rotation()
      const age = it.maxLife - it.life
      const shrink = Math.min(1, it.life / 0.6)
      this.p.set(t.x, t.y, t.z)
      this.q.set(r.x, r.y, r.z, r.w)
      this.s.setScalar(shrink)
      this.m.compose(this.p, this.q, this.s)
      if (it.ember) {
        // White-hot -> orange -> cooling charcoal.
        const k = Math.min(1, age / 1.6)
        this.c.setRGB(lerp(4, 0.12, k), lerp(1.6, 0.1, k), lerp(0.4, 0.09, k))
        this.embers.setMatrixAt(ne, this.m)
        this.embers.setColorAt(ne, this.c)
        ne++
        // Embers trail a wisp of smoke while hot.
        it.smoke -= dt
        if (k < 0.8 && it.smoke <= 0) {
          it.smoke = 0.06
          smoke.spawn(t.x, t.y, t.z, 0, 0.4, 0, { life: 0.9, size0: 0.35, size1: 1.1, alpha: 0.5 * (1 - k), color0: [0.15, 0.13, 0.12], color1: [0.35, 0.33, 0.32], drag: 1, lift: 0.6 })
        }
      } else {
        this.chunks.setMatrixAt(nc, this.m)
        this.chunks.setColorAt(nc, it.color)
        nc++
      }
    }
    this.embers.count = ne
    this.chunks.count = nc
    this.embers.instanceMatrix.needsUpdate = this.embers.instanceColor.needsUpdate = ne > 0
    this.chunks.instanceMatrix.needsUpdate = this.chunks.instanceColor.needsUpdate = nc > 0
  }
}

// --- Decals (scorch marks, track prints) -------------------------------------------------
class DecalRing {
  constructor(scene, max, map, size, opacity, renderOrder) {
    this.max = max
    this.mesh = new InstancedMesh(
      new PlaneGeometry(size[0], size[1]),
      new MeshBasicMaterial({ map, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: DoubleSide }),
      max,
    )
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    this.mesh.count = 0
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = renderOrder
    scene.add(this.mesh)
    this.cursor = 0
    this.m = new Matrix4()
    this.q = new Quaternion()
    this.q2 = new Quaternion()
    this.p = new Vector3()
    this.s = new Vector3()
    this.n = new Vector3()
    this.z = new Vector3(0, 0, 1)
  }

  // Lays a quad flat on a surface with normal (nx, ny, nz), turned by `spin` about it.
  add(x, y, z, nx, ny, nz, spin, scale = 1) {
    this.n.set(nx, ny, nz).normalize()
    this.q.setFromUnitVectors(this.z, this.n)
    this.q2.setFromAxisAngle(this.z, spin)
    this.q.multiply(this.q2)
    this.p.set(x + nx * 0.03, y + ny * 0.03, z + nz * 0.03)
    this.s.setScalar(scale)
    this.m.compose(this.p, this.q, this.s)
    this.mesh.setMatrixAt(this.cursor, this.m)
    this.cursor = (this.cursor + 1) % this.max
    this.mesh.count = Math.min(this.max, this.mesh.count + 1)
    this.mesh.instanceMatrix.needsUpdate = true
  }
}

// Top-tier (Mk V) napalm and afterburner flame: HDR blue in, deep blue out.
const BLUE0 = [0.6, 1.6, 3.6]
const BLUE1 = [0.1, 0.3, 1.6]

// --- The effects facade ------------------------------------------------------------------------
export function createFx(scene, preset) {
  const k = preset.particles ?? 1
  const q = Math.max(0.45, Math.min(1, k)) // spawn-count scale for the damage effects
  const smoke = new ParticleSystem(scene, Math.round(FX.maxSmoke * k), tex(paintPuff(64)), false)
  const fire = new ParticleSystem(scene, Math.round(FX.maxFire * k), tex(paintGlow(64)), true)
  const debris = new DebrisPool(scene, FX.maxDebris)
  const scorch = new DecalRing(scene, FX.maxScorch, tex(paintScorch(128)), [1, 1], 0.9, 1)
  const prints = new DecalRing(scene, FX.maxTrackMarks, tex(paintTrackPrint(32, 64)), [0.62, 0.6], 0.5, 0)

  // Shockwave rings.
  const ringTex = tex(paintRing(128))
  const rings = []
  for (let i = 0; i < 6; i++) {
    const m = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: ringTex, transparent: true, depthWrite: false, blending: AdditiveBlending, color: new Color(1.4, 1.1, 0.8), side: DoubleSide }))
    m.visible = false
    m.renderOrder = 4
    scene.add(m)
    rings.push({ mesh: m, t: 0, dur: 0.4, size: 10 })
  }
  let ringCursor = 0

  // One flash light, always present (no shader recompiles).
  const light = new PointLight('#ffb35a', 0, 30, 1.6)
  light.position.set(0, -50, 0)
  scene.add(light)
  let lightLevel = 0

  let shake = () => {}
  const camPos = new Vector3()

  const up = new Vector3(0, 1, 0)
  const tmp = new Vector3()

  function flashLight(x, y, z, intensity) {
    light.position.set(x, y, z)
    lightLevel = Math.max(lightLevel, intensity)
  }

  function ring(x, y, z, nx, ny, nz, size, dur) {
    const r = rings[ringCursor]
    ringCursor = (ringCursor + 1) % rings.length
    r.mesh.position.set(x + nx * 0.08, y + ny * 0.08, z + nz * 0.08)
    r.mesh.quaternion.setFromUnitVectors(tmp.set(0, 0, 1), up.set(nx, ny, nz).normalize())
    r.t = 0
    r.dur = dur
    r.size = size
    r.mesh.visible = true
  }

  // Shake scaled by distance from the camera.
  function shakeAt(x, y, z, amount, radius) {
    const d = camPos.distanceTo(tmp.set(x, y, z))
    const f = Math.max(0, 1 - d / radius)
    if (f > 0) shake(amount * f * f)
  }

  const api = {
    smoke,
    fire,
    init() {
      debris.init()
    },
    setShake(fn) {
      shake = fn
    },
    setCamera(p) {
      camPos.copy(p)
    },
    update(dt, camera, viewportHeight) {
      const scale = camera.projectionMatrix.elements[5] * viewportHeight * 0.5
      smoke.material.uniforms.uScale.value = scale
      fire.material.uniforms.uScale.value = scale
      // Overdraw guard: no sprite taller than a fraction of the screen (in device px).
      const maxSize = viewportHeight * (preset.particles < 0.7 ? 0.3 : 0.45) * quality.overdraw
      smoke.material.uniforms.uMaxSize.value = maxSize
      fire.material.uniforms.uMaxSize.value = maxSize
      smoke.update(dt)
      fire.update(dt)
      debris.update(dt, smoke)
      for (const r of rings) {
        if (!r.mesh.visible) continue
        r.t += dt
        const t = r.t / r.dur
        if (t >= 1) {
          r.mesh.visible = false
          continue
        }
        const s = r.size * (0.15 + 0.85 * (1 - (1 - t) * (1 - t)))
        r.mesh.scale.set(s, s, s)
        r.mesh.material.opacity = (1 - t) * 0.9
      }
      if (lightLevel > 0) {
        lightLevel = Math.max(0, lightLevel - dt * lightLevel * 9 - dt * 4)
        light.intensity = lightLevel
      }
    },

    // A cannon shell detonating. n = surface normal at the hit.
    explosion(x, y, z, nx = 0, ny = 1, nz = 0, scale = 1, hullColor = null) {
      const s = scale
      // Fireball: a fast-expanding bloom of hot cores.
      for (let i = 0; i < 20 * s; i++) {
        const sp = 4 + rand() * 8
        const dx = rand() - 0.5
        const dy = rand() * 0.8
        const dz = rand() - 0.5
        fire.spawn(x + nx * 0.4, y + ny * 0.4, z + nz * 0.4, (dx + nx * 0.6) * sp, (dy + ny * 0.6) * sp, (dz + nz * 0.6) * sp, {
          life: 0.3 + rand() * 0.35,
          size0: 1.8 * s,
          size1: (4.4 + rand() * 2.4) * s,
          alpha: 0.75,
          color0: [2.2, 1.25, 0.5],
          color1: [1.2, 0.28, 0.04],
          drag: 5,
          lift: 3,
          spin: 2,
        })
      }
      // Thick black smoke column that keeps rolling upward.
      for (let i = 0; i < 26 * s; i++) {
        const sp = 1.5 + rand() * 5
        const dx = rand() - 0.5
        const dz = rand() - 0.5
        smoke.spawn(x + nx * 0.6 + dx, y + ny * 0.6 + rand() * 0.6, z + nz * 0.6 + dz, (dx + nx * 0.5) * sp, (rand() * 0.9 + ny * 0.5) * sp, (dz + nz * 0.5) * sp, {
          life: 1.6 + rand() * 1.8,
          size0: 2.2 * s,
          size1: (6 + rand() * 3.5) * s,
          alpha: 1,
          color0: [0.05, 0.045, 0.045],
          color1: [0.26, 0.25, 0.25],
          drag: 2.6,
          lift: 1.6,
          spin: 0.8,
        })
      }
      // Sparks with gravity.
      for (let i = 0; i < 16 * s; i++) {
        const sp = 8 + rand() * 14
        fire.spawn(x, y + 0.3, z, (rand() - 0.5) * sp + nx * 6, rand() * sp * 0.8 + ny * 4, (rand() - 0.5) * sp + nz * 6, {
          life: 0.4 + rand() * 0.5,
          size0: 0.35,
          size1: 0.12,
          alpha: 1,
          color0: [3, 1.8, 0.6],
          color1: [1.5, 0.3, 0],
          drag: 1.2,
          lift: -18,
        })
      }
      // Glowing shards and a few dark chunks: real bodies that bounce.
      const shards = Math.round(6 * s)
      for (let i = 0; i < shards; i++) {
        const sp = 5 + rand() * 9
        debris.spawn(x + nx * 0.5, y + ny * 0.5 + 0.2, z + nz * 0.5, (rand() - 0.5) * sp + nx * 4, 4 + rand() * sp * 0.9 + ny * 3, (rand() - 0.5) * sp + nz * 4, i % 3 !== 0, hullColor ?? '#3b3632')
      }
      // Dust kicked off the ground.
      if (ny > 0.6) {
        for (let i = 0; i < 10 * s; i++) {
          const a = rand() * Math.PI * 2
          const sp = 6 + rand() * 5
          smoke.spawn(x + Math.cos(a), y + 0.2, z + Math.sin(a), Math.cos(a) * sp, 0.6 + rand(), Math.sin(a) * sp, {
            life: 1 + rand() * 0.8,
            size0: 1,
            size1: 3.4 * s,
            alpha: 0.35,
            color0: [0.72, 0.66, 0.58],
            color1: [0.85, 0.8, 0.74],
            drag: 3.2,
            lift: 0.4,
          })
        }
        scorch.add(x, y, z, nx, ny, nz, rand() * Math.PI * 2, (3.2 + rand()) * s)
      } else {
        scorch.add(x, y, z, nx, ny, nz, rand() * Math.PI * 2, 2.6 * s)
      }
      ring(x, y, z, nx, ny, nz, 10 * s, 0.35)
      flashLight(x + nx, y + ny + 0.5, z + nz, 60 * s)
      shakeAt(x, y, z, 0.7 * s, 45)
    },

    // Muzzle blast: flash light, forward fire tongue, side jets from the muzzle brake, a
    // smoke ring and ground dust under a low barrel.
    muzzleBlast(x, y, z, dx, dy, dz, rx, rz, carry, groundY = null) {
      flashLight(x + dx, y + dy, z + dz, 35)
      for (let i = 0; i < 8; i++) {
        const sp = 10 + rand() * 12
        fire.spawn(x, y, z, dx * sp + carry.x, dy * sp + carry.y, dz * sp + carry.z, { life: 0.12 + rand() * 0.08, size0: 1.2, size1: 2.4, alpha: 1, color0: [3, 2.2, 1.2], color1: [1.5, 0.5, 0.1], drag: 9 })
      }
      for (const side of [-1, 1]) {
        for (let i = 0; i < 5; i++) {
          const sp = 6 + rand() * 6
          smoke.spawn(x, y, z, (rx * side + dx * 0.25) * sp + carry.x, (rand() * 0.3) * sp + carry.y, (rz * side + dz * 0.25) * sp + carry.z, { life: 0.9 + rand() * 0.6, size0: 0.6, size1: 2.4, alpha: 0.55, color0: [0.55, 0.53, 0.5], color1: [0.78, 0.76, 0.74], drag: 4, lift: 0.5 })
        }
      }
      for (let i = 0; i < 10; i++) {
        const sp = 3 + rand() * 6
        smoke.spawn(x + dx * 0.5, y + dy * 0.5, z + dz * 0.5, dx * sp + (rand() - 0.5) * 2 + carry.x, dy * sp + (rand() - 0.5) * 2, dz * sp + (rand() - 0.5) * 2 + carry.z, { life: 1.1 + rand() * 0.8, size0: 0.8, size1: 3, alpha: 0.45, color0: [0.6, 0.58, 0.55], color1: [0.82, 0.8, 0.78], drag: 3, lift: 0.4 })
      }
      if (groundY !== null && y - groundY < 2.4) {
        for (let i = 0; i < 10; i++) {
          const a = rand() * Math.PI * 2
          const sp = 4 + rand() * 4
          smoke.spawn(x + dx * 1.5, groundY + 0.2, z + dz * 1.5, Math.cos(a) * sp + dx * 4, 0.5, Math.sin(a) * sp + dz * 4, { life: 0.8 + rand() * 0.5, size0: 0.8, size1: 2.6, alpha: 0.4, color0: [0.75, 0.7, 0.62], color1: [0.86, 0.82, 0.76], drag: 3.5 })
        }
      }
    },

    // Shell tracer glow + light smoke trail, once per tick per shell.
    // blue: a top-tier (Mk V) napalm round.
    shellTrail(x, y, z, napalm, blue = false) {
      if (napalm) {
        fire.spawn(x, y, z, (rand() - 0.5) * 0.6, (rand() - 0.5) * 0.6, (rand() - 0.5) * 0.6, { life: 0.25, size0: 0.9, size1: 0.3, alpha: 0.9, color0: blue ? BLUE0 : [3, 1.3, 0.3], color1: blue ? BLUE1 : [1.2, 0.2, 0], drag: 2 })
        smoke.spawn(x, y, z, 0, 0.3, 0, { life: 0.8, size0: 0.4, size1: 1.4, alpha: 0.5, color0: [0.12, 0.1, 0.1], color1: [0.3, 0.3, 0.3], drag: 1, lift: 0.8 })
      } else {
        smoke.spawn(x, y, z, 0, 0.2, 0, { life: 0.5, size0: 0.25, size1: 0.8, alpha: 0.35, color0: [0.85, 0.83, 0.8], color1: [0.9, 0.9, 0.9], drag: 2 })
      }
    },

    // Rocket / missile exhaust, once per tick: a hot spark, and a smoke puff every other call.
    rocketTrail(x, y, z, smokeToo) {
      fire.spawn(x, y, z, (rand() - 0.5) * 0.4, (rand() - 0.5) * 0.4, (rand() - 0.5) * 0.4, { life: 0.18, size0: 0.7, size1: 0.2, alpha: 1, color0: [3.2, 1.8, 0.5], color1: [1.4, 0.3, 0.05], drag: 2 })
      if (smokeToo) smoke.spawn(x, y, z, 0, 0.3, 0, { life: 1.1, size0: 0.4, size1: 1.6, alpha: 0.4, color0: [0.75, 0.73, 0.7], color1: [0.85, 0.85, 0.85], drag: 1.5, lift: 0.4 })
    },

    // Napalm splash: a whoomph of flame and burning droplets.
    napalmBurst(x, y, z, blue = false) {
      for (let i = 0; i < 26; i++) {
        const sp = 3 + rand() * 9
        const a = rand() * Math.PI * 2
        fire.spawn(x, y + 0.4, z, Math.cos(a) * sp, 2 + rand() * 6, Math.sin(a) * sp, { life: 0.5 + rand() * 0.5, size0: 1.4, size1: 3.4, alpha: 1, color0: blue ? BLUE0 : [3, 1.6, 0.35], color1: blue ? BLUE1 : [1.6, 0.25, 0.02], drag: 3, lift: 3 })
      }
      for (let i = 0; i < 14; i++) {
        const sp = 2 + rand() * 4
        smoke.spawn(x + (rand() - 0.5) * 2, y + 0.8, z + (rand() - 0.5) * 2, (rand() - 0.5) * sp, 2 + rand() * 3, (rand() - 0.5) * sp, { life: 2 + rand(), size0: 2, size1: 5.5, alpha: 0.7, color0: [0.1, 0.08, 0.07], color1: [0.3, 0.28, 0.27], drag: 1.6, lift: 1.5 })
      }
      flashLight(x, y + 1, z, 45)
      ring(x, y, z, 0, 1, 0, 9, 0.4)
      shakeAt(x, y, z, 0.35, 35)
    },

    // One tick of a burning pool (call often; cheap).
    burn(x, y, z, radius, intensity = 1, blue = false) {
      const a = rand() * Math.PI * 2
      const r = Math.sqrt(rand()) * radius
      const px = x + Math.cos(a) * r
      const pz = z + Math.sin(a) * r
      fire.spawn(px, y + 0.15, pz, (rand() - 0.5) * 0.6, 1.5 + rand() * 2, (rand() - 0.5) * 0.6, { life: 0.45 + rand() * 0.45, size0: 1.3 * intensity, size1: 0.4, alpha: 0.95, color0: blue ? BLUE0 : [3, 1.5, 0.3], color1: blue ? BLUE1 : [1.4, 0.18, 0.02], drag: 1, lift: 2.5, spin: 3 })
      if (rand() < 0.25 * intensity) {
        smoke.spawn(px, y + 1.2, pz, (rand() - 0.5) * 0.5, 1.5, (rand() - 0.5) * 0.5, { life: 1.6 + rand(), size0: 1.2, size1: 4, alpha: 0.55, color0: [0.1, 0.09, 0.08], color1: [0.32, 0.3, 0.3], drag: 0.8, lift: 1.2 })
      }
    },

    // An upgrade bolted on (hub shop): sparks in the stall's colour. big = a new Mk tier:
    // a fountain of sparks, a shockwave ring on the ground and a flash.
    upgradeBurst(x, y, z, color = [3, 2.2, 0.8], big = false) {
      const n = big ? 70 : 22
      for (let i = 0; i < n; i++) {
        const a = rand() * Math.PI * 2
        const sp = (big ? 4 : 2.5) + rand() * (big ? 8 : 4)
        fire.spawn(x + (rand() - 0.5) * 2.5, y + rand() * 1.2, z + (rand() - 0.5) * 3.5, Math.cos(a) * sp, (big ? 6 : 3) + rand() * (big ? 9 : 4), Math.sin(a) * sp, { life: 0.5 + rand() * 0.6, size0: big ? 0.7 : 0.5, size1: 0.1, alpha: 1, color0: color, color1: [color[0] * 0.4, color[1] * 0.4, color[2] * 0.4], drag: 1.6, lift: -6 })
      }
      if (big) {
        ring(x, y - 0.8, z, 0, 1, 0, 14, 0.55)
        flashLight(x, y + 2, z, 40)
      }
    },

    // A burning wreck or a damaged tank: smoke and a little flame from a point.
    wreckSmoke(x, y, z, heavy) {
      smoke.spawn(x + (rand() - 0.5) * 0.8, y, z + (rand() - 0.5) * 0.8, (rand() - 0.5) * 0.6, 2 + rand(), (rand() - 0.5) * 0.6, { life: 2.2 + rand() * 1.2, size0: 1, size1: heavy ? 4.5 : 2.6, alpha: heavy ? 0.75 : 0.45, color0: [0.07, 0.06, 0.06], color1: [0.3, 0.29, 0.29], drag: 0.6, lift: 1 })
      if (heavy && rand() < 0.6) fire.spawn(x + (rand() - 0.5), y, z + (rand() - 0.5), 0, 2, 0, { life: 0.4 + rand() * 0.3, size0: 1.5, size1: 0.5, alpha: 0.9, color0: [3, 1.4, 0.3], color1: [1.2, 0.15, 0], drag: 1, lift: 2 })
    },

    // Dust thrown up behind a moving track.
    trackDust(x, y, z, vx, vz, amount) {
      smoke.spawn(x, y + 0.15, z, vx * 0.25 + (rand() - 0.5), 0.5 + rand() * 0.8, vz * 0.25 + (rand() - 0.5), { life: 0.9 + rand() * 0.6, size0: 0.6, size1: 1.6 + amount * 1.6, alpha: 0.18 + amount * 0.22, color0: [0.78, 0.72, 0.64], color1: [0.86, 0.82, 0.76], drag: 2.2, lift: 0.3 })
    },

    // A hard landing: a ring of dust round the tank.
    landingDust(x, y, z, strength) {
      const n = Math.round(10 + strength * 14)
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + rand() * 0.3
        const sp = 4 + strength * 6 + rand() * 2
        smoke.spawn(x + Math.cos(a) * 2, y + 0.2, z + Math.sin(a) * 2, Math.cos(a) * sp, 0.4 + rand() * 0.6, Math.sin(a) * sp, { life: 0.9 + rand() * 0.6, size0: 1, size1: 2.8, alpha: 0.4, color0: [0.76, 0.7, 0.62], color1: [0.86, 0.82, 0.76], drag: 3.6 })
      }
      shakeAt(x, y, z, 0.12 + strength * 0.25, 30)
    },

    // Exhaust: grey puffs normally, a jet of flame while boosting. hot (Mk V engine
    // afterburners): a small blue flame even at idle, and a longer blue jet on boost.
    exhaust(x, y, z, dx, dz, boosting, rpm, hot = false) {
      if (boosting) {
        fire.spawn(x, y, z, dx * (hot ? 13 : 9) + (rand() - 0.5), 0.4, dz * (hot ? 13 : 9) + (rand() - 0.5), { life: 0.18 + rand() * 0.1, size0: hot ? 1.2 : 0.9, size1: 0.35, alpha: 1, color0: [1.4, 2, 3.5], color1: hot ? BLUE1 : [2.6, 1, 0.2], drag: 4 })
      } else if (hot && rand() < 0.35 + rpm * 0.5) {
        fire.spawn(x, y, z, dx * 4, 0.2, dz * 4, { life: 0.1 + rand() * 0.06, size0: 0.45, size1: 0.15, alpha: 0.9, color0: BLUE0, color1: BLUE1, drag: 4 })
      }
      if (rand() < 0.4 + rpm * 0.6) {
        smoke.spawn(x, y, z, dx * (1.5 + rpm * 3), 0.8, dz * (1.5 + rpm * 3), { life: 0.8 + rand() * 0.5, size0: 0.3, size1: 1.2, alpha: 0.18 + rpm * 0.2, color0: [0.25, 0.24, 0.24], color1: [0.5, 0.5, 0.5], drag: 2, lift: 0.8 })
      }
    },

    // Dash: a burst of dust and a speed puff.
    dashBurst(x, y, z, dx, dz) {
      for (let i = 0; i < 14; i++) {
        const sp = 3 + rand() * 5
        smoke.spawn(x + (rand() - 0.5) * 3, y + 0.3, z + (rand() - 0.5) * 3, -dx * sp + (rand() - 0.5) * 2, 0.6 + rand(), -dz * sp + (rand() - 0.5) * 2, { life: 0.7 + rand() * 0.4, size0: 0.9, size1: 2.6, alpha: 0.45, color0: [0.78, 0.73, 0.66], color1: [0.88, 0.85, 0.8], drag: 3.5 })
      }
    },

    // Bits of armour flying off a hit tank (hull-coloured chunks).
    armourChips(x, y, z, nx, ny, nz, color) {
      for (let i = 0; i < 3; i++) {
        const sp = 4 + rand() * 5
        debris.spawn(x + nx * 0.3, y + ny * 0.3, z + nz * 0.3, nx * sp + (rand() - 0.5) * 4, 3 + rand() * 4, nz * sp + (rand() - 0.5) * 4, false, color)
      }
    },

    // --- Hit-location damage (damage.js) -------------------------------------------------
    // Counts scale with the preset's particle budget (q), so phones spawn fewer.

    // Hot metal sparks thrown along (dx, dy, dz) with gravity.
    sparks(x, y, z, dx, dy, dz, n, speed, color0 = [3.2, 2.2, 1], color1 = [1.6, 0.4, 0.05]) {
      const c = Math.max(1, Math.round(n * q))
      for (let i = 0; i < c; i++) {
        const sp = speed * (0.4 + rand() * 0.8)
        fire.spawn(x, y, z, (dx + (rand() - 0.5) * 1.1) * sp, (dy + rand() * 0.6) * sp, (dz + (rand() - 0.5) * 1.1) * sp, { life: 0.25 + rand() * 0.35, size0: 0.22, size1: 0.06, alpha: 1, color0, color1, drag: 1.5, lift: -16, spin: 0 })
      }
    },

    // One tumbling piece (a fitting, a wheel, a track link): a real bouncing body.
    chunk(x, y, z, vx, vy, vz, color, ember = false) {
      debris.spawn(x, y, z, vx, vy, vz, ember, color)
    },

    // Ricochet: a fan of white-hot sparks skipping off along the mirrored path, a puff
    // of grey and a hard little flash. (r = unit reflected direction.)
    ricochet(x, y, z, rx, ry, rz) {
      const c = Math.round(26 * q)
      for (let i = 0; i < c; i++) {
        const sp = 14 + rand() * 22
        fire.spawn(x, y, z, (rx + (rand() - 0.5) * 0.45) * sp, (ry + (rand() - 0.3) * 0.45) * sp, (rz + (rand() - 0.5) * 0.45) * sp, { life: 0.18 + rand() * 0.3, size0: 0.3, size1: 0.05, alpha: 1, color0: [4, 3.4, 2.4], color1: [2, 0.7, 0.1], drag: 2.2, lift: -14, spin: 0 })
      }
      for (let i = 0; i < 4; i++) smoke.spawn(x, y, z, rx * 2 + (rand() - 0.5), ry * 2 + 0.5, rz * 2 + (rand() - 0.5), { life: 0.6 + rand() * 0.4, size0: 0.4, size1: 1.6, alpha: 0.4, color0: [0.62, 0.6, 0.58], color1: [0.8, 0.79, 0.77], drag: 3 })
      ring(x, y, z, rx, ry, rz, 2.6, 0.18)
      flashLight(x, y + 0.3, z, 18)
      shakeAt(x, y, z, 0.15, 25)
    },

    // A round punching through armour: molten spall spraying out of the hole, a short
    // jet of flame and smoke, then the zone's own signature:
    //  rear (engine): an oily black gout and a fuel flare; ammo: a fountain of sparks;
    //  tracks: links and grit; turret/mantlet: a ringing shower off the steel.
    penetration(x, y, z, nx, ny, nz, zone) {
      const sc = Math.round(18 * q)
      for (let i = 0; i < sc; i++) {
        const sp = 6 + rand() * 12
        fire.spawn(x, y, z, (nx + (rand() - 0.5) * 1.3) * sp, (ny + rand() * 0.8) * sp, (nz + (rand() - 0.5) * 1.3) * sp, { life: 0.35 + rand() * 0.5, size0: 0.28, size1: 0.08, alpha: 1, color0: [3.4, 2, 0.7], color1: [1.4, 0.25, 0], drag: 1.2, lift: -15, spin: 0 })
      }
      for (let i = 0; i < 5; i++) {
        const sp = 5 + rand() * 6
        fire.spawn(x + nx * 0.2, y + ny * 0.2, z + nz * 0.2, nx * sp, ny * sp + 1, nz * sp, { life: 0.16 + rand() * 0.1, size0: 0.7, size1: 1.5, alpha: 0.9, color0: [3, 1.6, 0.5], color1: [1.3, 0.2, 0], drag: 6 })
      }
      for (let i = 0; i < 4; i++) smoke.spawn(x + nx * 0.4, y + ny * 0.4, z + nz * 0.4, nx * 2 + (rand() - 0.5), 1 + rand(), nz * 2 + (rand() - 0.5), { life: 1.2 + rand() * 0.8, size0: 0.7, size1: 2.6, alpha: 0.55, color0: [0.12, 0.11, 0.1], color1: [0.34, 0.33, 0.32], drag: 1.5, lift: 1 })
      if (zone === 'rear') {
        for (let i = 0; i < Math.round(10 * q); i++) smoke.spawn(x + (rand() - 0.5), y + 0.3, z + (rand() - 0.5), (rand() - 0.5) * 2, 3 + rand() * 3, (rand() - 0.5) * 2, { life: 2 + rand() * 1.4, size0: 1, size1: 4.2, alpha: 0.85, color0: [0.03, 0.03, 0.03], color1: [0.16, 0.15, 0.15], drag: 1.2, lift: 1.6 })
        for (let i = 0; i < 8; i++) fire.spawn(x, y + 0.2, z, (rand() - 0.5) * 3, 3 + rand() * 4, (rand() - 0.5) * 3, { life: 0.4 + rand() * 0.3, size0: 1.2, size1: 2.2, alpha: 0.9, color0: [3, 1.4, 0.3], color1: [1.2, 0.15, 0], drag: 2, lift: 3 })
      } else if (zone === 'ammo') {
        api.sparks(x, y, z, nx * 0.4, 1, nz * 0.4, 30, 14, [4, 3, 1.6], [2, 0.5, 0.05])
      } else if (zone === 'tracks') {
        for (let i = 0; i < 2; i++) debris.spawn(x + nx * 0.3, y, z + nz * 0.3, nx * 5 + (rand() - 0.5) * 3, 3 + rand() * 3, nz * 5 + (rand() - 0.5) * 3, false, '#2a2622')
        for (let i = 0; i < 6; i++) smoke.spawn(x, y - 0.3, z, (rand() - 0.5) * 3 + nx * 2, 0.5 + rand(), (rand() - 0.5) * 3 + nz * 2, { life: 0.9 + rand() * 0.5, size0: 0.8, size1: 2.2, alpha: 0.4, color0: [0.72, 0.66, 0.58], color1: [0.85, 0.8, 0.74], drag: 3 })
      } else if (zone === 'turret' || zone === 'mantlet' || zone === 'turretTop' || zone === 'front') {
        api.sparks(x, y, z, nx, ny + 0.4, nz, 10, 9, [3.6, 3.2, 2.6], [1.6, 0.6, 0.1])
      }
    },

    // A fitting knocked off: the piece itself tumbles away, plus what it was:
    //  fuel can: a whoomph of burning fuel; smoke discharger: a white smoke cloud
    //  pops; headlight: a glitter of glass; the rest: bolts and splinters.
    partBreak(x, y, z, kind, color, dx, dy, dz) {
      debris.spawn(x, y, z, dx * 6 + (rand() - 0.5) * 3, 4 + rand() * 4, dz * 6 + (rand() - 0.5) * 3, false, color)
      if (kind === 'bin' || kind === 'fuel') debris.spawn(x, y, z, dx * 4 + (rand() - 0.5) * 4, 3 + rand() * 3, dz * 4 + (rand() - 0.5) * 4, false, color)
      if (kind === 'fuel') {
        for (let i = 0; i < Math.round(18 * q); i++) {
          const a = rand() * Math.PI * 2
          const sp = 2 + rand() * 4
          fire.spawn(x, y, z, Math.cos(a) * sp, 2 + rand() * 4, Math.sin(a) * sp, { life: 0.5 + rand() * 0.4, size0: 1, size1: 2.4, alpha: 1, color0: [3, 1.6, 0.35], color1: [1.6, 0.25, 0.02], drag: 3, lift: 3 })
        }
        flashLight(x, y + 0.5, z, 25)
      } else if (kind === 'smoke') {
        for (let i = 0; i < Math.round(16 * q); i++) {
          const sp = 2 + rand() * 4
          smoke.spawn(x, y, z, (dx + (rand() - 0.5) * 1.5) * sp, 1 + rand() * 2, (dz + (rand() - 0.5) * 1.5) * sp, { life: 2.4 + rand() * 1.5, size0: 1, size1: 4.5, alpha: 0.8, color0: [0.92, 0.92, 0.9], color1: [0.98, 0.98, 0.97], drag: 2, lift: 0.5 })
        }
      } else if (kind === 'light') {
        api.sparks(x, y, z, dx, 0.5, dz, 10, 5, [2.6, 3, 3.4], [0.6, 0.8, 1.2])
      } else api.sparks(x, y, z, dx, 0.6, dz, 6, 6)
    },

    // Ammo cook-off: flame jets roaring out of the bustle's blow-out panels (u = turret up).
    cookOff(x, y, z, ux, uy, uz) {
      for (let i = 0; i < Math.round(40 * q); i++) {
        const sp = 8 + rand() * 14
        fire.spawn(x + (rand() - 0.5) * 0.8, y, z + (rand() - 0.5) * 0.6, (ux + (rand() - 0.5) * 0.35) * sp, (uy + rand() * 0.2) * sp, (uz + (rand() - 0.5) * 0.35) * sp, { life: 0.4 + rand() * 0.5, size0: 1.1, size1: 2.8, alpha: 1, color0: [3.2, 1.9, 0.6], color1: [1.4, 0.25, 0.02], drag: 2.5, lift: 4 })
      }
      api.sparks(x, y, z, ux, uy, uz, 30, 18, [4, 3, 1.4], [2, 0.5, 0])
      for (let i = 0; i < Math.round(14 * q); i++) smoke.spawn(x, y + 1, z, (rand() - 0.5) * 3, 4 + rand() * 4, (rand() - 0.5) * 3, { life: 2.2 + rand(), size0: 1.6, size1: 5, alpha: 0.85, color0: [0.06, 0.05, 0.05], color1: [0.25, 0.24, 0.24], drag: 1.4, lift: 1.5 })
      ring(x, y, z, ux, uy, uz, 7, 0.3)
      flashLight(x, y + 1, z, 70)
      shakeAt(x, y, z, 0.6, 45)
    },

    // A thin wisp curling out of a smouldering hole (k: 1 fresh .. 0 dying).
    holeSmoke(x, y, z, k) {
      smoke.spawn(x, y, z, (rand() - 0.5) * 0.3, 0.8 + rand() * 0.6, (rand() - 0.5) * 0.3, { life: 1.4 + rand() * 0.8, size0: 0.25, size1: 0.9 + k * 0.9, alpha: 0.25 + k * 0.35, color0: [0.1, 0.09, 0.09], color1: [0.4, 0.39, 0.38], drag: 1, lift: 0.9 })
    },

    // One lick of a fire riding on the tank (engine fire, burning fuel, napalm splash).
    attachedFire(x, y, z, size, blue = false, heavy = false) {
      fire.spawn(x + (rand() - 0.5) * size, y, z + (rand() - 0.5) * size, (rand() - 0.5) * 0.5, 1.6 + rand() * 1.8, (rand() - 0.5) * 0.5, { life: 0.35 + rand() * 0.35, size0: (0.9 + rand() * 0.5) * size, size1: 0.3 * size, alpha: 0.95, color0: blue ? BLUE0 : [3, 1.5, 0.3], color1: blue ? BLUE1 : [1.3, 0.16, 0.02], drag: 1, lift: 3, spin: 3 })
      if (rand() < (heavy ? 0.35 : 0.2)) smoke.spawn(x, y + 0.8, z, (rand() - 0.5) * 0.4, 1.8, (rand() - 0.5) * 0.4, { life: 1.8 + rand(), size0: 0.9, size1: heavy ? 4 : 2.8, alpha: heavy ? 0.7 : 0.5, color0: [0.06, 0.05, 0.05], color1: [0.28, 0.27, 0.27], drag: 0.8, lift: 1.3 })
    },

    // A damaged engine backfiring: a pop of flame and a black puff out of a stack.
    backfire(x, y, z, dx, dz) {
      for (let i = 0; i < 4; i++) fire.spawn(x, y, z, dx * (5 + rand() * 4), 0.4 + rand(), dz * (5 + rand() * 4), { life: 0.12 + rand() * 0.08, size0: 0.8, size1: 0.3, alpha: 1, color0: [3, 1.6, 0.4], color1: [1.4, 0.2, 0], drag: 5 })
      smoke.spawn(x, y, z, dx * 3, 1, dz * 3, { life: 1 + rand() * 0.5, size0: 0.5, size1: 1.8, alpha: 0.6, color0: [0.05, 0.05, 0.05], color1: [0.25, 0.25, 0.25], drag: 2, lift: 0.8 })
    },

    trackPrint(x, y, z, nx, ny, nz, yaw) {
      prints.add(x, y, z, nx, ny, nz, -yaw)
    },

    flashLight,
  }
  return api
}

export const _scratch = new Object3D()
