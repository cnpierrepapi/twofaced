// The block city on twofaced.fun: a bright daytime voxel island (art direction: his reference, 5 Dec), every
// live player walking it as their bad actor. Code only, no model files. Walking rules live in nav.ts (tested).
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { makeActor, type Actor } from './characters'
import { BLOCK, Crowd, LAYOUT, LINES, PITCH, SEATS, TABLE_TOP_R, Walker, tablePoint } from './nav'
import { MARKET_NAMES } from '../lib/markets'

export { SEATS }
export interface CityOptions { mobile: boolean; stills?: boolean }
/** table = market index when the player stands at that market's card table (open round), else they walk. */
export interface Person { wallet: string; extra?: boolean; table?: number; seat?: number }
export interface City {
  setPeople(people: Person[]): void
  flash(wallets: string[]): void
  pick(clientX: number, clientY: number): string | null
  screenOf(wallet: string): { x: number; y: number } | null
  /** true while the pointer is dragging the camera (so a drag doesn't count as a tap). */
  dragging(): boolean
  dispose(): void
}

const EDGE = 2 * PITCH + BLOCK / 2 + 2 // city edge (sand starts)
const ISLAND = EDGE + 6

let seed = 99
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)

function std(color: number, rough = 0.85) { return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0, flatShading: true }) }

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], colors?: number[], shadows = true) {
  const m = new THREE.InstancedMesh(geo, mat, mats.length)
  mats.forEach((x, k) => m.setMatrixAt(k, x))
  if (colors) colors.forEach((c, k) => m.setColorAt(k, new THREE.Color(c)))
  m.castShadow = shadows; m.receiveShadow = true
  return m
}
const M = (x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, ry = 0) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(sx, sy, sz))

// ------------------------------------------------------------------ building walls with framed windows (one shader)

function wallMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, flatShading: true })
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;')
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vec4 wp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
        #endif
        vWPos = (modelMatrix * wp).xyz;
        vWNrm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);`)
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos;
        varying vec3 vWNrm;
        float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (abs(vWNrm.y) < 0.5 && vWPos.y > 1.0) {
          vec2 t = vec2(-vWNrm.z, vWNrm.x);
          float along = dot(vWPos.xz, t);
          vec2 g = vec2(along / 1.1, (vWPos.y - 0.2) / 1.1);
          vec2 f = fract(g);
          float frame = step(0.2, f.x) * step(f.x, 0.8) * step(0.22, f.y) * step(f.y, 0.82);
          float glass = step(0.28, f.x) * step(f.x, 0.72) * step(0.3, f.y) * step(f.y, 0.74);
          float has = step(0.25, h21(floor(g)));
          vec3 glassCol = mix(vec3(0.33, 0.55, 0.72), vec3(0.55, 0.78, 0.92), step(0.6, h21(floor(g) + 3.1)));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.97, 0.96, 0.92), has * frame * (1.0 - glass));
          diffuseColor.rgb = mix(diffuseColor.rgb, glassCol, has * glass);
        }`)
  }
  return m
}

// ------------------------------------------------------------------ sign boards (black plate, coloured letters)

function signTexture(text: string, color: string) {
  const c = document.createElement('canvas')
  c.width = 512; c.height = 144
  const g = c.getContext('2d')!
  g.fillStyle = '#17161c'; g.fillRect(0, 0, 512, 144)
  g.font = '700 98px Anton, Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.fillStyle = color
  g.save(); g.translate(256, 76); g.transform(1, 0, -0.12, 1, 0, 0); g.fillText(text, 0, 0); g.restore()
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

function signBoard(text: string, color: string, w: number) {
  const g = new THREE.Group()
  const plate = std(0x17161c)
  const face = new THREE.Mesh(new THREE.BoxGeometry(w, w * 0.28, 0.12), [plate, plate, plate, plate, new THREE.MeshStandardMaterial({ map: signTexture(text, color), roughness: 0.7 }), plate])
  face.castShadow = true
  g.add(face)
  return g
}

// ------------------------------------------------------------------ the city

export function createCity(canvas: HTMLCanvasElement, opts: CityOptions): City {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: !!opts.stills, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(opts.mobile ? 1.5 : 2, devicePixelRatio))
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap

  const scene = new THREE.Scene()
  const SKY = new THREE.Color(0xbfeaf5)
  scene.background = SKY
  scene.fog = new THREE.Fog(SKY, 90, 190)

  scene.add(new THREE.HemisphereLight(0xe8f7ff, 0xd8c79e, 1.45))
  const sun = new THREE.DirectionalLight(0xfff2da, 2.5)
  sun.position.set(-22, 40, 18)
  sun.castShadow = true
  sun.shadow.mapSize.set(opts.mobile ? 1024 : 2048, opts.mobile ? 1024 : 2048)
  Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 1, far: 120 })
  sun.shadow.bias = -0.0006
  sun.shadow.normalBias = 0.04
  scene.add(sun)

  // water and the island
  const water = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.MeshStandardMaterial({ color: 0x36c3d3, roughness: 0.35, metalness: 0.05 }))
  water.rotation.x = -Math.PI / 2; water.position.y = -0.9
  scene.add(water)
  const sparkles: THREE.Matrix4[] = []
  for (let i = 0; i < 160; i++) { const a = rnd() * Math.PI * 2, r = ISLAND + 2 + rnd() * 60; sparkles.push(M(Math.cos(a) * r, -0.86, Math.sin(a) * r, 0.25 + rnd() * 0.5, 1, 1.2 + rnd() * 2.5, rnd() * Math.PI)) }
  const sparkleMat = new THREE.MeshBasicMaterial({ color: 0xd9fbff, transparent: true, opacity: 0.75 })
  scene.add(instanced(new THREE.BoxGeometry(1, 0.02, 1), sparkleMat, sparkles, undefined, false))

  const sand = std(0xd9b77a), top = std(0xf3e2b6), under = std(0xc9a464)
  const island = new THREE.Mesh(new THREE.BoxGeometry(ISLAND * 2, 1.4, ISLAND * 2), [sand, sand, top, under, sand, sand])
  island.position.y = -0.7
  island.receiveShadow = true
  scene.add(island)

  // paving: cream checker over streets and the plaza (flat, at ground level: no steps, no holes)
  const tiles: THREE.Matrix4[] = [], tileCols: number[] = []
  for (let x = -EDGE; x < EDGE; x += 2) for (let z = -EDGE; z < EDGE; z += 2) {
    const cx = x + 1, cz = z + 1
    const inBlock = LAYOUT.blocks.some((b) => Math.abs(cx - b.x) < BLOCK / 2 && Math.abs(cz - b.z) < BLOCK / 2) && !(Math.abs(cx) < BLOCK / 2 && Math.abs(cz) < BLOCK / 2)
    if (inBlock) continue
    tiles.push(M(cx, 0.01, cz, 1.96, 0.02, 1.96))
    tileCols.push((((x + z) / 2) % 2 + 2) % 2 === 0 ? 0xf6ead0 : 0xeeddb9)
  }
  const box = new THREE.BoxGeometry(1, 1, 1)
  scene.add(instanced(box, std(0xffffff, 0.95), tiles, tileCols, false))

  // grass on every block except the plaza (a thin raised lawn; nobody walks on it)
  const lawns: THREE.Matrix4[] = [], lawnCols: number[] = []
  for (const b of LAYOUT.blocks) {
    if (b.x === 0 && b.z === 0) continue
    for (let gx = -3; gx <= 3; gx += 2) for (let gz = -3; gz <= 3; gz += 2) {
      lawns.push(M(b.x + gx, 0.08, b.z + gz, 2, 0.16, 2))
      lawnCols.push([0x86d65a, 0x7bcd50, 0x90dc63][Math.floor(rnd() * 3)])
    }
  }
  scene.add(instanced(box, std(0xffffff), lawns, lawnCols, false))

  // buildings: pastel walls (windows from the shader), a darker roof cap with an overhang, a door and an awning
  const WALLS = [0xf8d9ae, 0xc6e8cf, 0xd3dcff, 0xffe49a, 0xf9c3cd]
  const ROOFS = [0xe07a4f, 0x4fa07a, 0x6f74d9, 0xe0a83a, 0xd9667e]
  const walls: THREE.Matrix4[] = [], wallCols: number[] = [], roofs: THREE.Matrix4[] = [], roofCols: number[] = []
  const doors: THREE.Matrix4[] = [], awnings: THREE.Matrix4[] = [], awnCols: number[] = []
  for (const b of LAYOUT.buildings) {
    const w = b.x1 - b.x0, d = b.z1 - b.z0, cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2
    walls.push(M(cx, 0.16 + b.h / 2, cz, w, b.h, d)); wallCols.push(WALLS[b.kind])
    roofs.push(M(cx, 0.16 + b.h + 0.18, cz, w + 0.3, 0.36, d + 0.3)); roofCols.push(ROOFS[b.kind])
    // door + awning on the side facing the street
    const bx = Math.round(cx / PITCH) * PITCH, bz = Math.round(cz / PITCH) * PITCH
    const sx = Math.sign(cx - bx) || 1, sz = Math.sign(cz - bz) || 1
    if (rnd() < 0.5) {
      doors.push(M(cx + sx * (w / 2 + 0.01), 0.16 + 0.55, cz, 0.06, 1.1, 0.7))
      awnings.push(M(cx + sx * (w / 2 + 0.25), 0.16 + 1.35, cz, 0.5, 0.1, 1.1)); awnCols.push(ROOFS[(b.kind + 2) % 5])
    } else {
      doors.push(M(cx, 0.16 + 0.55, cz + sz * (d / 2 + 0.01), 0.7, 1.1, 0.06))
      awnings.push(M(cx, 0.16 + 1.35, cz + sz * (d / 2 + 0.25), 1.1, 0.1, 0.5)); awnCols.push(ROOFS[(b.kind + 2) % 5])
    }
  }
  scene.add(instanced(box, wallMaterial(), walls, wallCols))
  scene.add(instanced(box, std(0xffffff, 0.7), roofs, roofCols))
  scene.add(instanced(box, std(0x5a3a2a), doors, undefined, false))
  scene.add(instanced(box, std(0xffffff, 0.6), awnings, awnCols))

  // parks: voxel trees, flowers and rocks in the empty lots; palms on the beach
  const trunks: THREE.Matrix4[] = [], crowns: THREE.Matrix4[] = [], crownCols: number[] = [], flowers: THREE.Matrix4[] = [], flowerCols: number[] = []
  for (const p of LAYOUT.parks) {
    for (let k = 0; k < 2; k++) {
      const x = p.x + (rnd() - 0.5) * 2.2, z = p.z + (rnd() - 0.5) * 2.2, s = 0.8 + rnd() * 0.5
      trunks.push(M(x, 0.16 + 0.6 * s, z, 0.28 * s, 1.2 * s, 0.28 * s))
      crowns.push(M(x, 0.16 + 1.55 * s, z, 1.3 * s, 1.0 * s, 1.3 * s, rnd())); crownCols.push(0x4fb948)
      crowns.push(M(x, 0.16 + 2.2 * s, z, 0.8 * s, 0.6 * s, 0.8 * s, rnd())); crownCols.push(0x62c957)
    }
    for (let k = 0; k < 7; k++) { flowers.push(M(p.x + (rnd() - 0.5) * 3, 0.24, p.z + (rnd() - 0.5) * 3, 0.16, 0.16, 0.16)); flowerCols.push([0xff6b9d, 0xffd23f, 0xffffff, 0xff8a3d][Math.floor(rnd() * 4)]) }
  }
  for (let i = 0; i < 26; i++) {
    const side = Math.floor(rnd() * 4), u = (rnd() - 0.5) * 2 * (ISLAND - 3), v = EDGE + 1.5 + rnd() * 3
    const [x, z] = side === 0 ? [u, v] : side === 1 ? [u, -v] : side === 2 ? [v, u] : [-v, u]
    const s = 0.9 + rnd() * 0.4
    trunks.push(M(x, 1.2 * s, z, 0.3 * s, 2.4 * s, 0.3 * s, rnd()))
    for (let f = 0; f < 4; f++) { const a = f * Math.PI / 2 + rnd() * 0.4; crowns.push(M(x + Math.cos(a) * 0.7 * s, 2.45 * s, z + Math.sin(a) * 0.7 * s, 1.5 * s, 0.14, 0.45 * s, -a)); crownCols.push(0x56c24a) }
  }
  scene.add(instanced(box, std(0x8a5a35), trunks))
  scene.add(instanced(box, std(0xffffff), crowns, crownCols))
  scene.add(instanced(box, std(0xffffff), flowers, flowerCols, false))
  const rockMats: THREE.Matrix4[] = []
  for (let i = 0; i < 18; i++) { const a = rnd() * Math.PI * 2, r = ISLAND - 1 + rnd() * 2; rockMats.push(M(Math.cos(a) * r, -0.1, Math.sin(a) * r, 1 + rnd() * 1.6, 0.8 + rnd() * 1.2, 1 + rnd() * 1.6, rnd() * 3)) }
  scene.add(instanced(new THREE.IcosahedronGeometry(1, 0), std(0x9aa3a6), rockMats))

  // lampposts at the street crossings (corners, off the walking lanes)
  const posts: THREE.Matrix4[] = [], lamps: THREE.Matrix4[] = []
  for (const x of LINES) for (const z of LINES) {
    const px = x + 1.75, pz = z + 1.75
    posts.push(M(px, 1.3, pz, 0.16, 2.6, 0.16), M(px, 0.12, pz, 0.36, 0.24, 0.36))
    lamps.push(M(px, 2.75, pz, 0.36, 0.42, 0.36))
  }
  scene.add(instanced(box, std(0x2a2a33), posts))
  scene.add(instanced(box, new THREE.MeshStandardMaterial({ color: 0xffe9a8, emissive: 0xffd36b, emissiveIntensity: 0.35, roughness: 0.4 }), lamps))

  // the plaza: five card tables, one per market (same colours as the app's market cards), names on boards
  const boards: THREE.Object3D[] = []
  const COLOURS = [['#9b7bff', 0x9b7bff], ['#ffcc4d', 0xffcc4d], ['#5ad1ff', 0x5ad1ff], ['#c6ff3d', 0xc6ff3d], ['#ff8a3d', 0xff8a3d]] as const
  MARKET_NAMES.forEach((name, k) => {
    const [css, col] = COLOURS[k]
    const p = tablePoint(k)
    const t = new THREE.Group()
    t.position.set(p.x, 0, p.z)
    const felt = new THREE.Mesh(new THREE.CylinderGeometry(TABLE_TOP_R - 0.07, TABLE_TOP_R - 0.07, 0.14, 20), std(0x2f9a63, 0.9)); felt.position.y = 0.78; felt.castShadow = true
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(TABLE_TOP_R, TABLE_TOP_R, 0.1, 20), std(col, 0.6)); rim.position.y = 0.72
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.26, 0.72, 8), std(0x3a2a22)); leg.position.y = 0.36; leg.castShadow = true
    t.add(felt, rim, leg)
    const board = signBoard(name.toUpperCase(), css, 2.1)
    board.position.set(0, 2.55, 0)
    boards.push(board)
    const pole = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.8, 0.08), std(0x2a2a33)); pole.position.y = 1.55
    t.add(pole, board)
    scene.add(t)
  })

  // sign boards on walls facing the plaza side
  const words: [string, string][] = [['LIAR?', '#ff3d8b'], ['HONEST?', '#5ad1ff'], ['OVER', '#c6ff3d'], ['UNDER', '#ff3d8b'], ['BLUFF', '#ffcc4d'], ['ALL IN', '#c6ff3d']]
  const centre = (b: { x0: number; x1: number; z0: number; z1: number }) => Math.hypot((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2)
  const near = [...LAYOUT.buildings].filter((b) => b.h > 3).sort((a, b) => centre(a) - centre(b)).filter((_, k) => k % 2 === 0).slice(0, words.length)
  near.forEach((b, k) => {
    const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2
    const xFace = Math.abs(cx) > Math.abs(cz)
    const nx = xFace ? -Math.sign(cx) : 0, nz = xFace ? 0 : -Math.sign(cz)
    const s = signBoard(words[k][0], words[k][1], words[k][0].length > 4 ? 2.6 : 2)
    s.position.set(xFace ? (nx > 0 ? b.x1 : b.x0) + nx * 0.08 : cx, 0.16 + Math.max(2, b.h * 0.7), xFace ? cz : (nz > 0 ? b.z1 : b.z0) + nz * 0.08)
    s.lookAt(s.position.x + nx, s.position.y, s.position.z + nz)
    scene.add(s)
  })

  // ------------------------------------------------------------------ people
  interface Person3D { actor: Actor; walker: Walker; flash: number; turn: number }
  const people = new Map<string, Person3D>()
  const pickables: THREE.Object3D[] = []
  // everyone walks as one crowd (nav.ts): they see each other, pass, queue, and bump instead of walking through
  const crowd = new Crowd([])
  const syncCrowd = () => { crowd.walkers = [...people.values()].map((p) => p.walker) }

  function setPeople(list: Person[]) {
    const want = new Set(list.map((p) => p.wallet))
    for (const [w, p] of people) if (!want.has(w)) {
      scene.remove(p.actor.root)
      pickables.splice(pickables.indexOf(p.actor.root), 1)
      people.delete(w)
    }
    const before = people.size
    for (const p of list) {
      let q = people.get(p.wallet)
      if (!q) {
        const actor = makeActor(p.wallet)
        actor.root.traverse((o) => { o.userData.wallet = p.wallet })
        actor.root.scale.setScalar(1.15)
        const walker = new Walker(Math.floor(Math.random() * 1e9))
        if (p.table != null) walker.placeAt(p.table, p.seat ?? 0) // already at the table when the page opens
        q = { actor, walker, flash: 0, turn: walker.heading }
        people.set(p.wallet, q)
        scene.add(actor.root)
        pickables.push(actor.root)
      }
      if (p.table != null) q.walker.seat(p.table, p.seat ?? 0)
      else q.walker.release()
    }
    if (people.size !== before || crowd.walkers.length !== people.size) syncCrowd()
  }

  // ------------------------------------------------------------------ camera: drag to orbit, pinch / wheel to zoom
  const camera = new THREE.PerspectiveCamera(opts.mobile ? 44 : 34, 1, 0.5, 600)
  const controls = new OrbitControls(camera, canvas)
  controls.target.set(0, 0.6, 0)
  controls.enableDamping = true
  controls.dampingFactor = 0.08
  controls.enablePan = false
  controls.minDistance = 12
  controls.maxDistance = 60
  controls.minPolarAngle = 0.35
  controls.maxPolarAngle = 1.2
  controls.rotateSpeed = 0.7
  controls.autoRotate = !opts.stills
  controls.autoRotateSpeed = 0.35
  let drag = false, downAt = { x: 0, y: 0 }, idleTimer = 0
  const onDown = (e: PointerEvent) => { downAt = { x: e.clientX, y: e.clientY }; drag = false; controls.autoRotate = false; clearTimeout(idleTimer) }
  const onMoveDrag = (e: PointerEvent) => { if (e.buttons && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6) drag = true }
  const onUp = () => { idleTimer = window.setTimeout(() => { controls.autoRotate = !opts.stills }, 6000) }
  canvas.addEventListener('pointerdown', onDown)
  canvas.addEventListener('pointermove', onMoveDrag)
  canvas.addEventListener('pointerup', onUp)

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  resize()
  const portrait = camera.aspect < 1
  const dist = portrait ? 40 : 27
  const az = 0.78, pol = portrait ? 0.82 : 0.95
  camera.position.set(Math.sin(az) * Math.sin(pol) * dist, Math.cos(pol) * dist + 0.6, Math.cos(az) * Math.sin(pol) * dist)
  controls.update()
  const ro = new ResizeObserver(resize)
  ro.observe(canvas)

  // ------------------------------------------------------------------ loop
  const clock = new THREE.Clock()
  const tmpV = new THREE.Vector3()
  const raycaster = new THREE.Raycaster()
  let raf = 0
  function frame() {
    const dt = Math.min(0.05, clock.getDelta())
    const t = clock.elapsedTime
    crowd.step(dt)
    for (const p of people.values()) {
      const r = p.actor.root
      r.position.set(p.walker.pos.x, 0.02, p.walker.pos.z)
      // a bump: a short stagger to the side
      r.rotation.z = p.walker.bumpT > 0 ? Math.sin(p.walker.bumpT * 40) * 0.12 * (p.walker.bumpT / 0.35) : 0
      const d = Math.atan2(Math.sin(p.walker.heading - p.turn), Math.cos(p.walker.heading - p.turn))
      p.turn += d * Math.min(1, dt * 10)
      r.rotation.y = p.turn
      p.actor.update(t, p.walker.moving ? 1 : 0)
      if (p.flash > 0) { p.flash -= dt; p.actor.setExposed(Math.max(0, Math.min(1, p.flash)) * (0.6 + 0.4 * Math.sin(t * 14))) }
    }
    sparkleMat.opacity = 0.55 + 0.25 * Math.sin(t * 1.7)
    for (const b of boards) { b.parent!.getWorldPosition(tmpV); b.rotation.y = Math.atan2(camera.position.x - tmpV.x, camera.position.z - tmpV.z) }
    controls.update()
    renderer.render(scene, camera)
    raf = requestAnimationFrame(frame)
  }
  frame()

  return {
    setPeople,
    flash(wallets) { for (const w of wallets) { const p = people.get(w); if (p) p.flash = 4 } },
    pick(x, y) {
      const r = canvas.getBoundingClientRect()
      raycaster.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), camera)
      const hit = raycaster.intersectObjects(pickables, true)[0]
      return (hit?.object.userData.wallet as string) ?? null
    },
    screenOf(wallet) {
      const p = people.get(wallet)
      if (!p) return null
      const v = p.actor.root.position.clone().add(new THREE.Vector3(0, 1.2, 0)).project(camera)
      const r = canvas.getBoundingClientRect()
      return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height }
    },
    dragging: () => drag,
    dispose() {
      cancelAnimationFrame(raf); ro.disconnect(); controls.dispose(); clearTimeout(idleTimer)
      canvas.removeEventListener('pointerdown', onDown); canvas.removeEventListener('pointermove', onMoveDrag); canvas.removeEventListener('pointerup', onUp)
      renderer.dispose()
    },
  }
}
