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
import { BoxGeometry, ConeGeometry, CylinderGeometry, MeshStandardMaterial, Mesh, TorusGeometry } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { DEFAULT_LOADOUT, TIER_LOOK, UPGRADES, WEAPONS } from './config.js'
import { paintFlag, tex } from './gameTextures.js'
import { countryFlagCanvas, normCountry } from './country.js'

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

// Kits by upgrade line (hull parts) and by weapon id (the gun or launcher a slot line's
// equipped weapon wears: its Mk tier comes from the slot's line).
// --- Main-gun sidegrades (Phase 2 milestone 3). No baseLook: Mk I is a kit too. ---
// Twin Autocannon: two slim barrels on a receiver with a side ammo box; shrouds, glowing
// cooling rings, a drum and a cooling rib, glowing muzzles at Mk V.
function autocannon(p, t) {
  for (const sx of SIDES) {
    put(p, 'barrel', 'hull', tube(0.075, 0.09, 2.9), sx * 0.17, 0, 1.55)
    put(p, 'barrel', 'steel', tube(0.11, 0.11, 0.25), sx * 0.17, 0, 3.05)
    if (t >= 1) put(p, 'barrel', 'dark', tube(0.125, 0.125, 0.6), sx * 0.17, 0, 1.0)
    if (t >= 2) for (const z of [1.6, 2.2]) put(p, 'barrel', 'glow', tube(0.105, 0.105, 0.07), sx * 0.17, 0, z)
    if (t >= 4) put(p, 'barrel', 'glow', tube(0.12, 0.08, 0.18), sx * 0.17, 0, 3.24)
  }
  put(p, 'barrel', 'dark', box(0.62, 0.34, 0.8), 0, 0, 0.35)
  put(p, 'barrel', 'light', box(0.3, 0.32, 0.5), 0.46, -0.05, 0.3)
  if (t >= 1) put(p, 'barrel', 'steel', box(0.5, 0.08, 0.12), 0, 0.1, 2.3)
  if (t >= 3) {
    put(p, 'barrel', 'light', across(0.22, 0.3), -0.48, 0, 0.3)
    put(p, 'barrel', 'steel', box(0.08, 0.22, 0.9), 0, 0.2, 1.4)
  }
  if (t >= 4) put(p, 'barrel', 'glow', box(0.5, 0.05, 0.05), 0, 0.2, 0.35)
}
// Railgun: two rails with a glowing gap, coils round them (glowing from Mk IV), a
// capacitor breech, side capacitor banks, a core and extra rails at Mk V.
function railgun(p, t) {
  const len = t >= 2 ? 3.25 : 3.0
  for (const sy of [-1, 1]) put(p, 'barrel', 'steel', box(0.34, 0.07, len), 0, sy * 0.12, 0.2 + len / 2)
  put(p, 'barrel', 'glow', box(0.05, 0.05, len * 0.94), 0, 0, 0.25 + len / 2)
  put(p, 'barrel', 'dark', box(0.5, 0.42, 0.9), 0, 0, 0.35)
  const coils = t >= 1 ? 5 : 3
  for (let i = 0; i < coils; i++) put(p, 'barrel', t >= 3 ? 'glow' : 'hull', new TorusGeometry(0.21, 0.045, 6, 14), 0, 0, 0.95 + (i * (len - 0.9)) / coils)
  if (t >= 2) for (const sx of SIDES) put(p, 'barrel', 'light', box(0.1, 0.3, 0.7), sx * 0.3, 0, 0.4)
  if (t >= 4) {
    put(p, 'barrel', 'glow', tube(0.15, 0.15, 0.32), 0, 0.3, 0.25)
    for (const sx of SIDES) put(p, 'barrel', 'steel', box(0.05, 0.05, len), sx * 0.2, 0, 0.2 + len / 2)
  }
}
// Flak Shotgun: a short wide barrel with a flared muzzle; a drum magazine, bands, a
// heat shield, glowing vents and a glowing muzzle ring.
function flak(p, t) {
  put(p, 'barrel', 'hull', tube(0.2, 0.24, 1.9), 0, 0, 1.15)
  put(p, 'barrel', 'steel', tube(0.24, 0.34, 0.3), 0, 0, 2.2)
  put(p, 'barrel', 'dark', tube(0.27, 0.27, 0.5), 0, 0, 0.45)
  if (t >= 1) put(p, 'barrel', 'light', across(0.24, 0.3), 0, -0.3, 0.6)
  if (t >= 2) {
    for (const z of [1.0, 1.4, 1.8]) put(p, 'barrel', 'steel', tube(0.27, 0.27, 0.06), 0, 0, z)
    put(p, 'barrel', 'glow', tube(0.35, 0.35, 0.05), 0, 0, 2.36)
  }
  if (t >= 3) {
    put(p, 'barrel', 'dark', box(0.64, 0.08, 1.2), 0, 0.29, 1.3)
    for (const sx of SIDES) put(p, 'barrel', 'dark', box(0.08, 0.36, 1.2), sx * 0.32, 0, 1.3)
  }
  if (t >= 4) for (const z of [0.95, 1.3, 1.65]) put(p, 'barrel', 'glow', box(0.5, 0.04, 0.08), 0, 0.34, z)
}

// --- Secondary sidegrades (Phase 2 milestone 4). No baseLook: Mk I is a kit too. ---
// Rocket Pod: a box pod of six tubes (2 x 3) with red rocket tips; side armour, glowing
// tips, a second small pod, a glowing band.
function rocketPod(p, t) {
  put(p, 'launcher', 'dark', box(0.78, 0.56, 1.0), 0, 0, 0.6)
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 3; c++) {
      const x = -0.24 + c * 0.24
      const y = -0.13 + r * 0.26
      put(p, 'launcher', 'steel', tube(0.09, 0.09, 0.12), x, y, 1.12)
      put(p, 'launcher', t >= 2 ? 'glow' : 'hazard', new ConeGeometry(0.07, 0.14, 6).rotateX(Math.PI / 2), x, y, 1.18)
    }
  }
  if (t >= 1) for (const sx of SIDES) put(p, 'launcher', 'light', box(0.06, 0.6, 1.04), sx * 0.42, 0, 0.6)
  if (t >= 3) {
    put(p, 'launcher', 'dark', box(0.44, 0.3, 0.7), 0, 0.46, 0.5)
    for (const x of [-0.1, 0.1]) put(p, 'launcher', 'steel', tube(0.08, 0.08, 0.1), x, 0.46, 0.88)
  }
  if (t >= 4) put(p, 'launcher', 'glow', box(0.82, 0.05, 0.08), 0, 0.3, 0.9)
}
// Homing Missiles: two missiles on rails under a radar dish; a longer rail, a glowing
// seeker, a bigger dish, glowing fins.
function homing(p, t) {
  put(p, 'launcher', 'dark', box(0.8, 0.14, 1.1), 0, -0.1, 0.55)
  for (const sx of SIDES) {
    put(p, 'launcher', 'light', tube(0.11, 0.11, 0.95), sx * 0.26, 0.06, 0.6)
    put(p, 'launcher', t >= 2 ? 'glow' : 'hazard', new ConeGeometry(0.11, 0.28, 8).rotateX(Math.PI / 2), sx * 0.26, 0.06, 1.2)
    put(p, 'launcher', t >= 4 ? 'glow' : 'steel', box(0.3, 0.03, 0.16), sx * 0.26, 0.06, 0.2)
  }
  put(p, 'launcher', 'steel', post(0.04, 0.3), 0, 0.2, 0.15)
  put(p, 'launcher', 'light', new CylinderGeometry(t >= 3 ? 0.3 : 0.22, 0.06, 0.08, 10).rotateX(-0.6), 0, 0.38, 0.12)
  if (t >= 1) put(p, 'launcher', 'steel', box(0.84, 0.05, 1.2), 0, -0.2, 0.6)
}
// Mine Layer: a dispenser box on the rear deck with a chute; armour, a warning light
// bar, a second chute, glowing vents.
function mines(p, t) {
  put(p, 'root', 'dark', box(1.0, 0.36, 0.7), 0, 0.62, -2.05)
  put(p, 'root', 'steel', box(0.36, 0.12, 0.5), 0, 0.4, -2.55, 0.35)
  if (t >= 1) for (const sx of SIDES) put(p, 'root', 'light', box(0.06, 0.4, 0.74), sx * 0.53, 0.62, -2.05)
  if (t >= 2) put(p, 'root', t >= 3 ? 'glow' : 'hazard', box(0.9, 0.06, 0.08), 0, 0.82, -1.72)
  if (t >= 3) put(p, 'root', 'steel', box(0.3, 0.1, 0.45), 0.35, 0.42, -2.52, 0.35)
  if (t >= 4) for (const x of [-0.3, 0, 0.3]) put(p, 'root', 'glow', box(0.16, 0.04, 0.5), x, 0.81, -2.1)
}

// --- Support docks (Phase 2 milestone 5): where the drone lands, on the rear-left deck. ---
// Mk tiers add a rim, a mast, a glowing ring, a second antenna, glowing pad lights.
function dock(p, t, mark) {
  const x = -0.85
  const z = -1.65
  const y = 0.84
  put(p, 'root', 'dark', new CylinderGeometry(0.34, 0.38, 0.1, 10), x, y, z)
  put(p, 'root', mark, box(0.3, 0.02, 0.08), x, y + 0.06, z)
  put(p, 'root', mark, box(0.08, 0.02, 0.3), x, y + 0.06, z)
  if (t >= 1) put(p, 'root', 'steel', new TorusGeometry(0.36, 0.03, 5, 16).rotateX(Math.PI / 2), x, y + 0.05, z)
  if (t >= 2) put(p, 'root', 'steel', post(0.025, 0.6), x - 0.36, y + 0.3, z)
  if (t >= 3) put(p, 'root', 'glow', new TorusGeometry(0.27, 0.025, 5, 16).rotateX(Math.PI / 2), x, y + 0.06, z)
  if (t >= 4) for (const dz of [-0.24, 0.24]) put(p, 'root', 'glow', box(0.06, 0.04, 0.06), x + 0.25, y + 0.06, z + dz)
}
const attackDrone = (p, t) => dock(p, t, 'hazard')
const repairDrone = (p, t) => dock(p, t, 'glow')
const shield = (p, t) => dock(p, t, 'light')

// --- Boss armour (Phase 2 milestone 6: the Warlord, game.js) ------------------------------
// On top of its Mk V kits: a ram plow, skirt spikes, a gold crown of spikes on the turret,
// forward horns and a red visor slit that blazes when it is enraged (glowMats.boss).
function boss(p) {
  put(p, 'root', 'dark', box(3.6, 0.55, 0.3), 0, -0.42, 3.2, -0.4)
  for (let i = 0; i < 5; i++) put(p, 'root', 'steel', new ConeGeometry(0.1, 0.4, 6).rotateX(Math.PI / 2), -1.4 + i * 0.7, -0.62, 3.42)
  for (const sx of SIDES) for (let i = 0; i < 5; i++) put(p, 'root', 'steel', new ConeGeometry(0.09, 0.38, 6).rotateZ(-sx * Math.PI / 2), sx * 2.05, -0.3, -1.9 + i * 0.95)
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2
    put(p, 'turret', 'hazard', new ConeGeometry(0.08, 0.36, 6), Math.cos(a) * 0.82, 0.86, 0.1 + Math.sin(a) * 0.9)
  }
  for (const sx of SIDES) put(p, 'turret', 'steel', new ConeGeometry(0.13, 0.8, 8).rotateX(Math.PI / 2).rotateY(sx * 0.35), sx * 1.05, 0.5, 1.2)
  put(p, 'turret', 'glow', box(0.95, 0.07, 0.06), 0, 0.52, 1.1)
  put(p, 'root', 'hazard', box(0.05, 0.55, 0.85), 0.95, 1.55, -2.35)
  put(p, 'root', 'steel', post(0.03, 1.8), 0.95, 1.1, -1.9)
}
const EXTRA_KITS = { boss }
// Boss armour on / off (kit 'boss'; built once, shared).
export function applyBoss(model, on) {
  model.kits ??= {}
  const k = model.kits.boss
  if (!!k === on) return
  if (k) {
    for (const m of k.meshes) m.removeFromParent()
    delete model.kits.boss
    return
  }
  const meshes = []
  for (const { at, role, geo } of kitGeometry('boss', 0)) {
    const mesh = new Mesh(geo, material(model, 'boss', role))
    mesh.castShadow = true
    PARENTS[at](model).add(mesh)
    meshes.push(mesh)
  }
  model.glowMats.boss.emissive.set('#ff3a2a')
  model.kits.boss = { meshes }
}

const LINE_KITS = { armour, tracks, engine }
const WEAPON_KITS = { cannon, napalm, autocannon, railgun, flak, rocketPod, homing, mines, attackDrone, repairDrone, shield }

// (kit id, tier) -> [{ at, role, geo }] merged per (at, role); built once, shared, never disposed.
const kitCache = new Map()
function kitGeometry(kitId, tier) {
  const key = `${kitId}:${tier}`
  let kit = kitCache.get(key)
  if (kit) return kit
  const parts = []
  ;(LINE_KITS[kitId] ?? WEAPON_KITS[kitId] ?? EXTRA_KITS[kitId])?.(parts, tier)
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
// kitId: the weapon id for a slot line (its own glow palette), else the line.
function glowColor(line, tier, kitId) {
  if (WEAPONS[kitId]) return WEAPONS[kitId].glow?.[tier] ?? '#ffffff'
  if (line === 'engine') return TIER_LOOK.engineGlow[tier]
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

// Dress a tank model for { armour, engine, tracks, main, secondary } Mk tiers (0 = Mk I),
// with the main / secondary kits of the weapons in `loadout`. Only lines whose tier or
// weapon changed are rebuilt; a missing line counts as Mk I.
export function applyTiers(model, tiers = {}, loadout = DEFAULT_LOADOUT) {
  model.kits ??= {}
  model.tiers ??= {}
  for (const line of LINES) {
    const tier = clampTier(tiers[line])
    const slot = UPGRADES.lines[line].slot
    const kitId = slot ? loadout[slot] : line
    const current = model.kits[line]
    if (current && current.tier === tier && current.kitId === kitId) continue
    if (current) for (const m of current.meshes) m.removeFromParent()
    const meshes = []
    for (const { at, role, geo } of kitGeometry(kitId, tier)) {
      const mesh = new Mesh(geo, material(model, line, role))
      mesh.castShadow = true
      mesh.receiveShadow = true
      PARENTS[at](model).add(mesh)
      meshes.push(mesh)
    }
    model.kits[line] = { tier, kitId, meshes }
    model.tiers[line] = tier
    model.glowMats?.[line]?.emissive.set(glowColor(line, tier, kitId))
  }
  const T = model.tiers
  const main = WEAPONS[loadout.main]
  const sec = WEAPONS[loadout.secondary]
  // The model's own barrel / launcher are the Mk I look of weapons with baseLook.
  model.barrelBase.visible = !!main.baseLook && T.main === 0
  model.launcherBase.visible = !!sec.baseLook && T.secondary === 0
  // The muzzle flash sits at the main gun's muzzle (each gun has its own length).
  model.muzzle.position.z = main.muzzle ?? 3.25
  // Muzzle flash in the tracer's colour.
  const flash = TIER_LOOK.tracer[T.main].flash
  model.flashMat.color.setRGB(flash[0], flash[1], flash[2])
  // Launcher mouth: orange, or blue once a fire weapon reaches its blue tier.
  const blue = sec.blueFrom != null && T.secondary >= sec.blueFrom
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
  model.paintFlag = paint.flag
  refreshFlag(model)
}

// The player's country (ISO alpha-2, lower case, country.js) flies on the antenna instead of the
// paint's pennant; '' = back to the pennant. The flag SVG loads async: the pennant stays meanwhile
// and if it fails.
export function setCountry(model, code) {
  model.country = normCountry(code)
  refreshFlag(model)
}

function swapFlagMap(model, canvas) {
  const old = model.flagMat.map
  model.flagMat.map = tex(canvas)
  old?.dispose()
}

function refreshFlag(model) {
  const pennant = model.paintFlag ? model.paintFlag.join(',') : ''
  const key = model.country ? `cc:${model.country}` : pennant
  if (!key || model.flagKey === key) return
  if (!model.country) {
    model.flagKey = key
    swapFlagMap(model, paintFlag(...model.paintFlag))
    return
  }
  model.flagKey = key
  countryFlagCanvas(model.country).then(
    (canvas) => model.flagKey === key && swapFlagMap(model, canvas),
    (err) => {
      console.warn('[flag] country flag failed to load', err)
      if (model.flagKey !== key) return
      model.flagKey = pennant
      if (model.paintFlag) swapFlagMap(model, paintFlag(...model.paintFlag))
    },
  )
}
