// Boxity emotes: the portal owns the picker and sends `play_emote` (a catalogue id); the game plays
// that clip on its character. Clips are degree deltas over the bind pose per bone, euler XYZ
// right-multiplied, smoothstep between keys (docs.bloxity.io Emotes). Here the character is the crew
// in the tank's hatch. Cosmetic only: an unknown id or a failed fetch is ignored, never thrown.
import { Euler, Quaternion } from 'three'
import { apiUrl } from './bloxity.js'

const DEG = Math.PI / 180
let catalogue = null // Promise<Map id -> emote>

function loadCatalogue() {
  catalogue ??= (async () => {
    const res = await fetch(`${apiUrl()}/v1/avatar/emotes`)
    const { emotes } = await res.json()
    return new Map((emotes ?? []).map((e) => [e.id, e]))
  })().catch(() => {
    catalogue = null // try again next time
    return new Map()
  })
  return catalogue
}

function sample(keys, t) {
  if (t <= keys[0][0]) return keys[0].slice(1)
  const last = keys[keys.length - 1]
  if (t >= last[0]) return last.slice(1)
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i]
    const b = keys[i + 1]
    if (t >= a[0] && t <= b[0]) {
      let s = (t - a[0]) / (b[0] - a[0])
      s = s * s * (3 - 2 * s)
      return [1, 2, 3].map((j) => a[j] + (b[j] - a[j]) * s)
    }
  }
  return null
}

// tank: the player's Tank (crew, crewRig). Call apply(dt) after the crew's own pose each frame.
export function createEmotes(tank) {
  let active = null // { clip, t, bones: [{ bone, bind, keys }] }
  const bindCache = new Map() // bone -> bind quaternion (bones the crew pose does not drive)
  const q = new Quaternion()
  const e = new Euler()

  function bindOf(bone) {
    const driven = tank.crewRig?.bindings.find((b) => b.bone === bone)
    if (driven) return driven.rest
    if (!bindCache.has(bone)) bindCache.set(bone, bone.quaternion.clone())
    return bindCache.get(bone)
  }
  function release() {
    if (!active) return
    for (const b of active.bones) if (!tank.crewRig?.bindings.some((x) => x.bone === b.bone)) b.bone.quaternion.copy(b.bind)
    active = null
  }

  return {
    async play(id) {
      try {
        const emote = (await loadCatalogue()).get(id)
        const clip = emote?.clip
        const nodes = tank.crew?.nodes
        if (!clip?.tracks || !nodes) return
        release()
        const bones = []
        for (const [name, keys] of Object.entries(clip.tracks)) {
          const bone = nodes[name]
          if (bone && keys?.length) bones.push({ bone, bind: bindOf(bone).clone(), keys })
        }
        if (bones.length) active = { clip, t: 0, bones }
      } catch {
        // Cosmetic: never break a frame.
      }
    },
    stop: release,
    get playing() {
      return !!active
    },
    apply(dt) {
      if (!active) return
      const { clip } = active
      active.t += dt
      if (!clip.loop && active.t > clip.len) return release()
      const t = clip.loop ? active.t % clip.len : active.t
      for (const b of active.bones) {
        const v = sample(b.keys, t)
        if (!v) continue
        e.set(v[0] * DEG, v[1] * DEG, v[2] * DEG, 'XYZ')
        b.bone.quaternion.copy(b.bind).multiply(q.setFromEuler(e))
      }
    },
  }
}
