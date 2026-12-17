// Every tunable constant lives here; the rest of src/ holds no theme values.

// --- Identity -------------------------------------------------------------
export const GAME_SLUG = 'tank-duels' // slug registered on bloxity.io
export const GAME_TITLE = 'Tank Duels'

// Forces the Bloxity SDK and avatar CDN to be treated as unavailable (see .env.example).
export const DEV_MODE = import.meta.env?.VITE_DEV_MODE === 'true' // ?.: config.js also loads in Node (tools/economy-sim.mjs)

// --- World (metres: +X east, +Z south, +Y up) -------------------------------
export const GROUND_Y = 0
// --- Player modes (modes.js) -------------------------------------------------
// 'character' = third-person chase cam with the avatar on screen.
// 'player' = first-person, the camera is the player's eyes and the avatar is hidden.
export const MODES = ['character'] // a tank has no first-person mode: the wheel only zooms
export const START_MODE = 'character'

// --- Physics (physics.js) ---------------------------------------------------------
export const PHYSICS = {
  gravity: -18, // m/s^2: a touch heavier than real so jumps land with weight, not float
  fixedStep: 1 / 60, // s per physics tick; rendering interpolates between ticks
  maxSubSteps: 5, // a long frame never runs more ticks than this
}

export const PLAYER_DIMS = { radius: 0.75, height: 1.8 } // the crew avatar's height in metres (avatar/)

// --- Look ------------------------------------------------------------------
export const RENDER = { exposure: 1.0 }
export const FOG = { near: 170, far: 650 }
// The two lighting moods lighting.js blends between (key N toggles).
export const TIME_OF_DAY = {
  transition: 2.5, // s to blend day <-> night
  day: {
    zenith: '#1576f0',
    horizon: '#a9e2ff',
    sunColor: '#fff4de',
    // Sun + hemi + env together keep the pale sand (#eed39c) near its own tan;
    // much more and ACES washes it (and the props) out to grey-white.
    sunIntensity: 2.4,
    sunElevation: 55, // degrees above the horizon
    sunAzimuth: 35, // degrees, 0 = from +Z
    hemiSky: '#e4f2ff',
    hemiGround: '#d8c39a',
    hemiIntensity: 0.8,
    envIntensity: 0.45,
    lampIntensity: 0,
    stars: 0,
    exposure: 0.95,
  },
  night: {
    zenith: '#050b22',
    horizon: '#24345e',
    sunColor: '#9fb4ff', // the moon
    sunIntensity: 0.55,
    sunElevation: 38,
    sunAzimuth: -60,
    hemiSky: '#3a4c80',
    hemiGround: '#1a1a22',
    hemiIntensity: 0.35,
    envIntensity: 0.25,
    lampIntensity: 30,
    stars: 1,
    exposure: 1.15,
  },
}
export const LIGHT = {
  shadowRange: 40, // half-width of the sun's shadow box around the player
  lampColor: '#ffb35c',
  lampDistance: 22,
}

// Default (fallback) character look, used only when player.glb cannot load.
export const CHARACTER_COLORS = { skin: '#f2c79a', suit: '#2f6fd0', hair: '#4a2f1c' }

export const MATERIAL_PBR = {
  PLAYER: { roughness: 0.7, metalness: 0 },
  GROUND: { roughness: 0.95, metalness: 0 },
}

// --- Graphics presets, picked by the Bloxity graphics_quality setting ----------
export const GRAPHICS_PRESETS = {
  Low: { shadows: false, shadowMap: 512, antialias: false, dpr: 1, bloom: false, particles: 0.35 },
  Medium: { shadows: true, shadowMap: 1024, antialias: false, dpr: 1.25, bloom: false, particles: 0.6 },
  High: { shadows: true, shadowMap: 2048, antialias: true, dpr: 1.5, bloom: false, particles: 1 }, // bloom costs ~5-10 ms on integrated GPUs: Ultra only
  Ultra: { shadows: true, shadowMap: 4096, antialias: true, dpr: 2, bloom: true, particles: 1 },
}

// Bloom (postfx.js): only HDR-bright pixels (above threshold, linear, before
// tone mapping) glow: neon rails, waterfall, VIP gate, particles. Sunlit sand
// stays under the threshold.
export const BLOOM = { strength: 0.6, radius: 0.35, threshold: 2.0 }
// Neon materials (propkit.js): k = HDR colour multiplier with bloom on; with
// bloom off they are capped at plainMax so they stay coloured, not white.
export const NEON = { k: 3.5, plainMax: 1.2 }

// Phones and tablets default to a lighter preset when the portal sends no value,
// and any preset is capped there (a phone at DPR 3 renders 9x the pixels; bloom
// is a full-screen multi-pass blur, so it stays off on phones).
export const COARSE_POINTER = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
export const DEFAULT_GRAPHICS = COARSE_POINTER ? 'Medium' : 'High'
export const MOBILE_GRAPHICS_CAP = { dpr: 1.5, shadowMap: 1024, particles: 0.6 }

// The preset to render with on this device.
export function graphicsPreset(name) {
  const p = GRAPHICS_PRESETS[name] ?? GRAPHICS_PRESETS[DEFAULT_GRAPHICS]
  if (!COARSE_POINTER) return p
  const cap = MOBILE_GRAPHICS_CAP
  return { ...p, dpr: Math.min(p.dpr, cap.dpr), shadowMap: Math.min(p.shadowMap, cap.shadowMap), bloom: false, particles: Math.min(p.particles, cap.particles) }
}

// --- Touch controls (touch.js) --------------------------------------------------
export const TOUCH = {
  deadZone: 0.12, // fraction of the joystick radius that does nothing
  lookScale: 1.5, // touch drag pixels -> look, relative to a mouse pixel
  pinchPixelsPerNotch: 30, // finger spread change that equals one wheel notch
}

// --- Camera (camera.js) -------------------------------------------------------
export const CAMERA = {
  fov: 70,
  near: 0.1,
  far: 1200,
  startPitch: 0.1, // radians above the horizon (low chase cam)
  minPitch: -0.3,
  maxPitch: 1.1,
  firstPersonPitch: 1.45,
  eyeHeight: 0.92,
  distance: 8.6, // resting boom length, m
  minDistance: 5.5,
  maxDistance: 22,
  followLerp: 16, // 1/s: the one smoothing stage, on the point the camera follows
  targetHeight: 1.7, // look-at point as a fraction of the target's height (above the hull centre)
  lookSensitivity: 0.0026, // rad per pixel of mouse movement
  zoomStep: 0.9, // m per wheel notch
  zoomEase: 12,
  speedFov: 8, // degrees the FOV widens at full speed
  speedEase: 3,
  clearEase: 6,
  aimFov: 34, // right mouse: gunner's zoom
  aimEase: 10,
  aimSensitivity: 0.5, // look speed while zoomed
  shake: { maxAngle: 0.05, maxOffset: 0.45, frequency: 22 },
}

// --- Bloxity (bloxity.js, avatar/) -------------------------------------------------
// SDK setting keys this game listens for; registering a listener makes the control
// appear in the portal's settings menu.
export const SETTINGS = {
  graphics_quality: { def: DEFAULT_GRAPHICS, type: 'enum', values: ['Low', 'Medium', 'High', 'Ultra'] },
  camera_sensitivity: { def: '1', type: 'number', min: 0.1, max: 5 },
  show_fps: { def: 'false', type: 'bool' },
  fullscreen: { def: 'false', type: 'bool' },
}

// The base rig, measured from player.glb: origin at the feet, 6.4 units tall at bind pose.
export const RIG_HEIGHT = 6.4
// Bind-pose values of the rig nodes the SDK proportions drive.
export const RIG = { armOffsetX: 2, legOffsetX: 0.6, neckOffsetY: 0.6 }
// getProportions() ranges, straight from the SDK spec; clamped before they reach the scene graph.
export const PROPORTIONS = {
  height: { def: 1, min: 0.5, max: 1.6 },
  shoulderWidth: { def: 1, min: 0.5, max: 1.5 },
  armLength: { def: 1, min: 0.05, max: 3 },
  legOffsetX: { def: 1, min: -0.7, max: 5 },
  torsoScaleX: { def: 1, min: 0.3, max: 2 },
  neckHeight: { def: 1, min: 0.94, max: 1.2 },
  headScale: { def: 1, min: 0.3, max: 2.6 },
}

// Procedural animation (avatar/animator.js), ported from Clean Leaves for Loot.
// Rotations are radians in CHARACTER space: +X swings a limb backward, +Y yaws, +Z rolls.
const deg = (d) => (d * Math.PI) / 180
export const ANIM = {
  airborneDelay: 0.07, // s off the ground before the air pose (ignores a step down a ledge)
  // Walk -> run is one cycle at two depths; phase advances with distance travelled.
  locomotion: {
    minFrequency: 0.7,
    maxFrequency: 3.6,
    strideDistance: 3.8, // m per cycle
    idleSpeed: 0.6,
    walkSpeed: 2.5,
    runSpeed: 8,
    sprintSpeed: 13,
    hipSwing: { walk: deg(22), run: deg(42), sprint: deg(56) },
    kneeBend: { walk: deg(30), run: deg(58), sprint: deg(72) },
    armSwing: { walk: deg(18), run: deg(36), sprint: deg(52) },
    elbowBend: { walk: deg(14), run: deg(44), sprint: deg(70) },
    torsoTwist: { walk: deg(4), run: deg(7), sprint: deg(9) },
    torsoLean: { walk: deg(3), run: deg(10), sprint: deg(18) },
    headCounterTwist: { walk: deg(2), run: deg(4), sprint: deg(5) },
    torsoRoll: { walk: deg(2), run: deg(3), sprint: deg(3) },
    bob: { walk: 0.03, run: 0.07, sprint: 0.09 }, // m, on the avatar root
    bankAngle: deg(9),
    bankRate: 8,
  },
  idle: {
    breathFrequency: 0.35,
    breathAmount: deg(1.8),
    breathBob: 0.007,
    basePose: {
      ArmL1: { x: deg(-4), z: deg(8) },
      ArmL2: { x: deg(12) },
      ArmR1: { x: deg(-4), z: deg(-8) },
      ArmR2: { x: deg(12) },
      LegL1: { x: deg(-4) },
      LegR1: { x: deg(4) },
    },
  },
  airborne: {
    rise: {
      LegL1: { x: deg(-38) }, LegR1: { x: deg(8) }, LegL2: { x: deg(62) }, LegR2: { x: deg(40) },
      ArmL1: { x: deg(-40), z: deg(34) }, ArmR1: { x: deg(-30), z: deg(-34) },
      ArmL2: { x: deg(30) }, ArmR2: { x: deg(30) }, Spine1: { x: deg(6) },
    },
    fall: {
      LegL1: { x: deg(-14) }, LegR1: { x: deg(10) }, LegL2: { x: deg(22) }, LegR2: { x: deg(18) },
      ArmL1: { x: deg(-70), z: deg(40) }, ArmR1: { x: deg(-60), z: deg(-40) },
      ArmL2: { x: deg(20) }, ArmR2: { x: deg(20) }, Spine1: { x: deg(-4) },
    },
    velocityReference: 8, // m/s vertical speed that reads as fully rising / falling
  },
  landing: {
    duration: 0.16,
    pose: {
      LegL1: { x: deg(-34) }, LegR1: { x: deg(-34) }, LegL2: { x: deg(58) }, LegR2: { x: deg(58) },
      ArmL1: { x: deg(-18), z: deg(20) }, ArmR1: { x: deg(-18), z: deg(-20) }, Spine1: { x: deg(14) },
    },
    bobY: -0.2,
  },
  transitions: { toLocomotion: 0.14, toAirborne: 0.12, toLanding: 0.06 }, // s to blend a pose change
}

export const FONT_FAMILY = 'Fredoka'

export function clamp(n, min, max) {
  return n < min ? min : n > max ? max : n
}

// Coerce one raw SDK string against its SETTINGS entry.
export function coerceSetting(key, raw) {
  const spec = SETTINGS[key]
  if (!spec) return raw
  const value = raw === '' || raw == null ? spec.def : raw
  if (spec.type === 'bool') return value === 'true' || value === true
  if (spec.type === 'enum') return spec.values.includes(value) ? value : spec.def
  const n = Number(value)
  return clamp(Number.isFinite(n) ? n : Number(spec.def), spec.min, spec.max)
}

// =============================================================================
// Tank Duels
// =============================================================================
const rad = (d) => (d * Math.PI) / 180

// --- Arena (world.js) --------------------------------------------------------
// A walled square yard of pale tiles. Platforms are raised boxes; ramps are
// wedges that rise toward `dir` (radians, 0 = +Z, PI/2 = +X). Covers are low walls.
export const ARENA = {
  half: 70, // half the floor's side, m
  wallHeight: 16,
  wallThickness: 2,
  tile: 4, // m per floor/wall tile (texture)
  floorColor: '#d2c2a5',
  wallColor: '#a9a6ab',
  platformColor: '#dacbb0',
  platforms: [
    { x: 0, z: 0, w: 22, d: 18, h: 3.2 }, // the centre mesa
    { x: -61, z: 0, w: 18, d: 70, h: 3.6 }, // west terrace along the wall
    { x: 61, z: 0, w: 18, d: 70, h: 3.6 }, // east terrace
    { x: -41, z: -52, w: 22, d: 10, h: 2.2 }, // corner shelves
    { x: 41, z: 52, w: 22, d: 10, h: 2.2 },
  ],
  ramps: [
    { x: 0, z: -15.5, w: 9, len: 13, h: 3.2, dir: 0 }, // centre mesa, north ramp (rises toward +Z, onto the mesa)
    { x: 0, z: 15.5, w: 9, len: 13, h: 3.2, dir: Math.PI }, // south ramp
    { x: -45.5, z: -25, w: 9, len: 13, h: 3.6, dir: -Math.PI / 2 }, // west terrace ramps (rise toward -X)
    { x: -45.5, z: 25, w: 9, len: 13, h: 3.6, dir: -Math.PI / 2 },
    { x: 45.5, z: -25, w: 9, len: 13, h: 3.6, dir: Math.PI / 2 },
    { x: 45.5, z: 25, w: 9, len: 13, h: 3.6, dir: Math.PI / 2 },
    { x: -25, z: -52, w: 8, len: 10, h: 2.2, dir: -Math.PI / 2 },
    { x: 25, z: 52, w: 8, len: 10, h: 2.2, dir: Math.PI / 2 },
    { x: 22, z: -30, w: 10, len: 9, h: 1.6, dir: 0, free: true }, // jump ramps in the open
    { x: -22, z: 30, w: 10, len: 9, h: 1.6, dir: Math.PI, free: true },
  ],
  covers: [
    { x: -20, z: -8, w: 8, d: 1.6, h: 2.6 },
    { x: 20, z: 8, w: 8, d: 1.6, h: 2.6 },
    { x: -30, z: 40, w: 1.6, d: 9, h: 2.6 },
    { x: 30, z: -40, w: 1.6, d: 9, h: 2.6 },
  ],
}

// --- Hub (hub.js, flow.js) ------------------------------------------------------------
// The plaza between duels: stall booths round a paved circle and the Launch Pad at
// its north end. Built at boot far from the arena (origin), in the same physics
// world; flow.js shows one area at a time. Coordinates below are hub-local (metres
// from the hub's centre, +Z south); yaw 0 faces +Z.
export const HUB = {
  origin: { x: 1000, z: 0 },
  radius: 46, // plaza (inside of the ring wall)
  wallHeight: 1.8, // visible sandbag ring; its colliders reach wallBlock so a jump can't clear it
  wallBlock: 9,
  spawn: { x: 0, z: 30, facing: Math.PI }, // facing north, toward the Launch Pad
  zoneRadius: 6.5, // drive within this of a stall's pad (or the Launch Pad) to use it
  groundColor: '#cbbf9f',
  outerColor: '#9fb27a', // grass beyond the wall
  // Booths face the plaza centre. open: false = built but shuttered ("coming soon").
  stalls: [
    { id: 'garage', name: 'GARAGE', x: -31, z: -13, color: '#ff8a1f', open: true },
    { id: 'armory', name: 'ARMORY', x: -31, z: 13, color: '#e8443a', open: true },
    { id: 'rocketBay', name: 'ROCKET BAY', x: 31, z: -13, color: '#9b5bff', open: true },
    { id: 'paint', name: 'PAINT SHOP', x: 31, z: 13, color: '#20c997', open: true },
    { id: 'drones', name: 'DRONE HANGAR', x: -21, z: 33, color: '#3aa0ff', open: false },
    { id: 'testRange', name: 'TEST RANGE', x: 21, z: 33, color: '#ffd23f', open: true }, // drives you to the Test Range (RANGE)
  ],
  stallPad: 7.2, // m in front of a booth's counter: the turntable pad (its zone centre)
  launchPad: { x: 0, z: -31, r: 7, color: '#ffd23f' },
}

// --- Test Range (range.js, flow.js, game.js) -------------------------------------------------
// A walled firing lane reached from the Hub's Test Range booth: pop-up targets, a target
// dummy tank that heals and respawns, a damage-per-second meter, and "Try" to drive any
// upgrade tier you don't own yet (nothing is bought, nothing is paid out here).
// Range-local coordinates (metres from its centre, +Z toward the firing line).
export const RANGE = {
  origin: { x: 1000, z: 190 },
  halfWidth: 17,
  halfLength: 48,
  wallBlock: 9, // collider height of the side walls (a jump can't clear them)
  spawn: { x: 0, z: 40, facing: Math.PI }, // on the firing line, facing downrange
  targets: [
    [-9, 24],
    [7, 19],
    [-3, 8],
    [11, 0],
    [-12, -10],
    [4, -32],
  ],
  targetReset: 4, // s a knocked-down target lies before it pops back up
  dummy: { x: 0, z: -18, facing: 0, hp: 400 },
  dummyRegen: 4, // s without a hit before the dummy heals (it heals fully in 1 s)
  dummyRespawn: 3, // s after it is destroyed
  dpsWindow: 5, // s the DPS meter averages over
}

// Where tanks start. facing: yaw of the hull's front (+Z model axis), PI = toward -Z.
export const SPAWNS = {
  player: { x: 0, z: 48, facing: Math.PI },
  bots: [
    { x: 0, z: -48, facing: 0 },
    { x: -32, z: -40, facing: 0.4 },
    { x: 32, z: -40, facing: -0.4 },
  ],
}

// --- Collision groups (physics.js) --------------------------------------------
// Rapier InteractionGroups = (membership << 16) | filter.
export const GROUPS = {
  STATIC: 0x0001,
  TANK: 0x0002,
  DEBRIS: 0x0004,
  QUERY: 0x0008,
  HITBOX: 0x0010, // shell-only hit volumes (the tracks): seen by shot rays, never by physics contacts
}

// --- Tank (tank.js) ---------------------------------------------------------------
// A dynamic Rapier body held up by raycast spring-damper suspension (one ray per
// road wheel). Drive and grip are applied at each wheel's contact patch, so the
// hull squats when it pulls away, dives when it brakes and rolls in turns.
export const TANK = {
  mass: 30,
  hull: { hx: 1.6, hy: 0.42, hz: 2.6 }, // collider half extents round the body origin
  turret: { hx: 1.05, hy: 0.36, hz: 1.15, y: 0.78, z: -0.3 }, // second collider (so shells hit it)
  comY: -0.55, // centre of mass below the hull centre: low and wide, like a real tank
  inertia: { x: 125, y: 160, z: 80 }, // principal angular inertia (pitch, yaw, roll)
  wheelsPerSide: 5,
  wheelX: 1.42, // m from the centreline to each track
  wheelZ: [1.75, 0.88, 0, -0.88, -1.75], // road wheel stations, front to back
  rayY: -0.1, // suspension ray origin (hull local)
  restLength: 0.58, // spring length at rest (ray origin to wheel centre)
  wheelRadius: 0.36,
  springHz: 1.8, // natural frequency of the sprung hull
  dampingRatio: 0.42, // < 1 so it settles with one soft overshoot
  antiRoll: 0.6, // torsion-bar coupling of each left/right wheel pair (x spring rate)
  bumpStop: 0.06, // m of travel left before the hard stop kicks in
  maxSpeed: 14, // m/s forward
  reverseSpeed: 8,
  accel: 15, // m/s^2 at the tracks
  brake: 30,
  coast: 5, // rolling resistance with no throttle
  turnRate: 1.9, // rad/s of pivot steering
  turnAccel: 9, // rad/s^2
  lateralGrip: 1.05, // friction coefficient sideways (tracks resist sliding hard)
  driveLever: 0.65, // fraction of the ground-to-centre-of-mass lever the drive force acts on (squat / dive)
  gripLever: 0.5, // same for side grip (lean in turns)
  driveGrip: 1.2,
  airYaw: 0.15, // fraction of steering that still works off the ground
  linearDamping: 0.04,
  angularDamping: 0.6,
  jumpSpeed: 9.5, // m/s added straight up the hull's up axis
  jumpCooldown: 3,
  jumpPitch: 0.22, // rad/s nose-up kick on take-off
  airAttitude: 2.2, // 1/s decay of pitch/roll spin while airborne
  dashSpeed: 15, // m/s added along the stick (or sideways)
  dashCooldown: 2.5,
  dashSlip: 0.35, // s of reduced grip after a dash so it slides
  boost: { speed: 1.7, accel: 1.9, duration: 4, cooldown: 11 },
  hp: 100,
  turretTraverse: rad(150), // rad/s
  elevMin: rad(-9),
  elevMax: rad(22),
  elevRate: rad(60),
  selfRight: { delay: 1.1, torque: 70 }, // flipped for this long -> it rights itself
  maxTumble: 2.4, // rad/s cap on pitch/roll spin while alive
  assistTilt: 0.7, // rad (~40 deg): past this a gentle torque eases the hull back down
  assistRate: 9,
  killY: -10,
}

// --- Weapons (weapons.js) --------------------------------------------------------
export const WEAPONS = {
  cannon: {
    name: 'Cannon',
    speed: 115, // m/s muzzle velocity
    gravity: 9.8, // shell drop (the barrel elevates to compensate)
    magazine: 1,
    reload: 1.6,
    damage: 32, // direct hit
    splashRadius: 4.2,
    splashDamage: 16,
    impulse: 85, // into what it hits, at the hit point (direct): a jolt that rocks and twists the hull
    splashImpulse: 75,
    recoil: 70, // impulse back along the barrel at the trunnions: a hard rock back on the springs
    life: 3,
  },
  napalm: {
    name: 'Napalm',
    // A lobbed mortar round: it flies a high arc to the aimed spot (shown as a dotted arc
    // and a red landing circle), clamped to [minRange, maxRange].
    lob: true,
    speed: 52, // only used by the bots' lead estimate
    gravity: 20,
    minRange: 6,
    maxRange: 48,
    minApex: 3, // m above the launcher at the top of the arc...
    apexPerMeter: 0.15, // ...plus this much per metre of range
    elevMin: rad(8), // the launcher's own elevation limits
    elevMax: rad(72),
    muzzle: 1.35, // launcher length from the gun pivot
    magazine: 1,
    reload: 7,
    damage: 10,
    splashRadius: 3,
    splashDamage: 6,
    impulse: 25,
    splashImpulse: 22,
    recoil: 26,
    life: 8,
    puddles: 6, // burning pools splashed round the impact
    spread: 3.6,
    puddleRadius: 2.6,
    burnTime: 6,
    dps: 15,
  },
}

// --- Bots (bots.js) ------------------------------------------------------------------
// Difficulty grows each round: aim error shrinks, reactions quicken.
export const BOTS = {
  roundsPerExtraBot: 3, // round 1-2: one bot, 3-5: two, 6+: three
  maxBots: 3,
  preferredRange: [22, 38],
  aimError: { start: 3.6, end: 0.8, rounds: 8 }, // m of random miss at the target
  reaction: { start: 0.55, end: 0.18, rounds: 8 }, // s before a dodge
  dodgeChance: { start: 0.25, end: 0.65, rounds: 8 },
  napalmRange: [12, 34],
  hp: 100,
  colors: { hull: '#9a6b4a', dark: '#6e4a33', light: '#b98a63' },
  flag: ['#8a2a22', '#1d1d1d', '#ffd23f'],
}

// --- Bot scaling per duel level (loadout.js botStats / botTiers / game.js) -------------
// A level-L bot has growth^(L-1) x the base armour, cannon damage and napalm damage
// (its driving and aim come from BOTS above), and wears every upgrade line at
// Mk floor((L-1)/levelsPerTier) + 1, so tougher enemies look tougher.
// Tuned with tools/economy-sim.mjs (Phase 1 step 7): with replays a typical player
// pushes the top level at ~45-60% and farms a few levels lower at ~85-95%.
export const BOT_SCALING = {
  growth: 1.065,
  // Each extra bot in a duel (BOTS.roundsPerExtraBot) multiplies every bot's armour and
  // damage by this, so going from 1 to 2 to 3 bots is a step up, not a wall.
  perExtraBot: 0.6,
  // A duel's team threat for the Launch Pad odds: one bot's Power x this, by bot count
  // (from tools/economy-sim.mjs --table: the Power ratio at a 50% win chance).
  teamPower: [1, 1.4, 2.3],
  levelsPerTier: 4, // duels 1-4 Mk I, 5-8 Mk II ... 17+ Mk V
}

// --- Paint schemes (tankKits.js setPaint, profile.js) -------------------------------------
// Cosmetic only: hull colours and the antenna flag ([main, band, star]). Bought with
// Coins in the Paint Shop (never premium currency); olive is everyone's from the start.
export const PAINTS = {
  olive: { name: 'Olive Drab', cost: 0, hull: '#6f8f63', dark: '#4f6a46', light: '#86a678', flag: ['#2f6b3a', '#f2c230', '#ffffff'] },
  desert: { name: 'Desert Storm', cost: 800, hull: '#c9a46a', dark: '#9a7a48', light: '#dcc08c', flag: ['#c0392b', '#f5deb3', '#ffffff'] },
  arctic: { name: 'Arctic', cost: 1500, hull: '#dfe6ec', dark: '#9aa7b4', light: '#f4f8fb', flag: ['#2a6fb5', '#ffffff', '#bfe3ff'] },
  nightops: { name: 'Night Ops', cost: 2500, hull: '#3a4252', dark: '#232833', light: '#566078', flag: ['#111418', '#43e6ff', '#43e6ff'] },
  crimson: { name: 'Crimson', cost: 4000, hull: '#b33a32', dark: '#7d2420', light: '#d4574c', flag: ['#1d1d1d', '#e8b923', '#ff4a3a'] },
  jungle: { name: 'Jungle', cost: 6000, hull: '#3f7a3a', dark: '#2a5526', light: '#7fb04a', flag: ['#1f4a1c', '#ff9f1c', '#ffe066'] },
  royal: { name: 'Royal Gold', cost: 12000, hull: '#e2b33c', dark: '#a87a16', light: '#f6d77a', flag: ['#5b2a86', '#e2b33c', '#ffffff'] },
}
export const DEFAULT_PAINT = 'olive'

// --- Upgrade tier looks (tankKits.js, weapons.js) -----------------------------------------
// Per Mk tier (I..V): the cannon's tracer + muzzle flash + barrel glow (HDR, toneMapped off
// for the tracer), the napalm flame (Mk V burns blue), the armour/tracks glow, the engine's
// afterburner. Index = tier (0 = Mk I).
export const TIER_LOOK = {
  tracer: [
    { shell: [3, 2.7, 2.2], glow: [1.2, 1.05, 0.8], flash: [4, 3.4, 2.6] }, // white
    { shell: [3.2, 2.7, 0.5], glow: [1.6, 1.3, 0.15], flash: [4, 3.2, 0.8] }, // yellow
    { shell: [3.2, 1.6, 0.4], glow: [1.7, 0.7, 0.15], flash: [4, 2.2, 0.8] }, // orange
    { shell: [0.7, 2.6, 3.4], glow: [0.25, 1.2, 1.9], flash: [1.6, 3.2, 4.2] }, // cyan
    { shell: [2.4, 0.8, 3.6], glow: [1.3, 0.35, 2], flash: [3.2, 1.4, 4.4] }, // purple
  ],
  cannonGlow: ['#ffffff', '#ffd23f', '#ff8a1f', '#43e6ff', '#c45bff'], // barrel rings / heat
  blueNapalmTier: 4, // from this Mk tier on, napalm burns blue
  armourGlow: '#43e6ff',
  engineGlow: ['#ff8a1f', '#ff8a1f', '#ff8a1f', '#ff8a1f', '#4aa8ff'],
}

// --- Effects (fx.js) ---------------------------------------------------------------
// --- Hit-location damage (damage.js) ---------------------------------------------------
// Where a round lands decides what it does. Every direct hit is traced onto the tank's real
// (visual) armour; the zone sets a damage multiplier, the surface slope can bounce it off,
// and each zone wears down a component with its own gameplay effect and look.
export const DAMAGE = {
  // Damage multiplier per zone (x the round's damage, then x the slope factor below).
  zones: {
    front: 1.0, // sloped glacis: often glancing or ricochets
    side: 1.1,
    rear: 1.3, // engine compartment: weak spot
    deck: 1.15,
    tracks: 0.9, // wheels/track take it, but the side's drive suffers
    mantlet: 0.85, // thick gun shield
    turret: 1.05, // turret cheeks / sides
    turretTop: 1.2,
    ammo: 1.35, // turret bustle: ammo rack
    gun: 0.8, // the barrel itself
  },
  // Slope: cos(impact angle) below `ricochetCos` bounces off (zones listed in `canRicochet`).
  ricochetCos: 0.2,
  ricochetMult: 0.3,
  // Between ricochet and square-on, a glancing hit does angleMin..1 of the damage.
  angleMin: 0.78,
  angleFullCos: 0.65,
  canRicochet: ['front', 'side', 'mantlet', 'turret', 'deck'],
  // Component wear per point of damage dealt to it (0..1 = healthy..wrecked).
  wearPerDamage: { engine: 1 / 70, tracks: 1 / 55, turretRing: 1 / 65, gun: 1 / 50, ammo: 1 / 60 },
  // What a wrecked component (wear 1) costs; scales linearly with wear.
  engineSpeed: 0.32, // top speed and acceleration lost
  trackDrive: 0.45, // drive on that side lost (the tank pulls toward it)
  turretTraverse: 0.5, // traverse speed lost
  gunSpread: 0.045, // rad of dispersion added to every shot
  // Burning engine: starts once engine wear passes this, deals dps for `burnTime` s.
  engineFireAt: 0.8,
  engineFireDps: 2.5,
  engineFireTime: 6,
  // Ammo rack cook-off: once ammo wear passes this, one blow-out (bonus damage, fire jets).
  cookOffAt: 0.85, // about two solid hits on the bustle
  cookOffDamage: 8,
  // A road wheel hit twice is knocked off.
  wheelHitsToLose: 2,
  // Decals (bullet holes, gouges, soot) per tank, in one shared instanced draw.
  decalsPerTank: 16,
  holeHeat: 3.5, // s a fresh hole glows
  holeSmoke: 7, // s a fresh hole smoulders
  maxTanks: 6,
}

export const FX = {
  maxSmoke: 900, // particles (scaled by the preset's particles)
  maxFire: 700,
  maxDebris: 28,
  maxScorch: 40,
  maxTrackMarks: 700,
  trackMarkSpacing: 0.55,
  shakeDecay: 1.6, // trauma per second
}

// --- Duel rules (game.js) ----------------------------------------------------------------
// A duel is a match: first to `pointsToWin` round wins. Each round has a timer; when it
// runs out, the side with more health (as a fraction) takes the round.
export const MATCH = {
  pointsToWin: 3,
  roundTime: 180, // s
}

// --- Game flow (game.js) -------------------------------------------------------------
export const GAME = {
  respawnDelay: 3.2, // s from being destroyed to the next round attempt
  roundIntro: 2.2,
  roundOutro: 3.5,
  storageKey: 'tank-duels-v2', // profile.js
  legacyStorageKey: 'tank-duels-v1', // the pre-Coins save, migrated once (left in place)
}

// --- Economy (profile.js, game.js) ---------------------------------------------------
// Coins are the only spendable currency, earned by playing and never sold for premium
// currency (see the parent CLAUDE.md). Wins are rank: they gate the Mk tiers.
// Every duel payout scales with the duel level L: duelReward(L) = duelWin * growth^(L-1).
export const ECONOMY = {
  duelWin: 40, // coins for winning a level-1 duel
  growth: 1.06, // per duel level (tuned with tools/economy-sim.mjs: ~10-13 h to max every line)
  kill: 0.15, // per enemy tank you destroy, as a share of duelReward(L)
  roundWin: 0.1, // per round you take, same
  lossShare: 0.3, // a lost duel still pays this share of duelReward(L) (plus its kills/rounds)
  tutorialReward: 300, // finishing (or skipping) boot camp, once: enough for a first upgrade
  maxCoins: 1e12, // save bound
}

// --- Upgrades (loadout.js, profile.js) -------------------------------------------------
// Each line has levels 1..maxLevel (level 1 = the base tank, owned from the start),
// grouped in Mk tiers of levelsPerTier. Buying level n+1 costs
// baseCost * costGrowth^(n-1); entering a new tier also needs tierWins[tier] Wins.
// stats: path in tank.stats -> multiplier per level above 1 (value * k^(level-1)).
// perTier: path -> amount added per Mk tier above Mk I (whole numbers, e.g. pools).
export const UPGRADES = {
  maxLevel: 25,
  levelsPerTier: 5, // Mk I = 1-5, Mk II = 6-10 ... Mk V = 21-25
  tierNames: ['Mk I', 'Mk II', 'Mk III', 'Mk IV', 'Mk V'],
  tierWins: [0, 3, 8, 16, 25], // Wins (every duel won, replays too) needed to buy into Mk I..V
  costGrowth: 1.1,
  lines: {
    armour: {
      name: 'Armour',
      stall: 'garage',
      baseCost: 260,
      stats: { hp: 1.045 },
    },
    engine: {
      name: 'Engine',
      stall: 'garage',
      baseCost: 220,
      stats: { maxSpeed: 1.01, reverseSpeed: 1.01, accel: 1.02, 'boost.cooldown': 0.985 },
    },
    tracks: {
      name: 'Tracks',
      stall: 'garage',
      baseCost: 200,
      stats: { turnRate: 1.012, turnAccel: 1.012, lateralGrip: 1.005, dashCooldown: 0.985, jumpCooldown: 0.985 },
    },
    cannon: {
      name: 'Cannon',
      stall: 'armory',
      baseCost: 310,
      stats: { 'weapons.cannon.damage': 1.04, 'weapons.cannon.splashDamage': 1.04, 'weapons.cannon.reload': 0.985, 'weapons.cannon.speed': 1.01 },
    },
    napalm: {
      name: 'Napalm',
      stall: 'rocketBay',
      baseCost: 240,
      stats: { 'weapons.napalm.dps': 1.04, 'weapons.napalm.damage': 1.04, 'weapons.napalm.reload': 0.98, 'weapons.napalm.burnTime': 1.01 },
      perTier: { 'weapons.napalm.puddles': 1 },
    },
  },
}
