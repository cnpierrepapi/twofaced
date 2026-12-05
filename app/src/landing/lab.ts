// Dev-only bench for close-up stills of the characters (not in the production build).
import * as THREE from 'three'
import { KINDS, makeActor } from './characters'

const q = new URLSearchParams(location.search)
const view = q.get('view') ?? 'close' // close | far | back
const t0 = Number(q.get('t') ?? 0.4)
const walk = Number(q.get('walk') ?? 0)
const exposed = Number(q.get('exposed') ?? 0)

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
renderer.setPixelRatio(Math.min(2, devicePixelRatio))
renderer.setSize(innerWidth, innerHeight)
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.0
renderer.shadowMap.type = THREE.PCFShadowMap
renderer.shadowMap.enabled = true
document.body.appendChild(renderer.domElement)

const scene = new THREE.Scene()
scene.background = new THREE.Color(0xbfe9f2)
scene.add(new THREE.HemisphereLight(0xe6f6ff, 0xd9c49a, 1.5))
const key = new THREE.DirectionalLight(0xfff3df, 2.4)
key.position.set(-3, 5, 4); key.castShadow = true
key.shadow.mapSize.set(2048, 2048)
Object.assign(key.shadow.camera, { left: -6, right: 6, top: 6, bottom: -2 })
scene.add(key)
const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: 0xf1e6cc, roughness: 0.95 }))
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground)

const wallets = ['7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU', 'Hp4U9fXg1n2mW8v9QeJd7aLrT3sYbCkZ5pN6uE4oRi1x', 'GeGDqjA2bC3dE4fG5hJ6kL7mN8pQ9rS1tU2vW3xY4zA5', '4JtyvTq9wE8rT7yU6iO5pA4sD3fG2hJ1kL9zX8cV7bN6']
const actors = KINDS.map((k, i) => {
  const a = makeActor(wallets[i], k)
  a.root.position.x = (i - 1.5) * 1.25
  if (view === 'back') a.root.rotation.y = Math.PI
  else a.root.rotation.y = -0.25
  a.update(t0, walk)
  a.setExposed(exposed)
  scene.add(a.root)
  return a
})

const cam = new THREE.PerspectiveCamera(view === 'far' ? 30 : 32, innerWidth / innerHeight, 0.1, 200)
if (view === 'far') { cam.position.set(14, 16, 18); cam.lookAt(0, 0.8, 0) }
else { cam.position.set(0, 2.2, 6.2); cam.lookAt(0, 0.75, 0) }
renderer.render(scene, cam)
;(window as any).__ready = true
void actors
