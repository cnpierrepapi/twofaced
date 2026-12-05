// The bad actors of the block city: chibi voxel figures built in code (no model files). Big head, short body,
// stubby legs. Every head is two-faced: one half skin, one half the mask colour. Same wallet -> same character.
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export type Kind = 'conman' | 'pickpocket' | 'agent' | 'sharp'
export const KINDS: Kind[] = ['conman', 'pickpocket', 'agent', 'sharp']
export const KIND_NAME: Record<Kind, string> = { conman: 'Con man', pickpocket: 'Pickpocket', agent: 'Double agent', sharp: 'Card sharp' }

const SKINS = [0xf2c29b, 0xe0a07a, 0xc98258, 0xa8693f, 0x8a5232, 0x6b4128]
const MASKS = [0xc6ff3d, 0xff3d8b, 0x5ad1ff, 0xffcc4d, 0x9b7bff, 0xff8a3d]

/** Stable small hash of a wallet. */
export function hashOf(s: string) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}
export const kindFor = (wallet: string): Kind => KINDS[hashOf(wallet) % KINDS.length]
/** Skin and mask colours for a wallet (unsigned shifts: a signed >> made half of all wallets colourless). */
export function coloursFor(wallet: string) {
  const h = hashOf(wallet)
  return { skin: SKINS[(h >>> 3) % SKINS.length], mask: MASKS[(h >>> 7) % MASKS.length] }
}

export interface Actor {
  root: THREE.Group
  kind: Kind
  /** Advance the animation. speed = 0 idle, 1 walking. */
  update(t: number, speed: number): void
  /** Flash the mask half (caught bluffing at the reveal). 0..1 */
  setExposed(v: number): void
}

// ------------------------------------------------------------------ parts

const geoCache = new Map<string, THREE.BufferGeometry>()
function blockGeo(w: number, h: number, d: number) {
  const k = `${w.toFixed(3)}|${h.toFixed(3)}|${d.toFixed(3)}`
  let g = geoCache.get(k)
  if (!g) { g = new RoundedBoxGeometry(w, h, d, 1, Math.min(w, h, d) * 0.14); geoCache.set(k, g) }
  return g
}
const tmpMat = new Map<number, THREE.MeshStandardMaterial>()
function vox(w: number, h: number, d: number, color: number, x = 0, y = 0, z = 0) {
  let m = tmpMat.get(color)
  if (!m) { m = new THREE.MeshStandardMaterial({ color }); tmpMat.set(color, m) }
  const mesh = new THREE.Mesh(blockGeo(w, h, d), m)
  mesh.position.set(x, y, z)
  return mesh
}
function pivotAt(x: number, y: number, z = 0) { const g = new THREE.Group(); g.position.set(x, y, z); return g }

const bakedMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0, flatShading: true })

/**
 * Merge every visible mesh into one mesh per moving part, coloured per vertex with a soft top-light shade
 * (downward faces darker), so a figure costs ~7 draw calls. `keep` stays separate (the half that flashes).
 */
function bake(root: THREE.Object3D, animated: THREE.Object3D[], keep: THREE.Mesh) {
  const nodes = new Set(animated)
  root.updateMatrixWorld(true)
  const meshes: THREE.Mesh[] = []
  const hidden: THREE.Object3D[] = []
  root.traverse((o) => { if (!o.visible) hidden.push(o) })
  const isHidden = (o: THREE.Object3D) => { for (let p: THREE.Object3D | null = o; p; p = p.parent) if (hidden.includes(p)) return true; return false }
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh && o !== keep && !isHidden(o)) meshes.push(o as THREE.Mesh) })
  const buckets = new Map<THREE.Object3D, THREE.BufferGeometry[]>()
  const nrm = new THREE.Vector3(), q = new THREE.Quaternion()
  for (const m of meshes) {
    let owner: THREE.Object3D | null = m.parent
    while (owner && !nodes.has(owner)) owner = owner.parent
    if (!owner) continue
    const rel = new THREE.Matrix4().copy(owner.matrixWorld).invert().multiply(m.matrixWorld)
    let g = m.geometry.clone().applyMatrix4(rel)
    if (g.index) g = g.toNonIndexed()
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k)
    const c = (m.material as THREE.MeshStandardMaterial).color
    const n = g.attributes.position.count
    const col = new Float32Array(n * 3)
    owner.getWorldQuaternion(q)
    for (let i = 0; i < n; i++) {
      nrm.fromBufferAttribute(g.attributes.normal, i).applyQuaternion(q)
      const shade = 0.8 + 0.2 * Math.max(-1, Math.min(1, nrm.y + 0.25)) // tops bright, undersides darker
      col[i * 3] = c.r * shade; col[i * 3 + 1] = c.g * shade; col[i * 3 + 2] = c.b * shade
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    if (!buckets.has(owner)) buckets.set(owner, [])
    buckets.get(owner)!.push(g)
  }
  for (const m of meshes) m.removeFromParent()
  hidden.forEach((o) => o.removeFromParent())
  const empties: THREE.Object3D[] = []
  root.traverse((o) => { if (!nodes.has(o) && !(o as THREE.Mesh).isMesh && o.children.length === 0) empties.push(o) })
  empties.forEach((o) => o.removeFromParent())
  for (const [owner, geos] of buckets) {
    const merged = new THREE.Mesh(mergeGeometries(geos), bakedMat)
    merged.castShadow = true
    owner.add(merged)
  }
}

// ------------------------------------------------------------------ the figure

const HEAD_W = 0.78, HEAD_H = 0.68, HEAD_D = 0.7
const BODY_W = 0.6, BODY_H = 0.5, BODY_D = 0.44
const LEG_H = 0.3, HIP_Y = LEG_H
const SHOULDER_Y = HIP_Y + BODY_H - 0.08
const HEAD_Y = HIP_Y + BODY_H + HEAD_H / 2 - 0.02

export function makeActor(wallet: string, kindOverride?: Kind): Actor {
  const h = hashOf(wallet)
  const kind = kindOverride ?? kindFor(wallet)
  const { skin, mask } = coloursFor(wallet)
  const root = new THREE.Group()
  const body = new THREE.Group()
  root.add(body)

  // palette per character
  const P = {
    conman: { top: 0x7c5cff, legs: 0x3b2f66, shoe: 0x3a2412, arm: 0x7c5cff },
    pickpocket: { top: 0x6c8a7a, legs: 0x3b4a52, shoe: 0xc6ff3d, arm: 0x6c8a7a },
    agent: { top: 0x1c1c24, legs: 0x1c1c24, shoe: 0x0c0c10, arm: 0x1c1c24 },
    sharp: { top: 0xe23a4e, legs: 0x2f2540, shoe: 0x241a14, arm: 0xf4efe4 },
  }[kind]

  // legs (pivot at the hip)
  const legL = pivotAt(-0.15, HIP_Y), legR = pivotAt(0.15, HIP_Y)
  legL.add(vox(0.2, LEG_H, 0.24, P.legs, 0, -LEG_H / 2 + 0.03, 0), vox(0.22, 0.1, 0.3, P.shoe, 0, -LEG_H + 0.05, 0.03))
  legR.add(vox(0.2, LEG_H, 0.24, kind === 'agent' ? 0xf0eee8 : P.legs, 0, -LEG_H / 2 + 0.03, 0), vox(0.22, 0.1, 0.3, P.shoe, 0, -LEG_H + 0.05, 0.03))
  body.add(legL, legR)

  // torso
  if (kind === 'agent') {
    body.add(vox(BODY_W / 2, BODY_H, BODY_D, 0x1c1c24, -BODY_W / 4, HIP_Y + BODY_H / 2, 0), vox(BODY_W / 2, BODY_H, BODY_D, 0xf0eee8, BODY_W / 4, HIP_Y + BODY_H / 2, 0))
    body.add(vox(0.02, BODY_H + 0.01, BODY_D + 0.02, 0xff3d8b, 0, HIP_Y + BODY_H / 2, 0))
  } else {
    body.add(vox(BODY_W, BODY_H, BODY_D, P.top, 0, HIP_Y + BODY_H / 2, 0))
  }

  // arms (pivot at the shoulder)
  const armLen = 0.4
  const armL = pivotAt(-(BODY_W / 2 + 0.08), SHOULDER_Y), armR = pivotAt(BODY_W / 2 + 0.08, SHOULDER_Y)
  armL.add(vox(0.15, armLen, 0.17, P.arm, 0, -armLen / 2 + 0.04, 0), vox(0.15, 0.12, 0.15, skin, 0, -armLen + 0.02, 0))
  armR.add(vox(0.15, armLen, 0.17, kind === 'agent' ? 0xf0eee8 : P.arm, 0, -armLen / 2 + 0.04, 0), vox(0.15, 0.12, 0.15, skin, 0, -armLen + 0.02, 0))
  body.add(armL, armR)

  // the two-faced head: skin half | mask half, big goggle eyes, a straight mouth and a sly grin
  const head = pivotAt(0, HEAD_Y)
  head.add(vox(HEAD_W / 2, HEAD_H, HEAD_D, skin, -HEAD_W / 4, 0, 0))
  const maskMat = new THREE.MeshStandardMaterial({ color: mask, roughness: 0.5, flatShading: true })
  const maskHalf = new THREE.Mesh(blockGeo(HEAD_W / 2, HEAD_H, HEAD_D), maskMat)
  maskHalf.position.x = HEAD_W / 4
  maskHalf.castShadow = true
  head.add(maskHalf)
  const fz = HEAD_D / 2
  for (const x of [-0.19, 0.19]) {
    head.add(vox(0.22, 0.2, 0.04, 0x15131a, x, 0.06, fz + 0.005)) // goggle rim
    head.add(vox(0.16, 0.14, 0.04, 0xf7f4ec, x, 0.06, fz + 0.02)) // white
    head.add(vox(0.07, 0.09, 0.03, 0x15131a, x + 0.03, 0.05, fz + 0.04)) // pupil, glancing sideways
  }
  head.add(vox(0.16, 0.035, 0.03, 0x4a2a20, -0.17, -0.18, fz + 0.01))
  const grin = vox(0.2, 0.04, 0.03, 0x15131a, 0.17, -0.17, fz + 0.012)
  grin.rotation.z = 0.3
  head.add(grin)
  body.add(head)

  // accessories
  if (kind === 'conman') {
    head.add(vox(0.98, 0.06, 0.9, 0x1d1730, 0, HEAD_H / 2 + 0.03, 0)) // brim
    head.add(vox(0.6, 0.3, 0.56, 0x1d1730, 0, HEAD_H / 2 + 0.2, 0)) // crown
    head.add(vox(0.62, 0.07, 0.58, 0xffcc4d, 0, HEAD_H / 2 + 0.1, 0)) // gold band
    body.add(vox(0.12, 0.34, 0.03, 0xf4efe4, 0, HIP_Y + BODY_H / 2 + 0.04, BODY_D / 2 + 0.005)) // shirt
    body.add(vox(0.06, 0.28, 0.035, 0xff3d8b, 0, HIP_Y + BODY_H / 2 + 0.02, BODY_D / 2 + 0.015)) // tie
    const bc = pivotAt(0, -armLen - 0.12, 0.02)
    bc.add(vox(0.08, 0.26, 0.34, 0x8a5226, 0, -0.08, 0), vox(0.05, 0.05, 0.12, 0xffcc4d, 0, 0.08, 0))
    armR.add(bc)
  } else if (kind === 'pickpocket') {
    const hood = 0x6c8a7a
    head.add(vox(HEAD_W + 0.12, 0.1, HEAD_D + 0.1, hood, 0, HEAD_H / 2 + 0.04, -0.02))
    head.add(vox(HEAD_W + 0.12, HEAD_H + 0.06, 0.1, hood, 0, 0, -HEAD_D / 2 - 0.04))
    head.add(vox(0.08, HEAD_H + 0.04, HEAD_D + 0.08, hood, -HEAD_W / 2 - 0.03, 0, 0))
    head.add(vox(0.08, HEAD_H + 0.04, HEAD_D + 0.08, hood, HEAD_W / 2 + 0.03, 0, 0))
    for (const x of [-0.1, 0.1]) body.add(vox(0.03, 0.2, 0.03, 0xc6ff3d, x, HIP_Y + BODY_H - 0.12, BODY_D / 2 + 0.02)) // drawstrings
    body.add(vox(0.36, 0.14, 0.04, 0x5a776a, 0, HIP_Y + 0.14, BODY_D / 2 + 0.01)) // pocket
    armL.rotation.set(-0.55, 0, 0.5); armR.rotation.set(-0.55, 0, -0.5)
    armL.children[1].visible = false; armR.children[1].visible = false // hands in the pocket
    head.rotation.x = 0.1
  } else if (kind === 'agent') {
    head.add(vox(HEAD_W + 0.04, 0.16, 0.06, 0x0c0c10, 0, 0.06, fz + 0.05)) // shades over both faces
    head.add(vox(0.05, 0.08, 0.08, 0x0c0c10, -HEAD_W / 2 - 0.02, -0.04, 0.05)) // earpiece
    head.add(vox(0.02, 0.4, 0.02, 0xd8d8de, -HEAD_W / 2 - 0.02, -0.26, -0.02))
  } else {
    head.add(vox(HEAD_W + 0.06, 0.05, 0.42, 0x2fbf71, 0, HEAD_H / 2 - 0.02, HEAD_D / 2)) // visor
    head.add(vox(HEAD_W + 0.06, 0.07, HEAD_D + 0.06, 0x2fbf71, 0, HEAD_H / 2 + 0.02, 0)) // band
    body.add(vox(0.16, BODY_H - 0.06, 0.03, 0xf4efe4, 0, HIP_Y + BODY_H / 2, BODY_D / 2 + 0.005)) // shirt front
    for (const y of [0.12, 0.25, 0.38]) body.add(vox(0.04, 0.04, 0.03, 0xffcc4d, 0.06, HIP_Y + y, BODY_D / 2 + 0.02))
    for (const a of [armL, armR]) a.add(vox(0.17, 0.05, 0.19, 0xff3d8b, 0, -0.14, 0)) // sleeve garters
    const fan = pivotAt(0.02, -armLen - 0.02, 0.1)
    for (let i = 0; i < 5; i++) {
      const c = new THREE.Group()
      c.add(vox(0.16, 0.22, 0.012, i === 2 ? 0xff3d8b : 0xfbf8f0, 0, 0.11, 0.004 * i))
      c.rotation.z = (i - 2) * 0.32
      fan.add(c)
    }
    armL.rotation.x = -1.0
    fan.rotation.x = 0.85
    armL.add(fan)
  }

  bake(root, [root, body, head, armL, armR, legL, legR], maskHalf)

  const rest = { aL: armL.rotation.x, aR: armR.rotation.x }
  const phase = ((h % 1000) / 1000) * Math.PI * 2
  const pace = kind === 'pickpocket' ? 1.3 : kind === 'conman' ? 0.9 : 1
  const swing = kind === 'pickpocket' ? 0.1 : kind === 'sharp' ? 0.3 : 0.6
  const base = new THREE.Color(mask), red = new THREE.Color(0xff2d55)
  return {
    root,
    kind,
    update(t, speed) {
      const w = t * 9 * pace + phase
      const s = Math.sin(w) * 0.6 * speed
      legL.rotation.x = s
      legR.rotation.x = -s
      armL.rotation.x = rest.aL - s * swing
      armR.rotation.x = rest.aR + s * swing
      body.position.y = Math.abs(Math.cos(w)) * 0.045 * speed + Math.sin(t * 2 + phase) * 0.006
      body.rotation.z = Math.sin(w) * 0.04 * speed // a little waddle
      head.rotation.y = (1 - speed) * Math.sin(t * 0.7 + phase) * 0.5
    },
    setExposed(v) {
      maskMat.color.copy(base).lerp(red, v)
      maskMat.emissive.copy(red)
      maskMat.emissiveIntensity = v * 0.8
    },
  }
}
