// Upgrade looks and paint. Every upgrade line has a kit per Mk tier (I..V): parts bolted
// onto the tank (armour skirts, spaced plates, reactive blocks, exhaust stacks, mudflaps...)
// or, for the cannon and the napalm launcher, a whole replacement gun. Mk I is the plain
// tank (no kit). Kits are cumulative: Mk IV armour still has the Mk II skirts.
//
// Cost: a kit's geometry is built once per (line, tier), merged per attach point and
// material role, and shared by every tank wearing it. A tank only adds one Mesh per role
// with its OWN materials, so paint, the hit flash and the burnt-wreck look reach the kits
// too. Glow parts use one emissive material per line per tank (tank.js pulses them: barrel
// heat after a shot, armour shimmer when hit, engine glow on boost). All kit materials are
// MeshStandardMaterial with flat shading and no map: the same shader program as the hull,
// so wearing a new kit never compiles a shader mid-game.
import { BoxGeometry, CylinderGeometry, MeshStandardMaterial, Mesh, TorusGeometry } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { TIER_LOOK, UPGRADES } from './config.js'
import { paintFlag, tex } from './gameTextures.js'

const LINES = Object.keys(UPGRADES.lines)
const MAX_TIER = UPGRADES.tierNames.length - 1

// --- Part helpers (hull-local metres: +Z forward, +Y up) ----------------------------------
const box = (w, h, d) => new BoxGeometry(w, h, d)
const tube = (r0, r1, len, seg = 10) => new CylinderGeometry(r0, r1, len, seg).rotateX(Math.PI / 2) // along +Z (r1 at the front)
const post = (r, h, seg = 10) => new CylinderGeometry(r, r, h, seg) // upright
const across = (r, len, seg = 10) => new CylinderGeometry(r, r, len, seg).rotateZ(Math.PI / 2) // along X

// at: 'root' (hull) | 'turret' | 'barrel' | 'launcher'
// role: 'hull' | 'dark' | 'light' | 'steel' (the tank's own) | 'glow' (per line) | 'hazard' | 'flame'
function put(parts, at, role, geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  if (rx) geo.rotateX(rx)
  if (ry) geo.rotateY(ry)
  if (rz) geo.rotateZ(rz)
  geo.translate(x, y, z)
  parts.push({ at, role, geo })
}

const SIDES = [-1, 1]
const GLACIS = 0.343 // slope of the upper front plate (rad)
const glacisY = (z) => -0.06 + ((2.95 - z) / 1.4) * 0.5 // the glacis surface height at z

// --- Kits ------------------------------------------------------------------------------------
function armour(p, t) {
  if (t >= 1) {
    // Mk II: side skirts over the upper road wheels.
    for (const sx of SIDES) put(p, 'root', 'dark', box(0.08, 0.46, 4.9), sx * 1.83, -0.3, 0.05)
  }
  if (t >= 2) {
    // Mk III: spaced plates on the turret cheeks and an appliqué plate on the glacis.
    for (const sx of SIDES) put(p, 'turret', 'light', box(0.1, 0.52, 1.3), sx * 1.17, 0.38, 0.25, 0, sx * 0.12, 0)
    put(p, 'root', 'hull', box(2.5, 0.09, 0.8), 0, glacisY(2.25) + 0.05, 2.25, GLACIS)
  }
  if (t >= 3) {
    // Mk IV: explosive reactive armour blocks on the glacis, skirts and turret front.
    for (const z of [2.05, 2.48]) {
      for (let i = 0; i < 6; i++) put(p, 'root', 'light', box(0.34, 0.11, 0.32), -1.05 + i * 0.42, glacisY(z) + 0.14, z, GLACIS)
    }
    for (const sx of SIDES) {
      for (const y of [-0.19, -0.41]) for (let i = 0; i < 7; i++) put(p, 'root', 'light', box(0.07, 0.17, 0.6), sx * 1.89, y, -2.1 + i * 0.7)
      for (const y of [0.25, 0.5]) put(p, 'turret', 'light', box(0.36, 0.18, 0.1), sx * 0.74, y, 1.0, 0, -sx * 0.55, 0)
    }
  }
  if (t >= 4) {
    // Mk V: energy edging (shimmers when hit).
    for (const sx of SIDES) {
      put(p, 'root', 'glow', box(0.1, 0.05, 4.9), sx * 1.84, -0.06, 0.05)
      put(p, 'root', 'glow', box(0.1, 0.05, 4.9), sx * 1.84, -0.54, 0.05)
      put(p, 'turret', 'glow', box(0.13, 0.05, 1.3), sx * 1.17, 0.66, 0.25, 0, sx * 0.12, 0)
    }
    put(p, 'root', 'glow', box(2.52, 0.05, 0.07), 0, glacisY(2.66) + 0.1, 2.66, GLACIS)
  }
}

function tracks(p, t) {
  if (t >= 1) {
    // Mk II: rear mudflaps and front track guards.
    for (const sx of SIDES) {
      put(p, 'root', 'dark', box(0.66, 0.42, 0.05), sx * 1.42, -0.3, -2.8)
      put(p, 'root', 'dark', box(0.66, 0.06, 0.55), sx * 1.42, -0.04, 2.78, -0.35)
    }
  }
  if (t >= 2) {
    // Mk III: steel guard rails along the fenders (and the treads go steel-grey).
    for (const sx of SIDES) put(p, 'root', 'steel', box(0.07, 0.07, 4.9), sx * 1.72, 0.0, 0.05)
  }
  if (t >= 3) {
    // Mk IV: hazard stripes on the flaps and fender corners.
    for (const sx of SIDES) {
      for (let k = -1; k <= 1; k++) put(p, 'root', 'hazard', box(0.13, 0.44, 0.02), sx * 1.42 + k * 0.22, -0.3, -2.835, 0, 0, 0.5)
      put(p, 'root', 'hazard', box(0.2, 0.09, 0.3), sx * 1.62, -0.03, 2.55)
    }
  }
  if (t >= 4) {
    // Mk V: glowing strips along the fender lips (and a faint glow in the treads).
    for (const sx of SIDES) put(p, 'root', 'glow', box(0.06, 0.05, 5.2), sx * 1.8, -0.13, 0.1)
  }
}

function engine(p, t) {
  if (t >= 1) {
    // Mk II: heat shields round the stacks and an armoured engine cover.
    for (const sx of SIDES) put(p, 'root', 'steel', tube(0.14, 0.14, 0.3), sx * 0.7, 0.18, -2.7)
    put(p, 'root', 'dark', box(1.05, 0.14, 0.62), 0, 0.5, -2.2)
  }
  if (t >= 2) {
    // Mk III: a second pair of stacks.
    for (const sx of SIDES) {
      put(p, 'root', 'steel', tube(0.09, 0.09, 0.4), sx * 0.35, 0.18, -2.78)
      put(p, 'root', 'steel', tube(0.13, 0.13, 0.28), sx * 0.35, 0.18, -2.7)
    }
  }
  if (t >= 3) {
    // Mk IV: twin turbo intakes on the engine deck.
    for (const sx of SIDES) {
      put(p, 'root', 'dark', post(0.16, 0.3), sx * 0.52, 0.6, -1.78)
      put(p, 'root', 'steel', post(0.19, 0.05), sx * 0.52, 0.77, -1.78)
    }
  }
  if (t >= 4) {
    // Mk V: glowing afterburner nozzles on every stack.
    for (const x of [-0.7, -0.35, 0.35, 0.7]) put(p, 'root', 'glow', tube(0.16, 0.1, 0.2), x, 0.18, -3.05)
  }
}

// One barrel tube along +Z at x = ox (the gun's recoiling part).
function barrelTube(p, ox, r, role = 'hull') {
  put(p, 'barrel', role, tube(r * 0.85, r, 2.95), ox, 0, 1.47)
}

function cannon(p, t) {
  if (t === 1) {
    // Mk II: fume extractor and a slotted muzzle brake.
    barrelTube(p, 0, 0.16)
    put(p, 'barrel', 'dark', tube(0.13, 0.21, 0.12), 0, 0, 1.44)
    put(p, 'barrel', 'dark', tube(0.21, 0.21, 0.5), 0, 0, 1.75)
    put(p, 'barrel', 'dark', tube(0.21, 0.13, 0.12), 0, 0, 2.06)
    put(p, 'barrel', 'dark', tube(0.18, 0.18, 0.55), 0, 0, 0.45)
    put(p, 'barrel', 'steel', tube(0.15, 0.15, 0.5), 0, 0, 3.0)
    put(p, 'barrel', 'steel', box(0.46, 0.26, 0.4), 0, 0, 3.02)
  } else if (t === 2) {
    // Mk III: heavier tube with heat rings that glow after each shot, big muzzle brake.
    barrelTube(p, 0, 0.17)
    put(p, 'barrel', 'dark', tube(0.19, 0.19, 0.55), 0, 0, 0.45)
    for (const z of [1.0, 1.5, 2.0, 2.5]) put(p, 'barrel', 'glow', tube(0.19, 0.19, 0.09), 0, 0, z)
    put(p, 'barrel', 'steel', tube(0.25, 0.25, 0.5), 0, 0, 3.0)
    put(p, 'barrel', 'dark', box(0.58, 0.18, 0.32), 0, 0, 3.0)
  } else if (t >= 3) {
    // Mk IV: twin barrels on a shared cradle. Mk V adds energy rings round both.
    for (const sx of SIDES) {
      barrelTube(p, sx * 0.17, 0.13)
      put(p, 'barrel', 'steel', tube(0.17, 0.17, 0.4), sx * 0.17, 0, 3.0)
      if (t === 3) for (const z of [1.2, 2.0]) put(p, 'barrel', 'glow', tube(0.15, 0.15, 0.08), sx * 0.17, 0, z)
      else put(p, 'barrel', 'glow', tube(0.17, 0.12, 0.3), sx * 0.17, 0, 3.3)
    }
    put(p, 'barrel', 'dark', box(0.66, 0.32, 0.62), 0, 0, 0.45)
    put(p, 'barrel', 'steel', box(0.6, 0.12, 0.14), 0, 0, 2.4)
    if (t >= 4) {
      for (const z of [1.2, 1.9, 2.6]) put(p, 'barrel', 'glow', new TorusGeometry(0.37, 0.05, 6, 18), 0, 0, z)
      put(p, 'barrel', 'steel', box(0.08, 0.08, 2.4), 0, 0.17, 1.7)
    }
  }
}

// One launcher tube along +Z with its flared mouth.
function launchTube(p, x, y, r) {
  put(p, 'launcher', 'steel', tube(r * 0.86, r, 0.95), x, y, 0.75)
  put(p, 'launcher', 'flame', tube(r, r * 1.6, 0.3), x, y, 1.33)
}

function napalm(p, t) {
  if (t === 1) {
    // Mk II: an armoured shroud and twin fuel canisters.
    put(p, 'launcher', 'steel', tube(0.34, 0.3, 0.5), 0, 0, 0.15)
    launchTube(p, 0, 0, 0.28)
    put(p, 'launcher', 'dark', box(0.68, 0.52, 0.7), 0, 0, 0.55)
    for (const z of [0.4, 0.0]) put(p, 'launcher', 'light', across(0.15, 0.9), 0, -0.36, z)
  } else if (t >= 2) {
    // Mk III: twin tubes. Mk IV: + an ammo drum. Mk V: three tubes, and the napalm burns blue.
    const tubes =
      t >= 4
        ? [
            [-0.24, -0.1],
            [0.24, -0.1],
            [0, 0.3],
          ]
        : [
            [-0.22, 0],
            [0.22, 0],
          ]
    for (const [x, y] of tubes) {
      launchTube(p, x, y, 0.2)
      if (t >= 4) put(p, 'launcher', 'glow', tube(0.215, 0.215, 0.08), x, y, 0.95)
    }
    put(p, 'launcher', 'dark', box(0.86, t >= 4 ? 0.8 : 0.52, 0.5), 0, t >= 4 ? 0.1 : 0, 0.15)
    put(p, 'launcher', 'light', across(0.15, 0.9), 0, -0.36, 0.3)
    if (t >= 3) {
      put(p, 'launcher', 'light', across(0.22, 0.7), 0, t >= 4 ? 0.66 : 0.44, 0.1)
      put(p, 'launcher', 'steel', box(0.2, 0.2, 0.3), 0, t >= 4 ? 0.52 : 0.3, 0.35)
    }
  }
}

const BUILDERS = { armour, tracks, engine, cannon, napalm }

// (line, tier) -> [{ at, role, geo }] merged per (at, role); built once, shared, never disposed.
const kitCache = new Map()
function kitGeometry(line, tier) {
  const key = `${line}:${tier}`
  let kit = kitCache.get(key)
  if (kit) return kit
  const parts = []
  BUILDERS[line]?.(parts, tier)
  const groups = new Map()
  for (const part of parts) {
    const k = `${part.at}|${part.role}`
    if (!groups.has(k)) groups.set(k, { at: part.at, role: part.role, geos: [] })
    groups.get(k).geos.push(part.geo)
  }
  kit = []
  for (const g of groups.values()) {
    const geo = mergeGeometries(g.geos)
    for (const x of g.geos) x.dispose()
    geo.computeBoundingSphere()
    kit.push({ at: g.at, role: g.role, geo })
  }
  kitCache.set(key, kit)
  return kit
}

// --- Materials (per tank) ------------------------------------------------------------------------
function glowColor(line, tier) {
  if (line === 'cannon') return TIER_LOOK.cannonGlow[tier]
  if (line === 'engine') return TIER_LOOK.engineGlow[tier]
  if (line === 'napalm') return tier >= TIER_LOOK.blueNapalmTier ? '#4aa8ff' : '#ff8a1f'
  return TIER_LOOK.armourGlow
}

function material(model, line, role) {
  if (role === 'glow') {
    model.glowMats ??= {}
    return (model.glowMats[line] ??= new MeshStandardMaterial({ color: '#1a1d22', emissive: '#ffffff', emissiveIntensity: 1.2, roughness: 0.4, metalness: 0.2, flatShading: true }))
  }
  if (role === 'hazard') return (model.hazardMat ??= new MeshStandardMaterial({ color: '#f2c230', roughness: 0.6, metalness: 0.05, flatShading: true }))
  if (role === 'flame') return model.flameMat
  return model.roleMats[role]
}

const PARENTS = { root: (m) => m.root, turret: (m) => m.turret, barrel: (m) => m.barrel, launcher: (m) => m.launcher }

// Exhaust outlets (hull local) per engine tier: tank.js puffs smoke / flame from these.
const STACKS_2 = [
  [-0.7, 0.18, -2.95],
  [0.7, 0.18, -2.95],
]
const STACKS_4 = [
  [-0.7, 0.18, -2.95],
  [-0.35, 0.18, -2.95],
  [0.35, 0.18, -2.95],
  [0.7, 0.18, -2.95],
]
const STACKS_5 = STACKS_4.map(([x, y]) => [x, y, -3.15])

const clampTier = (t) => Math.max(0, Math.min(MAX_TIER, Math.floor(t) || 0))

// Dress a tank model for { armour, engine, tracks, cannon, napalm } Mk tiers (0 = Mk I).
// Only lines whose tier changed are rebuilt; a missing line counts as Mk I.
export function applyTiers(model, tiers = {}) {
  model.kits ??= {}
  model.tiers ??= {}
  for (const line of LINES) {
    const tier = clampTier(tiers[line])
    const current = model.kits[line]
    if (current && current.tier === tier) continue
    if (current) for (const m of current.meshes) m.removeFromParent()
    const meshes = []
    for (const { at, role, geo } of kitGeometry(line, tier)) {
      const mesh = new Mesh(geo, material(model, line, role))
      mesh.castShadow = true
      mesh.receiveShadow = true
      PARENTS[at](model).add(mesh)
      meshes.push(mesh)
    }
    model.kits[line] = { tier, meshes }
    model.tiers[line] = tier
    model.glowMats?.[line]?.emissive.set(glowColor(line, tier))
  }
  const T = model.tiers
  model.barrelBase.visible = T.cannon === 0
  model.launcherBase.visible = T.napalm === 0
  // Muzzle flash in the tracer's colour.
  const flash = TIER_LOOK.tracer[T.cannon].flash
  model.flashMat.color.setRGB(flash[0], flash[1], flash[2])
  // Napalm mouth: orange, or blue from the blue-napalm tier.
  const blue = T.napalm >= TIER_LOOK.blueNapalmTier
  model.flameMat.color.set(blue ? '#7fd0ff' : '#ff9b1a')
  model.flameMat.emissive.set(blue ? '#2a7bff' : '#ff6a00')
  // Treads: steel-grey from Mk III tracks, a faint glow at Mk V.
  for (const m of model.treadMats) {
    m.color.set(T.tracks >= 2 ? '#c3c8d2' : '#ffffff')
    m.emissive.set(T.tracks >= 4 ? '#0b3440' : '#000000')
  }
  model.exhaustPoints = T.engine >= 4 ? STACKS_5 : T.engine >= 2 ? STACKS_4 : STACKS_2
  return T
}

// Paint scheme: { hull, dark, light, flag: [main, band, star] } (config PAINTS).
export function setPaint(model, paint) {
  const colors = [paint.hull, paint.dark, paint.light]
  model.materials.forEach((m, i) => {
    model.baseColors[i].set(colors[i])
    m.color.set(colors[i])
  })
  const key = paint.flag.join(',')
  if (model.flagKey !== key) {
    model.flagKey = key
    const old = model.flagMat.map
    model.flagMat.map = tex(paintFlag(...paint.flag))
    old?.dispose()
  }
}
