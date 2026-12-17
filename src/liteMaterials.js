import { MeshLambertMaterial } from 'three'

// "Simple shading" (a perf.js step for weak GPUs): every MeshStandardMaterial in the scene is drawn
// with a MeshLambertMaterial twin (per-vertex-ish diffuse, no PBR specular / IBL: a fraction of the
// fragment cost). The game keeps working on its own materials: the twins copy what changes at run
// time (colour, emissive glow, opacity, map...) every frame, and a slow rescan catches meshes added
// or re-materialled since. Skinned meshes (crew avatars) keep their own: a few, small on screen.
// Turning it off puts the original materials back. Both directions recompile shaders once.

const twins = new WeakMap() // standard -> lambert
const live = new Map() // standard -> lambert, the ones in use
const meshes = new Set() // meshes showing a twin
let enabled = false
let scanT = 0

const COPY = ['map', 'emissiveMap', 'alphaMap', 'aoMap', 'aoMapIntensity', 'lightMap', 'lightMapIntensity', 'normalMap', 'emissiveIntensity', 'vertexColors', 'transparent', 'opacity', 'alphaTest', 'side', 'flatShading', 'depthWrite', 'depthTest', 'toneMapped', 'fog', 'wireframe', 'blending', 'polygonOffset', 'polygonOffsetFactor', 'polygonOffsetUnits', 'visible', 'name', 'colorWrite', 'alphaToCoverage']

function twinOf(m) {
  let t = twins.get(m)
  if (t) return t
  t = new MeshLambertMaterial()
  for (const k of COPY) if (m[k] !== undefined) t[k] = m[k]
  t.color.copy(m.color)
  t.emissive.copy(m.emissive)
  if (m.normalMap) t.normalScale.copy(m.normalScale)
  if (m.defines) t.defines = { ...m.defines }
  t.userData = m.userData // shader-patch uniforms (the flag cloth) stay shared
  t.onBeforeCompile = m.onBeforeCompile
  const key = m.customProgramCacheKey.call(m)
  t.customProgramCacheKey = () => key
  t.__version = m.version
  m.addEventListener('dispose', () => {
    t.dispose()
    twins.delete(m)
    live.delete(m)
  })
  twins.set(m, t)
  return t
}

// The original's run-time state onto its twin (cheap: a few hundred materials at most).
function sync(m, t) {
  t.color.copy(m.color)
  t.emissive.copy(m.emissive)
  t.emissiveIntensity = m.emissiveIntensity
  t.opacity = m.opacity
  t.visible = m.visible
  if (t.map !== m.map) {
    // Whoever changed it: the game may have written to the twin it found on the mesh.
    if (t.map !== t.__map) m.map = t.map
    else t.map = m.map
  }
  t.__map = t.map
  if (t.transparent !== m.transparent || t.__version !== m.version) {
    t.transparent = m.transparent
    t.__version = m.version
    t.needsUpdate = true
  }
}

function convert(o) {
  if (!o.isMesh || o.isSkinnedMesh) return
  const m = o.material
  if (Array.isArray(m)) {
    if (!m.some((x) => x.isMeshStandardMaterial)) return
    o.userData.liteOrig = m
    o.material = m.map((x) => (x.isMeshStandardMaterial ? use(x) : x))
  } else if (m?.isMeshStandardMaterial) {
    o.userData.liteOrig = m
    o.material = use(m)
  } else return
  meshes.add(o)
}

function use(m) {
  const t = twinOf(m)
  live.set(m, t)
  return t
}

export function setLiteMaterials(scene, on) {
  if (on === enabled) return
  enabled = on
  if (on) {
    scene.traverse(convert)
    scanT = 0
    return
  }
  for (const o of meshes) {
    const orig = o.userData.liteOrig
    // Put it back unless the game gave the mesh a different material meanwhile.
    const twin = Array.isArray(orig) ? null : twins.get(orig)
    if (Array.isArray(orig) || o.material === twin) o.material = orig
    delete o.userData.liteOrig
  }
  meshes.clear()
  live.clear()
}

// Every frame while on: copy run-time changes; every 0.5 s pick up new meshes.
export function updateLiteMaterials(scene, dt) {
  if (!enabled) return
  for (const [m, t] of live) sync(m, t)
  scanT -= dt
  if (scanT <= 0) {
    scanT = 0.5
    scene.traverse(convert)
  }
}
