/* RocketSim 3D engine view.
 *
 * Everything is built from the live design parameters (SI units, 1 scene unit = 1 m):
 *   - thrust chamber: chamber radius from contraction ratio (falls with chamber pressure),
 *     convergent section, throat arcs and a Rao-style parabolic bell sized by expansion ratio
 *   - plume: radius profile and shock-cell spacing follow exit/ambient pressure ratio and exit Mach
 *   - inner liner glow follows chamber temperature, throttle and an axial heat-flux profile
 *   - turbopump speed, vibration and light follow throttle
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const V2 = (x, y) => new THREE.Vector2(x, y);
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const rad = THREE.MathUtils.degToRad;
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const smooth = THREE.MathUtils.smoothstep;

/* ------------------------------------------------------------------ textures */
function canvasTexture(w, h, draw, { srgb = true, repeat = true } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
}

function makeTextures() {
  const tubes = canvasTexture(128, 8, (g, w, h) => {
    for (let x = 0; x < w; x++) {
      const v = 0.5 + 0.5 * Math.cos(2 * Math.PI * x / w);
      const c = Math.round(60 + 195 * Math.pow(v, 0.8));
      g.fillStyle = `rgb(${c},${c},${c})`; g.fillRect(x, 0, 1, h);
    }
  }, { srgb: false });
  tubes.repeat.set(96, 1);

  const hatch = canvasTexture(32, 32, (g, w, h) => {
    g.fillStyle = '#d9dee4'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#6b7684'; g.lineWidth = 2.2;
    for (const o of [-w, 0, w]) { g.beginPath(); g.moveTo(o, h); g.lineTo(o + w, 0); g.stroke(); }
  });
  hatch.repeat.set(170, 170);

  const frost = canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#dfe9f0'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) {
      const a = Math.random() * 0.22;
      g.fillStyle = Math.random() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(150,175,195,${a})`;
      g.beginPath(); g.arc(Math.random() * w, Math.random() * h, Math.random() * 5 + 0.6, 0, 7); g.fill();
    }
  });
  frost.repeat.set(3, 3);

  const brushed = canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 1800; i++) {
      const v = 90 + Math.random() * 90;
      g.strokeStyle = `rgba(${v},${v},${v},0.35)`; g.lineWidth = Math.random() * 1.2 + 0.2;
      const x = Math.random() * w; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + (Math.random() - 0.5) * 6, h); g.stroke();
    }
  }, { srgb: false });
  brushed.repeat.set(4, 2);

  // 1-D emissive ramp indexed by normalised heat flux on the v axis (v = 1 is hottest).
  const heat = canvasTexture(4, 256, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0.00, '#fff3cf'); grad.addColorStop(0.18, '#ffc15a'); grad.addColorStop(0.42, '#e0541c');
    grad.addColorStop(0.70, '#6a1a08'); grad.addColorStop(1.00, '#000000');
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
  }, { repeat: false });
  heat.wrapS = heat.wrapT = THREE.ClampToEdgeWrapping;

  const injector = canvasTexture(1024, 1024, (g, w, h) => {
    g.fillStyle = '#23272c'; g.fillRect(0, 0, w, h);
    const c = w / 2, R = w * 0.47;
    g.strokeStyle = '#3b4249'; g.lineWidth = 6;
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; g.beginPath(); g.moveTo(c, c); g.lineTo(c + Math.cos(a) * R, c + Math.sin(a) * R); g.stroke(); }
    const rings = [[0.16, 6], [0.32, 12], [0.48, 18], [0.64, 24], [0.80, 30], [0.93, 36]];
    for (const [f, n] of rings) for (let i = 0; i < n; i++) {
      const a = (i + (f > 0.5 ? 0.5 : 0)) / n * Math.PI * 2, x = c + Math.cos(a) * R * f, y = c + Math.sin(a) * R * f;
      g.fillStyle = '#9a8a6a'; g.beginPath(); g.arc(x, y, 15, 0, 7); g.fill();
      g.fillStyle = '#08090a'; g.beginPath(); g.arc(x, y, 8, 0, 7); g.fill();
    }
    g.fillStyle = '#9a8a6a'; g.beginPath(); g.arc(c, c, 24, 0, 7); g.fill();
    g.fillStyle = '#08090a'; g.beginPath(); g.arc(c, c, 12, 0, 7); g.fill();
  }, { repeat: false });

  const backdrop = canvasTexture(512, 512, (g, w, h) => {
    const grad = g.createRadialGradient(w * 0.5, h * 0.42, 10, w * 0.5, h * 0.5, w * 0.75);
    grad.addColorStop(0, '#1c232c'); grad.addColorStop(0.6, '#10151b'); grad.addColorStop(1, '#090c10');
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
  }, { repeat: false });

  return { tubes, hatch, frost, brushed, heat, injector, backdrop };
}

function makeMaterials(tx) {
  const std = (o) => new THREE.MeshStandardMaterial(o);
  return {
    steel: std({ color: 0xaab3bd, metalness: 0.92, roughness: 0.34, roughnessMap: tx.brushed }),
    darkSteel: std({ color: 0x3a4149, metalness: 0.85, roughness: 0.48 }),
    blackened: std({ color: 0x1b1e22, metalness: 0.7, roughness: 0.55 }),
    copper: std({ color: 0xc27d4b, metalness: 0.95, roughness: 0.36, bumpMap: tx.tubes, bumpScale: 1.6 }),
    copperPlain: std({ color: 0xb8713f, metalness: 0.95, roughness: 0.32 }),
    brass: std({ color: 0xbc9650, metalness: 0.9, roughness: 0.32 }),
    frost: std({ color: 0x9fb0be, map: tx.frost, metalness: 0.05, roughness: 0.92 }),
    liner: std({ color: 0x24272b, metalness: 0.65, roughness: 0.5, emissive: 0xffffff, emissiveMap: tx.heat,
      emissiveIntensity: 0.0, side: THREE.DoubleSide }),
    cap: std({ color: 0x9aa4b0, map: tx.hatch, metalness: 0.1, roughness: 0.85, side: THREE.DoubleSide }),
    injectorFace: std({ color: 0xffffff, map: tx.injector, metalness: 0.7, roughness: 0.45, side: THREE.DoubleSide }),
    rotor: std({ color: 0xcfd6dd, metalness: 1.0, roughness: 0.22 }),
    actuator: std({ color: 0x59616b, metalness: 0.85, roughness: 0.4 }),
    rod: std({ color: 0xd6dbe0, metalness: 1.0, roughness: 0.15 }),
  };
}

/* ------------------------------------------------------------------ geometry helpers */
function disposeTree(obj) {
  obj.traverse(o => { if (o.geometry) o.geometry.dispose(); });
  while (obj.children.length) obj.remove(obj.children[0]);
}

/** Surface of revolution from an ascending-y profile of {r,y}. `half` keeps only the z<=0 half. */
function lathe(pts, { half = false, segments = 128, mat, inward = false, uvY = null, castShadow = true }) {
  const list = inward ? pts.slice().reverse() : pts;
  const g = new THREE.LatheGeometry(list.map(p => V2(p.r, p.y)), segments,
    half ? Math.PI / 2 : 0, half ? Math.PI : Math.PI * 2);
  if (uvY) {                                   // custom v coordinate per profile point (heat-map lookup)
    const n = list.length, uv = g.attributes.uv;
    for (let i = 0; i <= segments; i++) for (let j = 0; j < n; j++) uv.setY(i * n + j, uvY[inward ? n - 1 - j : j]);
    uv.needsUpdate = true;
  }
  const m = new THREE.Mesh(g, mat); m.castShadow = castShadow; m.receiveShadow = true;
  return m;
}

/** Hatched section faces for a wall polygon given on the +x side; mirrored for -x. */
function sectionCaps(poly, mats) {
  const group = new THREE.Group();
  for (const s of [1, -1]) {
    const shape = new THREE.Shape(poly.map(p => V2(p.r * s, p.y)));
    group.add(new THREE.Mesh(new THREE.ShapeGeometry(shape), mats.cap));
  }
  return group;
}

function torusAt(R, tube, y, mat, half, arcFull = true) {
  const g = new THREE.TorusGeometry(R, tube, 10, 96, half ? Math.PI : Math.PI * 2);
  if (half) g.rotateZ(Math.PI);
  g.rotateX(Math.PI / 2);
  const m = new THREE.Mesh(g, mat); m.position.y = y; m.castShadow = true; m.receiveShadow = true;
  return m;
}

function tubeAlong(points, radius, mat, segs = 64) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  const m = new THREE.Mesh(new THREE.TubeGeometry(curve, segs, radius, 14, false), mat);
  m.castShadow = true; m.receiveShadow = true;
  return { mesh: m, curve };
}

function profileAt(arr, y) {                    // arr ascending in y
  if (y <= arr[0].y) return arr[0].r;
  for (let i = 1; i < arr.length; i++) if (y <= arr[i].y) {
    const a = arr[i - 1], b = arr[i], f = (y - a.y) / Math.max(1e-9, b.y - a.y);
    return lerp(a.r, b.r, f);
  }
  return arr[arr.length - 1].r;
}

/** Thrust-chamber inner contour, ascending y: exit -> bell -> throat -> convergent -> chamber top. */
function chamberProfile({ rt, Rc, Lcyl, eps }) {
  const R1 = 1.5 * rt, R2 = 0.382 * rt;
  const alpha = rad(30), thetaN = rad(28), thetaE = rad(8);
  const up = [];
  for (let i = 0; i <= 10; i++) { const f = i / 10 * alpha; up.push({ r: rt + R1 * (1 - Math.cos(f)), y: R1 * Math.sin(f) }); }
  const p1 = up[up.length - 1];
  Rc = Math.max(Rc, p1.r * 1.25);
  const t = (Rc - p1.r) / Math.sin(alpha);
  for (let i = 1; i <= 6; i++) { const s = t * i / 6; up.push({ r: p1.r + s * Math.sin(alpha), y: p1.y + s * Math.cos(alpha) }); }
  const yc = up[up.length - 1].y;
  up.push({ r: Rc, y: yc + Lcyl * 0.5 }); up.push({ r: Rc, y: yc + Lcyl });

  const down = [];
  for (let i = 1; i <= 10; i++) { const f = i / 10 * thetaN; down.push({ r: rt + R2 * (1 - Math.cos(f)), y: -R2 * Math.sin(f) }); }
  const N = down[down.length - 1], dN = -N.y;
  const Re = rt * Math.sqrt(eps);
  const Lb = Math.max(0.8 * (Re - rt) / Math.tan(rad(15)), dN * 3);
  const tN = Math.tan(thetaN), tE = Math.tan(thetaE);
  let dQ = (Re - N.r - tE * Lb + tN * dN) / (tN - tE);
  if (!(dQ > dN && dQ < Lb)) dQ = (dN + Lb) / 2;
  const rQ = N.r + tN * (dQ - dN);
  const bell = [];
  for (let i = 1; i <= 56; i++) {
    const s = i / 56, a = (1 - s) * (1 - s), b = 2 * (1 - s) * s, c = s * s;
    bell.push({ r: a * N.r + b * rQ + c * Re, y: -(a * dN + b * dQ + c * Lb) });
  }
  const pts = [...bell.reverse(), ...down.reverse(), ...up];
  return { pts, Rc, Re, Lb, yTop: yc + Lcyl, yThroat: 0 };
}

function offsetProfile(pts, thick) {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let dr = b.r - a.r, dy = b.y - a.y; const l = Math.hypot(dr, dy) || 1; dr /= l; dy /= l;
    const nr = dy, ny = -dr;                      // outward normal for an ascending profile
    const th = typeof thick === 'function' ? thick(p) : thick;
    return { r: p.r + nr * th, y: p.y + ny * th };
  });
}

/* ------------------------------------------------------------------ plume shader */
const plumeVert = /* glsl */`
uniform float uRe, uLen, uG, uSpread, uCellP, uCellA, uCellDecay, uCore;
varying float vS; varying float vT; varying vec3 vN; varying vec3 vV; varying float vWY; varying vec2 vUv;
float prof(float t){
  float grow = uG * (1.0 - exp(-t / 1.5));
  float cell = uCellA * sin(6.2831853 * t / uCellP) * exp(-t * uCellDecay);
  return max(0.3, (1.0 + grow + uSpread * t) * (1.0 + cell));
}
void main(){
  float s = clamp(-position.y, 0.0, 1.0);
  float sAbs = s * uLen;
  float t = sAbs / uRe;
  vec2 dir = length(position.xz) > 1e-5 ? normalize(position.xz) : vec2(1.0, 0.0);
  float taper = 1.0 - 0.55 * smoothstep(0.7, 1.0, s);
  float rad = uRe * prof(t) * uCore * taper;
  vec3 p = vec3(dir.x * rad, -sAbs, dir.y * rad);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vN = normalize(normalMatrix * vec3(dir.x, 0.12, dir.y));
  vV = normalize(-mv.xyz);
  vS = s; vT = t; vUv = uv;
  vWY = (modelMatrix * vec4(p, 1.0)).y;
  gl_Position = projectionMatrix * mv;
}`;

const plumeFrag = /* glsl */`
uniform vec3 uHot, uCool;
uniform float uTime, uAlpha, uFloorY, uCellP, uCellA, uFlow, uBoost, uSoot;
varying float vS; varying float vT; varying vec3 vN; varying vec3 vV; varying float vWY; varying vec2 vUv;
float h3(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float n3(vec3 x){
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z);
}
void main(){
  if (vWY < uFloorY) discard;
  float facing = abs(dot(normalize(vN), normalize(vV)));
  float body = pow(facing, 1.25);
  float ang = vUv.x * 6.2831853;
  vec3 q = vec3(cos(ang) * 1.6, vS * 11.0 - uTime * uFlow, sin(ang) * 1.6);
  float n = 0.62 * n3(q) + 0.38 * n3(q * 2.7 + 5.0);
  float cell = pow(0.5 + 0.5 * cos(6.2831853 * vT / uCellP), 6.0) * (0.35 + 6.0 * uCellA) * exp(-vT * 0.09);
  float fade = pow(1.0 - smoothstep(0.0, 1.0, vS), 1.35);
  float head = smoothstep(0.0, 0.04, vS);
  float inten = (0.25 + 1.15 * n) * body * fade * head * (1.0 + cell * 2.6);
  vec3 col = mix(uCool, uHot, clamp(inten * 0.7 + cell * 0.7 - 0.12, 0.0, 1.0));
  col = mix(col, col * vec3(0.55, 0.38, 0.30), uSoot * smoothstep(0.25, 0.9, vS));
  gl_FragColor = vec4(col * uBoost, clamp(inten * uAlpha, 0.0, 1.0));
}`;

function makePlume(sharedGeo, { core = 1.0 } = {}) {
  const m = new THREE.ShaderMaterial({
    vertexShader: plumeVert, fragmentShader: plumeFrag,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: {
      uRe: { value: 0.4 }, uLen: { value: 4 }, uG: { value: 0 }, uSpread: { value: 0.05 }, uCellP: { value: 2.6 },
      uCellA: { value: 0.08 }, uCellDecay: { value: 0.12 }, uCore: { value: core }, uTime: { value: 0 },
      uAlpha: { value: 0.6 }, uFloorY: { value: -20 }, uFlow: { value: 7 }, uBoost: { value: 1.6 }, uSoot: { value: 0.2 },
      uHot: { value: new THREE.Color(1, 0.9, 0.7) }, uCool: { value: new THREE.Color(1, 0.45, 0.12) },
    },
  });
  const mesh = new THREE.Mesh(sharedGeo, m);
  mesh.frustumCulled = false; mesh.renderOrder = 5;
  return mesh;
}

/* ------------------------------------------------------------------ floor */
function makeFloor() {
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uGlow: { value: 0 }, uGlowR: { value: 1 } },
    vertexShader: `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      varying vec2 vP; uniform float uGlow, uGlowR;
      void main(){
        float r = length(vP);
        float ang = atan(vP.y, vP.x);
        float ring = smoothstep(0.03, 0.0, abs(fract(r / 1.0 + 0.5) - 0.5)) * 0.55;
        float spokes = smoothstep(0.012, 0.0, abs(fract(ang / 0.2617994 + 0.5) - 0.5) * r * 0.2617994 * 0.9) * 0.4;
        float line = max(ring, spokes);
        float fade = 1.0 - smoothstep(3.0, 11.0, r);
        vec3 col = vec3(0.24, 0.33, 0.43) * line + vec3(0.03, 0.04, 0.05);
        float g = exp(-pow(r / uGlowR, 2.0)) * uGlow;
        col += vec3(1.0, 0.5, 0.16) * g;
        gl_FragColor = vec4(col, (0.18 + line * 0.8) * fade + g * 0.7);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(12, 96), m);
  mesh.rotation.x = -Math.PI / 2; mesh.renderOrder = 1;
  return mesh;
}

/* ------------------------------------------------------------------ view */
const PROPELLANT_LOOK = {
  lox_rp1: { hot: [1.0, 0.78, 0.45], cool: [1.0, 0.36, 0.06], soot: 0.55, alpha: 0.95, boost: 0.95 },
  lox_ch4: { hot: [0.72, 0.84, 1.0], cool: [1.0, 0.5, 0.2], soot: 0.12, alpha: 0.80, boost: 0.95 },
  lox_lh2: { hot: [0.7, 0.8, 1.0], cool: [0.34, 0.48, 1.0], soot: 0.0, alpha: 0.5, boost: 0.9 },
};

export class EngineView {
  constructor(host, overlay) {
    this.host = host; this.overlay = overlay;
    this.opts = { section: false, labels: true, gimbal: false, rotate: false };
    this.design = null; this.perf = null;
    this.cur = { g: 0, alpha: 0.9, len: 4, thr: 1, cellA: 0.08 };
    this.target = { ...this.cur };
    this.callouts = []; this.calloutText = {};
    this.tune = { bloom: 1, plume: 1 };
    this.pr = Math.min(window.devicePixelRatio || 1, 2); this._ema = 0.016; this._frames = 0;
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const r = this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 0.9;
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    host.appendChild(r.domElement);

    this.scene = new THREE.Scene();
    this.tx = makeTextures(); this.mat = makeMaterials(this.tx);
    this.scene.background = this.tx.backdrop;
    const pm = new THREE.PMREMGenerator(r);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;

    this.camera = new THREE.PerspectiveCamera(32, 1, 0.05, 200);
    this.controls = new OrbitControls(this.camera, r.domElement);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.8; this.controls.maxDistance = 40; this.controls.maxPolarAngle = Math.PI * 0.98;
    this.controls.autoRotateSpeed = 0.9;
    this.controls.addEventListener('start', () => { this.userMoved = true; this._goal = null; });

    const key = this.key = new THREE.DirectionalLight(0xfff4e8, 1.7);
    key.position.set(4, 7, 6); key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02;
    Object.assign(key.shadow.camera, { left: -4, right: 4, top: 5, bottom: -5, near: 1, far: 25 });
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x8fb4ff, 1.4); rim.position.set(-6, 3, -4); this.scene.add(rim);
    this.exitLight = new THREE.PointLight(0xff8a3c, 0, 9, 2); this.scene.add(this.exitLight);

    // Fixed frame (thrust structure) and gimballed engine
    this.frameGroup = new THREE.Group(); this.scene.add(this.frameGroup);
    this.pivot = new THREE.Group(); this.scene.add(this.pivot);
    this.eng = new THREE.Group(); this.pivot.add(this.eng);
    this.floor = makeFloor(); this.scene.add(this.floor);

    const plumeGeo = new THREE.CylinderGeometry(1, 1, 1, 72, 90, true); plumeGeo.translate(0, -0.5, 0);
    this.plumeOuter = makePlume(plumeGeo, { core: 1.0 });
    this.plumeCore = makePlume(plumeGeo, { core: 0.5 });
    this.plumeCore.material.uniforms.uBoost.value = 2.2; this.plumeCore.material.side = THREE.FrontSide;
    this.ggPlume = makePlume(plumeGeo, { core: 1.0 });
    this.eng.add(this.plumeOuter, this.plumeCore, this.ggPlume);

    const comp = this.composer = new EffectComposer(r, new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: 4 }));
    comp.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(2, 2), 0.3, 0.35, 0.92);
    comp.addPass(this.bloom); comp.addPass(new OutputPass());

    this.clock = new THREE.Clock();
    this.buildOverlay();
    this._ro = new ResizeObserver(() => this.resize()); this._ro.observe(host);
    this.resize();
    this.frameNext = true;
    r.setAnimationLoop(() => this.tick());
  }

  /* ---------- public API ---------- */
  setOptions(o) { Object.assign(this.opts, o); this.controls.autoRotate = !!this.opts.rotate && !this.reduceMotion;
    this.overlayRoot.style.display = this.opts.labels ? '' : 'none';
    if (this.design) this.rebuild(); }

  setCalloutText(map) { this.calloutText = map; }

  /** Geometry-affecting parameters; cheap enough to call on every slider event. */
  setDesign(d) {
    const keyOf = x => [x.propellant, x.pc, x.eps, x.dt].join('|');
    const geomChanged = !this.design || keyOf(this.design) !== keyOf(d);
    this.design = { ...d };
    if (geomChanged) this.rebuild();
    this.updateDynamics();
  }

  /** Solver output (pressures, Mach, temperature). */
  setPerf(p) { this.perf = p; this.updateDynamics(); }

  resetView() { this.userMoved = false; this.frameCamera(true); }

  /* ---------- sizing ---------- */
  resize() {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
    this.composer.setSize(w, h); this.bloom.setSize(w, h);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.W = w; this.H = h;
  }

  /** Camera pose that fits the whole engine (and the first metre of plume) in view. */
  fitPose() {
    const g = this.geo;
    const top = g.pivotY + 0.42 * g.k;
    let bot = -g.Lb - 0.75; bot -= 0.18 * (top - bot);            // room for the plume and the readout bar overlay
    const cy = (top + bot) / 2, hgt = top - bot, fov = rad(this.camera.fov);
    const dV = (hgt / 2) / Math.tan(fov / 2);
    const dH = (g.xTP + g.k * 0.55) / (Math.tan(fov / 2) * this.camera.aspect);
    return { cy, dist: Math.max(dV, dH) * 1.06, tx: g.xTP * 0.25 };
  }

  frameCamera(smooth = false) {
    if (!this.geo) return;
    const f = this.fitPose(), dir = V3(0.34, 0.10, 1).normalize();
    const pos = V3(0, f.cy, 0).addScaledVector(dir, f.dist);
    this._fit = f; this.userMoved = false;
    this._goal = { pos, tgt: V3(f.tx, f.cy, 0), t: 0 };
    if (!smooth) { this.camera.position.copy(pos); this.controls.target.copy(this._goal.tgt); this._goal = null; }
  }

  /** After a geometry change: re-fit if the user has not orbited yet, otherwise rescale their view to match. */
  refit() {
    if (!this._fit) return this.frameCamera(false);
    if (!this.userMoved) return this.frameCamera(true);
    const f = this.fitPose(), o = this._fit, ratio = f.dist / o.dist;
    const off = this.camera.position.clone().sub(this.controls.target).multiplyScalar(ratio);
    const tgt = this.controls.target.clone(); tgt.y += f.cy - o.cy;
    this._goal = { pos: tgt.clone().add(off), tgt, t: 0 }; this._fit = f;
  }

  /* ---------- build ---------- */
  rebuild() {
    const d = this.design; if (!d) return;
    disposeTree(this.eng); disposeTree(this.frameGroup);
    this.eng.add(this.plumeOuter, this.plumeCore, this.ggPlume);
    this.rotors = []; this.actuators = []; this.callouts.forEach(c => c.el.remove()); this.callouts = [];
    this.leaders.innerHTML = '';
    const M = this.mat, half = this.opts.section, E = this.eng;
    const rt = d.dt / 2, k = clamp(rt / 0.1, 0.6, 2.6);
    const CR = 6.0 - 3.0 * clamp((d.pc - 50) / 250, 0, 1);     // contraction ratio falls with chamber pressure
    const prof = chamberProfile({ rt, Rc: rt * Math.sqrt(CR), Lcyl: rt * Math.sqrt(CR) * 1.6, eps: d.eps });
    const { Rc, Re, Lb, yTop, pts } = prof;
    const tw = Math.max(0.014, 0.2 * rt);
    const outer = offsetProfile(pts, p => tw * (1 + 0.25 * Math.exp(-Math.pow(p.y / (2.2 * rt), 2))));
    const Rj = Rc + tw;
    const heat = pts.map(p => {
      const x = p.y / rt;
      return clamp(0.10 + 0.9 * Math.exp(-Math.pow(x / (x >= 0 ? 1.9 : 3.0), 2)), 0, 1);
    });

    // --- liner (inside), jacket (outside), exit and top lips
    this.liner = lathe(pts, { half, mat: M.liner, inward: true, uvY: heat, segments: 144, castShadow: false });
    E.add(this.liner);
    const iThroat = pts.findIndex(p => p.y >= 0);
    E.add(lathe(outer.slice(0, iThroat + 1), { half, mat: M.copper, segments: 144 }));
    E.add(lathe(outer.slice(iThroat), { half, mat: M.steel, segments: 144 }));
    const lip = (a, b) => lathe([a, b], { half, mat: M.steel, segments: 96 });
    E.add(lip(pts[0], outer[0]));
    const wallPoly = [...pts, ...outer.slice().reverse()];
    if (half) E.add(sectionCaps(wallPoly, M));

    // --- hoop bands and manifolds
    const bandY = [-0.18, -0.38, -0.58, -0.78].map(f => -Lb * (-f)).filter(y => y < -0.1 * rt);
    for (const y of bandY) E.add(torusAt(profileAt(outer, y) + 0.004 * k, 0.007 * k, y, M.darkSteel, half));
    E.add(torusAt(profileAt(outer, yTop * 0.55) + 0.006 * k, 0.012 * k, yTop * 0.55, M.darkSteel, half));
    const yMan = -Lb + 0.045 * k, rMan = profileAt(outer, yMan) + 0.035 * k;
    E.add(torusAt(rMan, 0.032 * k, yMan, M.copperPlain, half));
    const yMan2 = yTop - 0.05 * k, rMan2 = profileAt(outer, yMan2) + 0.022 * k;
    E.add(torusAt(rMan2, 0.02 * k, yMan2, M.copperPlain, half));

    // --- injector plate, face, head dome
    const plateT = 0.06 * k, yP = yTop;
    const Rh = Rj + 0.015 * k, h1 = 0.05 * k, hE = 0.55 * Rh, tH = 0.012 * k, yApex = yP + plateT + h1 + hE;
    const plate = [{ r: 0, y: yP }, { r: Rj, y: yP }, { r: Rj, y: yP + plateT }, { r: 0, y: yP + plateT }];
    E.add(lathe([{ r: 0, y: yP + plateT }, { r: Rj, y: yP + plateT }, { r: Rj, y: yP }], { half, mat: M.darkSteel, segments: 96 }));
    if (half) E.add(sectionCaps(plate, M));
    const face = new THREE.Mesh(new THREE.CircleGeometry(Rc * 0.995, 96, half ? Math.PI : 0, half ? Math.PI : Math.PI * 2), M.injectorFace);
    face.rotation.x = Math.PI / 2; face.position.y = yP - 0.001; E.add(face);

    const dome = (rr, y0, hh, hEl) => {
      const o = [{ r: rr, y: y0 }, { r: rr, y: y0 + hh }];
      for (let i = 1; i <= 24; i++) { const f = i / 24 * Math.PI / 2; o.push({ r: rr * Math.cos(f), y: y0 + hh + hEl * Math.sin(f) }); }
      return o;
    };
    const domeO = dome(Rh, yP + plateT, h1, hE), domeI = dome(Rh - tH, yP + plateT, h1, hE - tH);
    E.add(lathe(domeO, { half, mat: M.steel, segments: 128 }));
    E.add(lathe(domeI, { half, mat: M.darkSteel, segments: 128, castShadow: false }));
    if (half) E.add(sectionCaps([...domeO, ...domeI.slice().reverse()], M));
    const yDome = r => yP + plateT + h1 + hE * Math.sqrt(Math.max(0, 1 - (r / Rh) * (r / Rh)));
    E.add(lathe([{ r: Rh, y: yP + plateT + 0.004 }, { r: Rh + 0.012 * k, y: yP + plateT + 0.004 }, { r: Rh + 0.012 * k, y: yP + plateT - 0.014 * k }, { r: Rh, y: yP + plateT - 0.014 * k }], { half, mat: M.darkSteel, segments: 96 }));

    // injector elements visible inside the dome (section view) and flange bolts
    const posts = [], bolts = [];
    for (const [f, n] of [[0.18, 6], [0.4, 12], [0.62, 18], [0.84, 24]]) for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2, x = Math.cos(a) * Rc * f, z = Math.sin(a) * Rc * f;
      if (!half || z <= 0.0001) posts.push([x, z]);
    }
    for (let i = 0; i < 28; i++) { const a = i / 28 * Math.PI * 2, x = Math.cos(a) * (Rj - 0.012 * k), z = Math.sin(a) * (Rj - 0.012 * k); if (!half || z <= 0.0001) bolts.push([x, z]); }
    if (posts.length) {
      const im = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.006 * k, 0.006 * k, h1 + hE * 0.55, 8), M.brass, posts.length);
      const mtx = new THREE.Matrix4();
      posts.forEach(([x, z], i) => { mtx.setPosition(x, yP + plateT + (h1 + hE * 0.55) / 2, z); im.setMatrixAt(i, mtx); });
      E.add(im);
    }
    if (bolts.length) {
      const im = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.0075 * k, 0.0075 * k, 0.012 * k, 8), M.brass, bolts.length);
      const mtx = new THREE.Matrix4();
      bolts.forEach(([x, z], i) => { mtx.setPosition(x, yP + plateT + 0.008 * k, z); im.setMatrixAt(i, mtx); });
      E.add(im);
    }
    // igniter boss on the -x side of the chamber
    const yIg = yTop * 0.78, rIg = profileAt(outer, yIg);
    const boss = new THREE.Mesh(new THREE.CylinderGeometry(0.022 * k, 0.026 * k, 0.07 * k, 20), M.darkSteel);
    boss.rotation.z = Math.PI / 2; boss.position.set(-(rIg + 0.03 * k), yIg, 0); boss.castShadow = true; E.add(boss);
    const cable = tubeAlong([V3(-(rIg + 0.065 * k), yIg, 0), V3(-(rIg + 0.12 * k), yIg + 0.05 * k, 0.04 * k), V3(-(rIg + 0.1 * k), yIg + 0.16 * k, 0.05 * k)], 0.005 * k, M.blackened, 24);
    E.add(cable.mesh);

    // --- turbopump assembly (vertical shaft, outboard of the chamber on +x)
    const xTP = Rh + 0.33 * k, tp = new THREE.Group(); tp.position.set(xTP, 0, 0); E.add(tp);
    const yLox = 0.5 * k, yFuel = 0.06 * k, yTurb = -0.09 * k;
    const volute = (R, sq, y, mat) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(R, 48, 32), mat); m.scale.set(1, sq, 1); m.position.y = y; m.castShadow = true; m.receiveShadow = true; tp.add(m);
      const rg = new THREE.Mesh(new THREE.TorusGeometry(R * 0.98, 0.012 * k, 8, 56), M.darkSteel); rg.rotation.x = Math.PI / 2; rg.position.y = y; tp.add(rg);
    };
    volute(0.2 * k, 0.62, yLox, M.frost);
    volute(0.15 * k, 0.7, yFuel, M.steel);
    const cyl = (r1, r2, h, y, mat, seg = 40) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, seg), mat); m.position.y = y; m.castShadow = true; m.receiveShadow = true; tp.add(m); return m; };
    cyl(0.085 * k, 0.085 * k, 0.1 * k, yLox - 0.19 * k, M.darkSteel);
    cyl(0.12 * k, 0.12 * k, 0.1 * k, yTurb + 0.06 * k, M.steel);
    cyl(0.135 * k, 0.12 * k, 0.07 * k, yTurb - 0.02 * k, M.darkSteel);
    cyl(0.14 * k, 0.14 * k, 0.012 * k, yTurb + 0.115 * k, M.darkSteel);
    // exposed rotor cage: spinning bladed disc behind slotted guard bars
    const yCage = (yLox - 0.19 * k + yFuel) / 2 + 0.035 * k, cageH = 0.2 * k;
    for (let i = 0; i < 10; i++) {
      const a = i / 10 * Math.PI * 2, bar = new THREE.Mesh(new THREE.CylinderGeometry(0.0075 * k, 0.0075 * k, cageH, 8), M.darkSteel);
      bar.position.set(Math.cos(a) * 0.105 * k, yCage, Math.sin(a) * 0.105 * k); tp.add(bar);
    }
    for (const dy of [-cageH / 2, cageH / 2]) cyl(0.115 * k, 0.115 * k, 0.012 * k, yCage + dy, M.darkSteel, 40);
    const rotor = new THREE.Group(); rotor.position.y = yCage; tp.add(rotor);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.03 * k, 0.03 * k, cageH * 0.95, 24), M.rotor); rotor.add(hub);
    for (const dy of [-0.045 * k, 0.045 * k]) {
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.085 * k, 0.085 * k, 0.008 * k, 40), M.rotor); disc.position.y = dy; rotor.add(disc);
      for (let i = 0; i < 20; i++) {
        const a = i / 20 * Math.PI * 2, bl = new THREE.Mesh(new THREE.BoxGeometry(0.05 * k, 0.03 * k, 0.004 * k), M.rotor);
        bl.position.set(Math.cos(a) * 0.075 * k, dy, Math.sin(a) * 0.075 * k); bl.rotation.y = -a + 0.5; bl.rotation.z = 0.35; rotor.add(bl);
      }
    }
    const blur = new THREE.Mesh(new THREE.CylinderGeometry(0.1 * k, 0.1 * k, cageH * 0.7, 40, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xaecbe6, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    blur.position.y = yCage; tp.add(blur);
    this.rotors.push({ rotor, blur });

    // gas generator and turbine inlet
    const gg = new THREE.Mesh(new THREE.CylinderGeometry(0.055 * k, 0.05 * k, 0.25 * k, 28), M.darkSteel);
    gg.rotation.z = Math.PI / 2; gg.position.set(0.3 * k, yTurb + 0.07 * k, 0.03 * k); gg.castShadow = true; tp.add(gg);
    const ggHead = new THREE.Mesh(new THREE.SphereGeometry(0.058 * k, 24, 16), M.steel); ggHead.position.set(0.43 * k, yTurb + 0.07 * k, 0.03 * k); tp.add(ggHead);
    tp.add(tubeAlong([V3(0.18 * k, yTurb + 0.07 * k, 0.03 * k), V3(0.12 * k, yTurb + 0.07 * k, 0.03 * k), V3(0.1 * k, yTurb + 0.04 * k, 0.0)], 0.022 * k, M.darkSteel, 16).mesh);

    // --- plumbing
    const place = (curve, r, mat, flangeEvery = 0) => { E.add(curve.mesh); return curve; };
    // LOX line: pump discharge -> injector head
    const dIn = Rh * 0.52, loxPath = [V3(xTP - 0.19 * k, yLox + 0.01 * k, 0), V3(xTP - 0.3 * k, yLox + 0.06 * k, 0),
      V3(Rh + 0.1 * k, yDome(Rh * 0.92) + 0.11 * k, 0), V3(dIn + 0.05 * k, yDome(dIn) + 0.07 * k, 0), V3(dIn, yDome(dIn) + 0.012 * k, 0)];
    const lox = tubeAlong(loxPath, 0.034 * k, M.frost, 90); E.add(lox.mesh);
    for (const t of [0.22, 0.45, 0.7, 0.93]) { const p = lox.curve.getPointAt(t), tg = lox.curve.getTangentAt(t);
      const fl = new THREE.Mesh(new THREE.TorusGeometry(0.04 * k, 0.008 * k, 8, 24), M.darkSteel);
      fl.position.copy(p); fl.quaternion.setFromUnitVectors(V3(0, 0, 1), tg); fl.castShadow = true; E.add(fl); }
    // LOX inlet duct (top of the pump) with bend
    const inlet = tubeAlong([V3(xTP, yLox + 0.12 * k, 0), V3(xTP, yLox + 0.3 * k, 0), V3(xTP + 0.12 * k, yLox + 0.4 * k, 0), V3(xTP + 0.32 * k, yLox + 0.42 * k, 0)], 0.05 * k, M.frost, 60);
    E.add(inlet.mesh);
    // fuel supply: pump -> exit manifold along the bell
    const fuelPts = [V3(xTP - 0.12 * k, yFuel - 0.05 * k, 0.04 * k)];
    for (const f of [0.0, 0.2, 0.45, 0.7, 0.92]) {
      const y = lerp(-0.2 * k, yMan + 0.03 * k, f); fuelPts.push(V3(profileAt(outer, y) + 0.09 * k, y, 0.075 * k * (1 - f)));
    }
    fuelPts.push(V3(rMan + 0.01 * k, yMan + 0.01 * k, 0));
    const fuel = tubeAlong(fuelPts, 0.026 * k, M.copperPlain, 100); E.add(fuel.mesh);
    // fuel transfer: chamber jacket manifold -> head, on -x
    const trans = tubeAlong([V3(-(rMan2 + 0.01 * k), yMan2, 0), V3(-(Rh + 0.09 * k), yMan2 + 0.1 * k, 0), V3(-(Rh * 0.8), yP + plateT + h1 + 0.1 * k, 0), V3(-Rh * 0.5, yDome(Rh * 0.5) + 0.012 * k, 0)], 0.022 * k, M.copperPlain, 60);
    E.add(trans.mesh);
    // turbine exhaust duct -> outlet near mid-bell
    const yOut = -Lb * 0.7, exPts = [V3(xTP, yTurb - 0.1 * k, -0.02 * k)];
    for (const f of [0.15, 0.4, 0.7, 1.0]) { const y = lerp(yTurb - 0.3 * k, yOut, f); exPts.push(V3(profileAt(outer, y) + 0.2 * k, y, -0.07 * k)); }
    const ex = tubeAlong(exPts, 0.035 * k, M.blackened, 80); E.add(ex.mesh);
    const exEnd = exPts[exPts.length - 1];
    const outlet = new THREE.Mesh(new THREE.CylinderGeometry(0.05 * k, 0.038 * k, 0.05 * k, 28, 1, true), M.darkSteel); outlet.position.set(exEnd.x, exEnd.y - 0.02 * k, exEnd.z); outlet.material = M.darkSteel; E.add(outlet);
    this.ggPlume.position.copy(V3(exEnd.x, exEnd.y - 0.04 * k, exEnd.z));

    // --- fixed structure + gimbal
    const pivotY = yApex + 0.1 * k;
    const F = this.frameGroup;
    const plateF = new THREE.Mesh(new THREE.CylinderGeometry(Rh + 0.62 * k, Rh + 0.62 * k, 0.05 * k, 72), M.darkSteel); plateF.position.y = pivotY + 0.23 * k; plateF.castShadow = true; F.add(plateF);
    for (let i = 0; i < 20; i++) { const a = i / 20 * Math.PI * 2, b = new THREE.Mesh(new THREE.CylinderGeometry(0.01 * k, 0.01 * k, 0.02 * k, 8), M.brass);
      b.position.set(Math.cos(a) * (Rh + 0.55 * k), pivotY + 0.26 * k, Math.sin(a) * (Rh + 0.55 * k)); F.add(b); }
    const block = new THREE.Mesh(new THREE.CylinderGeometry(0.075 * k, 0.1 * k, 0.12 * k, 36), M.steel); block.position.y = pivotY + 0.16 * k; block.castShadow = true; F.add(block);
    const sph = new THREE.Mesh(new THREE.SphereGeometry(0.062 * k, 32, 20), M.rotor); sph.position.y = pivotY; sph.castShadow = true; F.add(sph);
    for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI * 2 + Math.PI / 4, rod = new THREE.Mesh(new THREE.CylinderGeometry(0.012 * k, 0.012 * k, 3.2 * k, 10), M.darkSteel);
      rod.position.set(Math.cos(a) * (Rh + 0.5 * k), pivotY + 0.23 * k + 1.6 * k, Math.sin(a) * (Rh + 0.5 * k)); F.add(rod); }
    // engine-side gimbal collar (moves with the engine)
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.06 * k, 0.09 * k, 0.08 * k, 32), M.steel); collar.position.set(0, yApex + 0.04 * k, 0); E.add(collar);
    for (const az of [225, 315]) {
      const a = rad(az), ca = Math.cos(a), sa = Math.sin(a);
      const attach = V3(ca * (Rh + 0.012 * k), yP + plateT + h1 * 0.6, sa * (Rh + 0.012 * k));
      const anchor = V3(ca * (Rh + 0.5 * k), pivotY + 0.2 * k, sa * (Rh + 0.5 * k));
      const g = new THREE.Group(), barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.034 * k, 0.034 * k, 1, 20).translate(0, 0.5, 0), M.actuator),
        shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.018 * k, 0.018 * k, 1, 16).translate(0, 0.5, 0), M.rod);
      barrel.castShadow = true; g.add(barrel, shaft);
      const e1 = new THREE.Mesh(new THREE.SphereGeometry(0.03 * k, 16, 12), M.darkSteel), e2 = e1.clone();
      F.add(g, e1, e2); g.position.copy(anchor); e1.position.copy(anchor);
      this.actuators.push({ g, barrel, shaft, e2, anchor, attach });
    }

    // --- geometry facts used by the dynamics, floor and camera
    this.geo = { rt, k, Rc, Re, Lb, yTop, Rh, yApex, pivotY, xTP, tw, outer, yOut, exEnd, iThroat };
    this.geoSig = [rt, Rc, Re, Lb].map(v => v.toFixed(3)).join('|');
    this.pivot.position.set(0, pivotY, 0); this.eng.position.set(0, -pivotY, 0);
    this.floorY = -(Lb + 1.9 + 3.2 * Re);
    this.floor.position.y = this.floorY;
    this.floor.material.uniforms.uGlowR.value = Math.max(0.7, Re * 2.2);
    this.key.target.position.set(0, 0, 0); this.scene.add(this.key.target);

    // callouts (anchors in engine-local coordinates)
    const defs = [
      { id: 'head', p: V3(-Rh * 0.78, yDome(Rh * 0.78), 0), side: 'L' },
      { id: 'chamber', p: V3(-Rj, yTop * 0.45, 0), side: 'L' },
      { id: 'throat', p: V3(-(rt + tw * 1.1), 0, 0), side: 'L' },
      { id: 'exit', p: V3(Re + tw, -Lb, 0), side: 'R' },
      { id: 'pump', p: V3(xTP + 0.1 * k, yFuel, 0.1 * k), side: 'R' },
      { id: 'lox', p: lox.curve.getPointAt(0.55), side: 'R' },
      { id: 'gimbal', p: V3(0, yApex + 0.05 * k, 0), side: 'L' },
    ];
    for (const c of defs) {
      const el = document.createElement('div'); el.className = 'callout ' + (c.side === 'L' ? 'left' : 'right');
      el.innerHTML = '<b></b><span></span>'; this.calloutsEl.appendChild(el);
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline'), dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('r', '3'); this.leaders.append(line, dot);
      this.callouts.push({ ...c, el, line, dot, w: 0 });
    }
    if (this.frameNext) { this.frameCamera(false); this.frameNext = false; } else if (this.geoSig !== this._lastSig) this.refit();
    this._lastSig = this.geoSig;
    this.updateDynamics();
  }

  updateDynamics() {
    const d = this.design, g = this.geo; if (!d || !g) return;
    const p = this.perf;
    const look = PROPELLANT_LOOK[d.propellant] || PROPELLANT_LOOK.lox_rp1;
    const pe = p ? p.exit_pressure_bar * 1e5 : 6e4, pamb = Math.max(d.pamb * 1000, 30);
    const x = clamp(Math.log(pe / pamb), -1.3, 4.2);
    const Me = p ? p.exit_mach : 3;
    const thr = d.thr;
    const T = this.target;
    T.g = x < 0 ? 0.34 * x : 0.42 * x;
    T.cellA = 0.025 + 0.11 * Math.abs(Math.tanh(x));
    T.thr = thr;
    T.len = (this.floorY ? -this.floorY - g.Lb : 3) * 1.12 * (0.55 + 0.45 * thr);
    T.alpha = look.alpha * (0.45 + 0.55 * Math.pow(clamp(d.pamb / 101.3, 0, 1), 0.25));
    this.cellP = 0.9 * Math.sqrt(Math.max(Me * Me - 1, 1.2));
    // colour: oxidiser-rich mixes run whiter/hotter, fuel-rich ones deeper and sootier
    const ofd = clamp(((d.of - (d.ofOpt || 2.6)) / (d.ofWidth || 0.6)), -1.5, 1.5);
    const hot = new THREE.Color(...look.hot), cool = new THREE.Color(...look.cool);
    if (ofd > 0) { cool.lerp(new THREE.Color(1, 0.8, 0.5), ofd * 0.35); hot.lerp(new THREE.Color(0.9, 0.95, 1), ofd * 0.4); }
    else { cool.lerp(new THREE.Color(0.9, 0.22, 0.05), -ofd * 0.35); }
    this.plumeColors = { hot, cool, soot: clamp(look.soot * (1 + Math.max(0, -ofd) * 0.7), 0, 0.9), boost: look.boost };
    const tc = p ? p.chamber_temp_K : 3500;
    this.heatLevel = clamp(Math.pow(tc / 3700, 3) * 1.25, 0.2, 1.4);
    this.exitLight.color.copy(cool);
    this.exitLight.position.set(0, -g.Lb - 0.35 * g.k, 0.4);
    for (const c of this.callouts) {
      const t = this.calloutText[c.id];
      if (t) { c.el.firstChild.textContent = t[0]; c.el.lastChild.textContent = t[1] || ''; }
    }
  }

  /* ---------- overlay ---------- */
  buildOverlay() {
    this.overlayRoot = document.createElement('div'); this.overlayRoot.className = 'callout-layer';
    this.leaders = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); this.leaders.setAttribute('class', 'leaders');
    this.calloutsEl = document.createElement('div');
    this.overlayRoot.append(this.leaders, this.calloutsEl); this.overlay.appendChild(this.overlayRoot);
  }

  updateCallouts() {
    if (!this.opts.labels || !this.callouts.length) return;
    const W = this.W, H = this.H - 78, wl = 176, margin = 14, midX = W * 0.5;   // keep clear of the readout bar
    const tmp = V3(), cols = { L: [], R: [] };
    for (const c of this.callouts) {
      tmp.copy(c.p); this.eng.localToWorld(tmp);
      if (c.id === 'gimbal') tmp.set(0, this.geo.pivotY + 0.05 * this.geo.k, 0);
      tmp.project(this.camera);
      c.sx = (tmp.x * 0.5 + 0.5) * W; c.sy = (-tmp.y * 0.5 + 0.5) * this.H;
      c.vis = tmp.z < 1 && c.sx > 0 && c.sx < W && c.sy > 4 && c.sy < H - 4;
      c.col = c.sx < midX ? 'L' : 'R';
      if (c.vis) cols[c.col].push(c);
      c.el.style.display = c.vis ? '' : 'none'; c.line.style.display = c.dot.style.display = c.vis ? '' : 'none';
    }
    for (const col of ['L', 'R']) {
      const list = cols[col].sort((a, b) => a.sy - b.sy), n = list.length;
      const sp = n > 1 ? Math.min(46, (H - 52) / (n - 1)) : 46;        // spacing that always fits n labels of height 36
      list.forEach((c, i) => { c.ly = Math.max(c.sy - 14, 8, i ? list[i - 1].ly + sp : 0); });            // push down
      let limit = H - 40;
      for (let i = n - 1; i >= 0; i--) { list[i].ly = Math.min(list[i].ly, limit); limit = list[i].ly - sp; }  // pull up from the bottom
      list.forEach((c, i) => { c.ly = Math.max(c.ly, 8, i ? list[i - 1].ly + sp : 0); });                 // settle
      for (const c of list) {
        const xEdge = col === 'L' ? margin + wl : W - margin - wl;
        c.el.className = 'callout ' + (col === 'L' ? 'left' : 'right');
        c.el.style.transform = `translate(${col === 'L' ? margin : W - margin - wl}px, ${c.ly}px)`;
        const yb = c.ly + 38;
        c.line.setAttribute('points', `${col === 'L' ? margin : W - margin},${yb} ${xEdge},${yb} ${c.sx},${c.sy}`);
        c.dot.setAttribute('cx', c.sx); c.dot.setAttribute('cy', c.sy);
      }
    }
  }

  /** Lower the render scale when frames run slow (weak or busy GPUs); never raises it on its own. */
  adaptQuality(raw) {
    if (raw > 0.5) return;                                   // ignore stalls such as tab switches
    this._ema += (raw - this._ema) * 0.08;
    if (++this._frames % 40 !== 0 || this._ema < 0.034 || this.pr <= 0.6) return;
    this.pr = Math.max(0.6, +(this.pr * 0.8).toFixed(2));
    this.renderer.setPixelRatio(this.pr); this.composer.setPixelRatio(this.pr); this.resize();
    this._ema = 0.016;
  }

  /* ---------- frame loop ---------- */
  tick() {
    const raw = this.clock.getDelta(), dt = Math.min(raw, 0.05), t = this.clock.elapsedTime;
    if (!this.geo || !this.host.clientWidth || !this.host.clientHeight) return;   // hidden tab: skip rendering
    this.adaptQuality(raw);
    const a = 1 - Math.exp(-dt * 7), C = this.cur, T = this.target;
    for (const k of ['g', 'alpha', 'len', 'thr', 'cellA']) C[k] += (T[k] - C[k]) * a;
    const reduce = this.reduceMotion, thr = C.thr;

    // gimbal: slow sweep (optional) plus engine vibration that grows with throttle
    const sweep = this.opts.gimbal && !reduce ? 1 : 0;
    const vib = reduce ? 0 : 0.0006 * thr;
    this.pivot.rotation.x = sweep * rad(3.2) * Math.sin(t * 0.9) + vib * Math.sin(t * 61);
    this.pivot.rotation.z = sweep * rad(3.2) * Math.sin(t * 0.9 + 1.6) + vib * Math.sin(t * 47 + 1);
    this.pivot.updateMatrixWorld(true);
    for (const ac of this.actuators) {
      const b = ac.attach.clone(); this.eng.localToWorld(b);
      const dir = b.clone().sub(ac.anchor), dist = dir.length();
      ac.g.quaternion.setFromUnitVectors(V3(0, 1, 0), dir.normalize());
      ac.barrel.scale.y = 0.6 * dist; ac.shaft.scale.y = dist * 0.56; ac.shaft.position.y = dist * 0.44;
      ac.e2.position.copy(b);
    }
    for (const r of this.rotors) {
      const w = 6 + 30 * thr; r.rotor.rotation.y += dt * w * (reduce ? 0.3 : 1);
      r.blur.material.opacity = smooth(thr, 0.55, 1.0) * 0.16;
    }

    // plume
    const g = this.geo, pc = this.plumeColors || { hot: new THREE.Color(1, 1, 1), cool: new THREE.Color(1, 0.5, 0.1), soot: 0.2, boost: 1.5 };
    for (const [mesh, core] of [[this.plumeOuter, 1], [this.plumeCore, 0.5]]) {
      const u = mesh.material.uniforms;
      mesh.position.set(0, -g.Lb, 0);
      u.uRe.value = g.Re; u.uLen.value = Math.max(0.5, C.len); u.uG.value = C.g; u.uCellP.value = this.cellP || 2.6;
      u.uCellA.value = C.cellA; u.uTime.value = t; u.uAlpha.value = C.alpha * (core === 1 ? 0.5 : 0.8) * (0.35 + 0.65 * thr) * this.tune.plume;
      u.uFloorY.value = this.floorY; u.uFlow.value = 6 + 6 * thr; u.uSoot.value = core === 1 ? pc.soot : 0;
      u.uHot.value.copy(core === 1 ? pc.hot : new THREE.Color(1, 0.97, 0.9).lerp(pc.hot, 0.45)); u.uCool.value.copy(core === 1 ? pc.cool : pc.hot);
      u.uBoost.value = core === 1 ? pc.boost : pc.boost * 1.25;
    }
    const gu = this.ggPlume.material.uniforms;
    Object.assign(gu.uRe, { value: 0.04 * g.k }); gu.uLen.value = 1.3 * g.k * (0.5 + 0.5 * thr); gu.uG.value = 0.2; gu.uSpread.value = 0.12; gu.uCellA.value = 0.03;
    gu.uCellP.value = 3; gu.uTime.value = t * 1.2; gu.uAlpha.value = 0.55 * thr; gu.uFloorY.value = this.floorY; gu.uFlow.value = 9; gu.uSoot.value = 0.9;
    gu.uHot.value.setRGB(1, 0.6, 0.25); gu.uCool.value.setRGB(0.55, 0.2, 0.06); gu.uBoost.value = 1.3;

    const flick = reduce ? 1 : 1 + 0.08 * Math.sin(t * 37) * Math.sin(t * 11.3);
    this.exitLight.intensity = 12 * thr * thr * flick * (this.design.propellant === 'lox_lh2' ? 0.4 : 1) * Math.min(2, g.k);
    this.liner.material.emissiveIntensity = (this.heatLevel || 0.8) * (0.05 + 1.15 * Math.pow(thr, 1.6)) * flick;
    this.bloom.strength = (0.16 + 0.16 * thr) * this.tune.bloom;
    const fl = this.floor.material.uniforms; fl.uGlow.value = 0.55 * thr * this.cur.alpha * flick;

    if (this._goal) {
      this._goal.t = Math.min(1, this._goal.t + dt * 2.2); const e = 1 - Math.pow(1 - this._goal.t, 3);
      this.camera.position.lerp(this._goal.pos, e * 0.35); this.controls.target.lerp(this._goal.tgt, e * 0.35);
      if (this._goal.t >= 1) this._goal = null;
    }
    this.controls.update();
    this.composer.render();
    this.updateCallouts();
  }
}
