// The 3D City engine: a low-poly model town built on a desk cutting mat.
// Every project folder is a lot with a paper-craft building that rises with
// edits and writes. Live runs put a crane on the roof and little agents at the
// door; each tool call sends a builder up the wall. Pure three.js, no tokens.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { CityStat } from "../api";

export type Sky = "day" | "dusk" | "night";
export type Mat = "green" | "blue" | "black";

export interface BldInput { cwd: string; name: string; color: string; stat: CityStat; floors: number }
export interface LiveRun { id: string; cwd: string; color: string; boss: boolean }
export interface Opts { sky: Sky; mat: Mat; speed: number; crowd: boolean; weather: boolean }
export interface Label { key: string; x: number; y: number; text: string; sub?: string; kind: "bld" | "tool"; color?: string; visible: boolean }

const LOT = 10, ROAD = 3, PITCH = LOT + ROAD, FLOOR_H = 0.85, MARGIN = 9;
const PAPER = ["#efe6d2", "#e0997a", "#a9c2a0", "#8ea3b8", "#e8c26a", "#cfc6de", "#c48f6a", "#98b5ab", "#f2d4c4", "#b7c7d9"];
const MATS: Record<Mat, { base: string; line: string; major: string; text: string; edge: string }> = {
  green: { base: "#2f6b55", line: "rgba(220,240,220,.28)", major: "rgba(235,250,230,.55)", text: "rgba(240,250,235,.8)", edge: "#245443" },
  blue: { base: "#2b5b87", line: "rgba(220,235,255,.26)", major: "rgba(235,245,255,.55)", text: "rgba(240,248,255,.8)", edge: "#22486b" },
  black: { base: "#262628", line: "rgba(255,255,255,.14)", major: "rgba(255,214,120,.45)", text: "rgba(255,225,150,.75)", edge: "#1a1a1b" },
};
const SKY: Record<Sky, { bg: string; sun: string; sunI: number; hemi: number; win: number; lamp: number; sunPos: [number, number, number] }> = {
  day: { bg: "#1c1f21", sun: "#fff4e2", sunI: 2.6, hemi: 1.1, win: 0.05, lamp: 0, sunPos: [0.6, 1.4, 0.8] },
  dusk: { bg: "#221b22", sun: "#ffad73", sunI: 1.7, hemi: 0.55, win: 0.9, lamp: 0.8, sunPos: [1.2, 0.45, 0.4] },
  night: { bg: "#0a0c12", sun: "#8ea6ff", sunI: 0.6, hemi: 0.38, win: 1.25, lamp: 2.2, sunPos: [-0.5, 1.2, -0.6] },
};
export const TOOL_HAT: Record<string, string> = { Edit: "#ffd60a", Write: "#ffd60a", MultiEdit: "#ffd60a", NotebookEdit: "#ffd60a", Bash: "#ff9f0a", Read: "#64d2ff", Grep: "#64d2ff", Glob: "#64d2ff", WebFetch: "#5ee6c8", WebSearch: "#5ee6c8", Agent: "#bf5af2", Task: "#bf5af2" };
export const hatColor = (t: string) => TOOL_HAT[t] ?? (t.startsWith("mcp__") ? "#bf5af2" : "#d0d0d8");

export function hash(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }
function rnd(seed: number) { return () => ((seed = Math.imul(seed ^ (seed >>> 15), 2246822507) ^ Math.imul(seed ^ (seed >>> 13), 3266489909)) >>> 0) / 4294967296; }

// shared, cached materials and geometry
const matCache = new Map<string, THREE.MeshStandardMaterial>();
function paper(color: string, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  const k = color + JSON.stringify(extra);
  let m = matCache.get(k);
  if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness: 0.92, metalness: 0, flatShading: true, ...extra }); matCache.set(k, m); }
  return m;
}
const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYL6 = new THREE.CylinderGeometry(0.5, 0.5, 1, 6);
const ICO = new THREE.IcosahedronGeometry(0.5, 0);
const CONE4 = new THREE.ConeGeometry(0.72, 1, 4);
const CONE6 = new THREE.ConeGeometry(0.5, 1, 6);

function windowTextures() {
  const N = 8, S = 32;
  const mk = (lit: boolean) => {
    const c = document.createElement("canvas"); c.width = c.height = N * S;
    const g = c.getContext("2d")!;
    g.fillStyle = lit ? "#000" : "#fff"; g.fillRect(0, 0, c.width, c.height);
    const r = rnd(lit ? 99 : 98);
    const r2 = rnd(99);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const on = r2() < 0.55; r();
      if (lit) { if (on) { g.fillStyle = ["#ffd27a", "#ffe2a8", "#fff0c8", "#ffc56b"][(x + y * 3) % 4]; g.fillRect(x * S + 7, y * S + 8, S - 14, S - 13); } }
      else { g.fillStyle = "#56677a"; g.fillRect(x * S + 7, y * S + 8, S - 14, S - 13); g.fillStyle = "rgba(255,255,255,.25)"; g.fillRect(x * S + 7, y * S + 8, S - 14, 3); }
    }
    if (!lit) { g.fillStyle = "rgba(0,0,0,.08)"; for (let y = 0; y < N; y++) g.fillRect(0, y * S, c.width, 2); }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return t;
  };
  return { map: mk(false), em: mk(true), N };
}

function matTexture(cols: number, rows: number, w: number, d: number, kind: Mat) {
  const ppu = Math.min(40, 4096 / Math.max(w, d));
  const c = document.createElement("canvas"); c.width = Math.round(w * ppu); c.height = Math.round(d * ppu);
  const g = c.getContext("2d")!;
  const M = MATS[kind];
  g.fillStyle = M.base; g.fillRect(0, 0, c.width, c.height);
  // speckle so it reads as a rubbery mat
  const r = rnd(5);
  for (let i = 0; i < (c.width * c.height) / 90; i++) { g.fillStyle = `rgba(0,0,0,${r() * 0.05})`; g.fillRect(r() * c.width, r() * c.height, 2, 2); }
  // 1-unit grid, bolder every 5
  for (let u = 0; u <= w; u++) { g.strokeStyle = u % 5 === 0 ? M.major : M.line; g.lineWidth = u % 5 === 0 ? 1.6 : 0.8; g.beginPath(); g.moveTo(u * ppu, 0); g.lineTo(u * ppu, c.height); g.stroke(); }
  for (let u = 0; u <= d; u++) { g.strokeStyle = u % 5 === 0 ? M.major : M.line; g.lineWidth = u % 5 === 0 ? 1.6 : 0.8; g.beginPath(); g.moveTo(0, u * ppu); g.lineTo(c.width, u * ppu); g.stroke(); }
  // 45° and 60° guides from the corners, and a protractor arc
  g.strokeStyle = M.major; g.lineWidth = 1.2; g.setLineDash([ppu * 0.6, ppu * 0.4]);
  const L = Math.max(c.width, c.height) * 1.5;
  for (const [x, y, ax] of [[0, 0, 1], [c.width, 0, -1], [0, c.height, 1], [c.width, c.height, -1]] as const) {
    const ay = y === 0 ? 1 : -1;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + ax * L, y + ay * L); g.stroke();
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + ax * L * 0.5, y + ay * L * 0.866); g.stroke();
  }
  g.setLineDash([]);
  g.beginPath(); g.arc(c.width, c.height, Math.min(c.width, c.height) * 0.28, Math.PI, Math.PI * 1.5); g.stroke();
  // ruler ticks and numbers along the edges
  g.fillStyle = M.text; g.strokeStyle = M.text;
  g.font = `600 ${Math.round(ppu * 0.55)}px ui-monospace, Menlo, monospace`;
  for (let u = 0; u <= w; u++) {
    const len = u % 5 === 0 ? ppu * 0.9 : ppu * 0.45;
    g.lineWidth = 1.2; g.beginPath(); g.moveTo(u * ppu, 0); g.lineTo(u * ppu, len); g.moveTo(u * ppu, c.height); g.lineTo(u * ppu, c.height - len); g.stroke();
    if (u % 5 === 0 && u > 0 && u < w) { g.textAlign = "center"; g.fillText(String(u), u * ppu, ppu * 1.7); }
  }
  for (let u = 0; u <= d; u++) {
    const len = u % 5 === 0 ? ppu * 0.9 : ppu * 0.45;
    g.beginPath(); g.moveTo(0, u * ppu); g.lineTo(len, u * ppu); g.moveTo(c.width, u * ppu); g.lineTo(c.width - len, u * ppu); g.stroke();
    if (u % 5 === 0 && u > 0 && u < d) { g.textAlign = "left"; g.fillText(String(u), ppu * 1.1, u * ppu + ppu * 0.2); }
  }
  g.textAlign = "right"; g.font = `700 ${Math.round(ppu * 0.7)}px ui-sans-serif, system-ui`;
  g.fillText(`VZN  SELF-HEALING CUTTING MAT  ·  ${cols}×${rows} BLOCKS`, c.width - ppu * 1.5, c.height - ppu * 1.4);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

function figure(shirt: string, hat?: string, crown = false) {
  const g = new THREE.Group();
  const legs = new THREE.Mesh(BOX, paper("#2d2f3a")); legs.scale.set(0.34, 0.42, 0.22); legs.position.y = 0.21; g.add(legs);
  const body = new THREE.Mesh(CYL6, paper(shirt)); body.scale.set(0.46, 0.5, 0.36); body.position.y = 0.66; g.add(body);
  const head = new THREE.Mesh(ICO, paper("#f0c9a0")); head.scale.setScalar(0.34); head.position.y = 1.08; g.add(head);
  if (hat) { const h = new THREE.Mesh(CYL6, paper(hat)); h.scale.set(0.4, 0.12, 0.4); h.position.y = 1.25; g.add(h); }
  if (crown) { const c = new THREE.Mesh(CONE6, paper("#ffd60a", { emissive: "#7a5a00", emissiveIntensity: 0.6 })); c.scale.set(0.3, 0.26, 0.3); c.position.y = 1.36; g.add(c); }
  g.traverse((o) => { o.castShadow = true; });
  return g;
}

interface B {
  inp: BldInput; group: THREE.Group; body: THREE.Mesh; mats: THREE.MeshStandardMaterial[]; roof: THREE.Group; pitched: boolean;
  w: number; d: number; shown: number; flash: number; crane: THREE.Group | null; jib: THREE.Group | null; hook: THREE.Mesh | null; beacon: THREE.Mesh | null; seed: number; x: number; z: number;
}
interface Builder { mesh: THREE.Group; cwd: string; tool: string; born: number; side: number; along: number; frac: number; label: string }
interface Car { mesh: THREE.Group; axis: "x" | "z"; line: number; pos: number; dir: number; v: number }

export class CityScene {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(32, 1, 0.5, 2000);
  controls: OrbitControls;
  private sun = new THREE.DirectionalLight("#fff", 2);
  private hemi = new THREE.HemisphereLight("#fff8ee", "#3a4a44", 1);
  private wtex = windowTextures();
  private bld = new Map<string, B>();
  private live = new Map<string, THREE.Group>();
  private liveInfo: LiveRun[] = [];
  private builders: Builder[] = [];
  private cars: Car[] = [];
  private clouds: THREE.Group[] = [];
  private lamps: THREE.MeshStandardMaterial;
  private static_ = new THREE.Group();
  private dims = { cols: 0, rows: 0, w: 0, d: 0, mat: "" };
  private opts: Opts = { sky: "day", mat: "green", speed: 1, crowd: true, weather: true };
  private t = 0;
  private last = performance.now();
  private raf = 0;
  private ray = new THREE.Raycaster();
  onLabels: (l: Label[]) => void = () => {};

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(this.renderer.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.08, maxPolarAngle: 1.32, minPolarAngle: 0.25, screenSpacePanning: false, zoomSpeed: 0.8, rotateSpeed: 0.6 });
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target, this.hemi, this.static_);
    this.lamps = new THREE.MeshStandardMaterial({ color: "#fff1c4", emissive: "#ffcf6b", emissiveIntensity: 0, flatShading: true });
    this.scene.fog = new THREE.Fog("#1c1f21", 400, 900);
    this.resize();
    this.raf = requestAnimationFrame(this.loop);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.controls.dispose();
    this.scene.traverse((o) => { if (o instanceof THREE.Mesh && o.geometry !== BOX && o.geometry !== CYL6 && o.geometry !== ICO && o.geometry !== CONE4 && o.geometry !== CONE6) o.geometry.dispose(); });
    this.bld.forEach((b) => b.mats.forEach((m) => { m.map?.dispose(); m.emissiveMap?.dispose(); m.dispose(); }));
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  resize() {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }

  setOpts(o: Opts) {
    const matChanged = o.mat !== this.opts.mat;
    this.opts = o;
    const s = SKY[o.sky];
    this.scene.background = new THREE.Color(s.bg);
    (this.scene.fog as THREE.Fog).color.set(s.bg);
    this.sun.color.set(s.sun); this.sun.intensity = s.sunI;
    this.hemi.intensity = s.hemi;
    this.hemi.color.set(o.sky === "night" ? "#7d8cc4" : o.sky === "dusk" ? "#ffc9a8" : "#fff8ee");
    this.lamps.emissiveIntensity = s.lamp;
    this.clouds.forEach((c) => (c.visible = o.weather));
    this.cars.forEach((c) => (c.mesh.visible = o.crowd));
    if (matChanged && this.dims.cols) { this.dims.mat = ""; this.layoutStatic(this.dims.cols, this.dims.rows); }
    this.placeSun();
  }

  private placeSun() {
    const { w, d } = this.dims;
    const R = Math.max(w, d, 60);
    const [x, y, z] = SKY[this.opts.sky].sunPos;
    this.sun.position.set(x * R, y * R, z * R);
    this.sun.target.position.set(0, 0, 0);
    const cam = this.sun.shadow.camera;
    cam.left = -R * 0.75; cam.right = R * 0.75; cam.top = R * 0.75; cam.bottom = -R * 0.75; cam.near = 1; cam.far = R * 4;
    cam.updateProjectionMatrix();
  }

  /** Lot centres, ordered from the middle of the city outwards. */
  private lots(cols: number, rows: number) {
    const W = cols * PITCH + ROAD, D = rows * PITCH + ROAD;
    const out: { x: number; z: number; i: number; j: number }[] = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) out.push({ i, j, x: -W / 2 + ROAD + LOT / 2 + i * PITCH, z: -D / 2 + ROAD + LOT / 2 + j * PITCH });
    out.sort((a, b) => (a.x ** 2 + a.z ** 2) - (b.x ** 2 + b.z ** 2) || Math.atan2(a.z, a.x) - Math.atan2(b.z, b.x));
    return { out, W, D };
  }

  setBuildings(list: BldInput[]) {
    const n = list.length;
    const cols = Math.max(4, Math.ceil(Math.sqrt(n * 1.5)));
    const rows = Math.max(3, Math.ceil((n * 1.5) / cols));
    if (cols !== this.dims.cols || rows !== this.dims.rows || !this.dims.mat) this.layoutStatic(cols, rows);
    const { out } = this.lots(cols, rows);
    const keep = new Set<string>();
    list.forEach((inp, k) => {
      const lot = out[k];
      let b = this.bld.get(inp.cwd);
      if (!b) { b = this.makeBuilding(inp); this.bld.set(inp.cwd, b); this.scene.add(b.group); }
      b.inp = inp;
      b.group.userData.label = k < 10;
      b.x = lot.x; b.z = lot.z;
      b.group.position.set(lot.x, 0, lot.z);
      const w = Math.min(8.6, 4.2 + Math.log2(1 + inp.stat.runs) * 0.9), d = Math.min(8.6, 4 + Math.log2(1 + inp.stat.files) * 0.6);
      if (Math.abs(w - b.w) > 0.05 || Math.abs(d - b.d) > 0.05) { b.w = w; b.d = d; }
      keep.add(inp.cwd);
    });
    for (const [k, b] of this.bld) if (!keep.has(k)) { this.scene.remove(b.group); b.mats.forEach((m) => m.dispose()); this.bld.delete(k); }
    // parks fill the empty lots
    this.fillParks(out.slice(n));
  }

  private parks = new THREE.Group();
  private fillParks(lots: { x: number; z: number }[]) {
    this.scene.remove(this.parks);
    this.parks.traverse((o) => { if (o instanceof THREE.InstancedMesh) o.dispose(); });
    this.parks = new THREE.Group();
    const trees: THREE.Matrix4[] = [], pines: THREE.Matrix4[] = [], trunks: THREE.Matrix4[] = [];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    lots.forEach((l, k) => {
      const r = rnd(hash(`${l.x},${l.z}`));
      const grass = new THREE.Mesh(BOX, paper(k % 3 === 0 ? "#9cc18a" : "#a9c99a")); grass.scale.set(LOT, 0.12, LOT); grass.position.set(l.x, 0.06, l.z); grass.receiveShadow = true; this.parks.add(grass);
      if (k % 4 === 1) { const pond = new THREE.Mesh(CYL6, paper("#7fb4d6", { roughness: 0.3 })); pond.scale.set(4.2, 0.06, 3.2); pond.position.set(l.x + (r() - 0.5) * 2, 0.15, l.z + (r() - 0.5) * 2); pond.receiveShadow = true; this.parks.add(pond); }
      const nT = 4 + Math.floor(r() * 6);
      for (let i = 0; i < nT; i++) {
        const tx = l.x + (r() - 0.5) * (LOT - 2), tz = l.z + (r() - 0.5) * (LOT - 2), sc = 0.8 + r() * 0.9;
        trunks.push(m.clone().compose(p.set(tx, 0.4 * sc + 0.12, tz), q.identity(), s.set(0.22 * sc, 0.8 * sc, 0.22 * sc)));
        if (r() < 0.45) pines.push(m.clone().compose(p.set(tx, 1.6 * sc + 0.12, tz), q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * 3), s.set(1.5 * sc, 2.2 * sc, 1.5 * sc)));
        else trees.push(m.clone().compose(p.set(tx, 1.3 * sc + 0.12, tz), q.setFromEuler(new THREE.Euler(r(), r(), r())), s.set(1.6 * sc, 1.4 * sc, 1.6 * sc)));
      }
    });
    const inst = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[]) => {
      if (!list.length) return;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((mm, i) => im.setMatrixAt(i, mm));
      im.castShadow = true; im.receiveShadow = true; this.parks.add(im);
    };
    inst(CYL6, paper("#8a6a4f"), trunks);
    inst(ICO, paper("#6fa36a"), trees);
    inst(CONE6, paper("#4f8a5e"), pines);
    this.scene.add(this.parks);
  }

  private layoutStatic(cols: number, rows: number) {
    const { W, D } = this.lots(cols, rows);
    const mw = Math.ceil(W + MARGIN * 2), md = Math.ceil(D + MARGIN * 2);
    this.static_.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.InstancedMesh) { if (![BOX, CYL6, ICO, CONE4, CONE6].includes(o.geometry as any)) o.geometry.dispose(); for (const mm of ([] as THREE.Material[]).concat(o.material)) { const sm = mm as THREE.MeshStandardMaterial; if (sm.map instanceof THREE.Texture) { sm.map.dispose(); sm.dispose(); } } } });
    this.scene.remove(this.static_);
    this.static_ = new THREE.Group();
    this.dims = { cols, rows, w: mw, d: md, mat: this.opts.mat };
    // the mat: a slab with a printed top
    const top = new THREE.MeshStandardMaterial({ map: matTexture(cols, rows, mw, md, this.opts.mat), roughness: 0.85, metalness: 0 });
    const edge = paper(MATS[this.opts.mat].edge);
    const slab = new THREE.Mesh(new THREE.BoxGeometry(mw, 0.5, md), [edge, edge, top, edge, edge, edge]);
    slab.position.y = -0.25; slab.receiveShadow = true; this.static_.add(slab);
    // desk under the mat
    const desk = new THREE.Mesh(new THREE.PlaneGeometry(mw * 6, md * 6), new THREE.MeshStandardMaterial({ color: this.opts.sky === "night" ? "#15161a" : "#2a2622", roughness: 1 }));
    desk.rotation.x = -Math.PI / 2; desk.position.y = -0.5; desk.receiveShadow = true; this.static_.add(desk);
    // roads: grey paper tape with dashed centre lines and lamp posts
    const roadMat = paper("#4a4d52");
    const dashes: THREE.Matrix4[] = [], posts: THREE.Matrix4[] = [], bulbs: THREE.Matrix4[] = [];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    for (let i = 0; i <= cols; i++) {
      const x = -W / 2 + ROAD / 2 + i * PITCH;
      const r = new THREE.Mesh(BOX, roadMat); r.scale.set(ROAD, 0.05, D); r.position.set(x, 0.025, 0); r.receiveShadow = true; this.static_.add(r);
      for (let z = -D / 2 + 1; z < D / 2 - 1; z += 2.2) dashes.push(m.clone().compose(p.set(x, 0.06, z), q.identity(), s.set(0.14, 0.02, 1)));
    }
    for (let j = 0; j <= rows; j++) {
      const z = -D / 2 + ROAD / 2 + j * PITCH;
      const r = new THREE.Mesh(BOX, roadMat); r.scale.set(W, 0.05, ROAD); r.position.set(0, 0.026, z); r.receiveShadow = true; this.static_.add(r);
      for (let x = -W / 2 + 1; x < W / 2 - 1; x += 2.2) dashes.push(m.clone().compose(p.set(x, 0.061, z), q.identity(), s.set(1, 0.02, 0.14)));
      for (let i = 0; i <= cols; i++) {
        const x = -W / 2 + ROAD / 2 + i * PITCH;
        posts.push(m.clone().compose(p.set(x + ROAD / 2 + 0.3, 1, z + ROAD / 2 + 0.3), q.identity(), s.set(0.12, 2, 0.12)));
        bulbs.push(m.clone().compose(p.set(x + ROAD / 2 + 0.3, 2.1, z + ROAD / 2 + 0.3), q.identity(), s.set(0.4, 0.4, 0.4)));
      }
    }
    const inst = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[], shadow = true) => {
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((mm, i) => im.setMatrixAt(i, mm));
      im.castShadow = shadow; im.receiveShadow = true; this.static_.add(im);
    };
    inst(BOX, paper("#f3efe4"), dashes, false);
    inst(BOX, paper("#3a3c42"), posts);
    inst(ICO, this.lamps, bulbs, false);
    // a few desk props for the vibe: a pencil and a craft knife lying on the mat edge
    const pencil = new THREE.Group();
    const pb = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 16, 6), paper("#f2b134")); pb.rotation.z = Math.PI / 2; pencil.add(pb);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.35, 1.4, 6), paper("#e8cfa8")); tip.rotation.z = -Math.PI / 2; tip.position.x = 8.7; pencil.add(tip);
    const lead = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.5, 6), paper("#333")); lead.rotation.z = -Math.PI / 2; lead.position.x = 9.55; pencil.add(lead);
    const eraser = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 1, 6), paper("#e58a8a")); eraser.rotation.z = Math.PI / 2; eraser.position.x = -8.5; pencil.add(eraser);
    pencil.position.set(mw / 2 - 12, 0.35, md / 2 - 3.5); pencil.rotation.y = 0.18; pencil.traverse((o) => (o.castShadow = true)); this.static_.add(pencil);
    const knife = new THREE.Group();
    const handle = new THREE.Mesh(BOX, paper("#e0533d")); handle.scale.set(9, 0.5, 1); knife.add(handle);
    const blade = new THREE.Mesh(BOX, paper("#cfd6dc", { metalness: 0.7, roughness: 0.25 })); blade.scale.set(2.6, 0.12, 0.9); blade.position.x = 5.6; knife.add(blade);
    knife.position.set(-mw / 2 + 10, 0.25, -md / 2 + 3.2); knife.rotation.y = -0.12; knife.traverse((o) => (o.castShadow = true)); this.static_.add(knife);
    this.scene.add(this.static_);
    // cars on the roads
    this.cars.forEach((c) => this.scene.remove(c.mesh));
    this.cars = [];
    const nc = Math.min(28, 6 + cols * rows);
    const r = rnd(cols * 31 + rows);
    for (let k = 0; k < nc; k++) {
      const axis: "x" | "z" = r() < 0.5 ? "x" : "z";
      const lineIdx = Math.floor(r() * ((axis === "x" ? rows : cols) + 1));
      const line = axis === "x" ? -D / 2 + ROAD / 2 + lineIdx * PITCH : -W / 2 + ROAD / 2 + lineIdx * PITCH;
      const dir = r() < 0.5 ? 1 : -1;
      const car = new THREE.Group();
      const col = ["#e0533d", "#f2c14e", "#5b8def", "#f4f1ea", "#57a773", "#2d2f3a"][Math.floor(r() * 6)];
      const bod = new THREE.Mesh(BOX, paper(col)); bod.scale.set(1.6, 0.5, 0.8); bod.position.y = 0.4; car.add(bod);
      const cab = new THREE.Mesh(BOX, paper("#cfe3f0")); cab.scale.set(0.9, 0.38, 0.7); cab.position.set(-0.1, 0.82, 0); car.add(cab);
      car.traverse((o) => (o.castShadow = true));
      car.visible = this.opts.crowd;
      this.scene.add(car);
      this.cars.push({ mesh: car, axis, line, pos: (r() - 0.5) * (axis === "x" ? W : D), dir, v: 3 + r() * 3 });
    }
    // paper clouds drifting over the desk
    this.clouds.forEach((c) => this.scene.remove(c));
    this.clouds = [];
    for (let k = 0; k < 5; k++) {
      const c = new THREE.Group();
      for (let i = 0; i < 4; i++) { const p2 = new THREE.Mesh(ICO, paper("#ffffff", { transparent: true, opacity: 0.92 })); p2.scale.set(5 + r() * 4, 3 + r() * 2, 4 + r() * 3); p2.position.set(i * 3.2 - 5, r(), r() * 2); c.add(p2); }
      c.position.set((r() - 0.5) * mw, 54 + r() * 10, (r() - 0.5) * md);
      c.traverse((o) => (o.castShadow = true));
      c.visible = this.opts.weather;
      c.userData.v = 1 + r() * 1.5;
      this.scene.add(c); this.clouds.push(c);
    }
    this.placeSun();
    this.fit(); // re-frame whenever the town changes size
  }

  fit() {
    const R = Math.max(this.dims.w, this.dims.d);
    this.controls.target.set(0, 5, 0);
    this.camera.position.set(R * 0.5, R * 0.72, R * 0.95);
    this.controls.minDistance = 12; this.controls.maxDistance = R * 3;
    this.camera.far = R * 12; this.camera.updateProjectionMatrix();
    (this.scene.fog as THREE.Fog).near = R * 2.2; (this.scene.fog as THREE.Fog).far = R * 6;
    this.controls.update();
  }

  private makeBuilding(inp: BldInput): B {
    const seed = hash(inp.cwd);
    const r = rnd(seed);
    const colr = PAPER[seed % PAPER.length];
    const side = new THREE.MeshStandardMaterial({ color: colr, map: this.wtex.map.clone(), emissive: "#ffffff", emissiveMap: this.wtex.em.clone(), emissiveIntensity: 0, roughness: 0.9, flatShading: true });
    side.map!.needsUpdate = true; side.emissiveMap!.needsUpdate = true;
    const side2 = side.clone(); side2.map = this.wtex.map.clone(); side2.emissiveMap = this.wtex.em.clone(); side2.map.needsUpdate = side2.emissiveMap.needsUpdate = true;
    const roofM = new THREE.MeshStandardMaterial({ color: new THREE.Color(colr).multiplyScalar(0.88), roughness: 0.95, flatShading: true });
    const mats = [side, side, roofM, roofM, side2, side2];
    const body = new THREE.Mesh(BOX, mats);
    body.castShadow = true; body.receiveShadow = true;
    body.userData.cwd = inp.cwd;
    const group = new THREE.Group();
    // base plate (the lot), sidewalk paper
    const plate = new THREE.Mesh(BOX, paper("#ddd6c8")); plate.scale.set(LOT, 0.14, LOT); plate.position.y = 0.07; plate.receiveShadow = true; group.add(plate);
    const door = new THREE.Mesh(BOX, paper("#3b3340")); door.scale.set(0.9, 1.3, 0.1); door.name = "door"; group.add(door);
    group.add(body);
    const roof = new THREE.Group(); group.add(roof);
    const b: B = { inp, group, body, mats, roof, pitched: false, w: 5, d: 5, shown: 1, flash: 0, crane: null, jib: null, hook: null, beacon: null, seed, x: 0, z: 0 };
    // a couple of shrubs on the lot
    for (let i = 0; i < 3; i++) { const sh = new THREE.Mesh(ICO, paper("#76a86e")); sh.scale.setScalar(0.8 + r() * 0.6); sh.position.set((r() < 0.5 ? -1 : 1) * (LOT / 2 - 0.8), 0.5, (r() - 0.5) * (LOT - 2)); sh.castShadow = true; group.add(sh); }
    return b;
  }

  private dressRoof(b: B, floors: number) {
    const pitched = floors <= 3;
    const key = `${pitched}|${Math.round(b.w * 10)}|${Math.round(b.d * 10)}|${Math.floor(floors / 10)}|${!!b.inp.color}`;
    if (b.roof.userData.key === key) return;
    b.roof.userData.key = key;
    b.roof.clear();
    b.pitched = pitched;
    const r = rnd(b.seed + 7);
    const accent = b.inp.color || ["#c4553c", "#3f4a5a", "#6d5a8a", "#2f6b55"][b.seed % 4];
    if (pitched) {
      const cone = new THREE.Mesh(CONE4, paper(accent)); cone.rotation.y = Math.PI / 4; cone.scale.set(b.w * 0.98, 2.2, b.d * 0.98); cone.position.y = 1.1; cone.castShadow = true; b.roof.add(cone);
      const ch = new THREE.Mesh(BOX, paper("#8a5a44")); ch.scale.set(0.6, 1.4, 0.6); ch.position.set(b.w * 0.22, 1.3, b.d * 0.12); ch.castShadow = true; b.roof.add(ch);
    } else {
      const lip = new THREE.Mesh(BOX, paper(accent)); lip.scale.set(b.w + 0.25, 0.35, b.d + 0.25); lip.position.y = 0.17; lip.castShadow = true; b.roof.add(lip);
      for (let i = 0; i < 2 + Math.floor(r() * 3); i++) { const ac = new THREE.Mesh(BOX, paper("#c9ccd1")); ac.scale.set(0.9, 0.6, 0.7); ac.position.set((r() - 0.5) * (b.w - 1.5), 0.6, (r() - 0.5) * (b.d - 1.5)); ac.castShadow = true; b.roof.add(ac); }
      if (floors >= 10) { // water tower on taller blocks
        const tw = new THREE.Group();
        const tank = new THREE.Mesh(CYL6, paper("#a0714f")); tank.scale.set(1.3, 1.4, 1.3); tank.position.y = 1.9; tw.add(tank);
        const cap = new THREE.Mesh(CONE6, paper("#7a543a")); cap.scale.set(1.5, 0.7, 1.5); cap.position.y = 2.95; tw.add(cap);
        for (const [lx, lz] of [[-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]]) { const leg = new THREE.Mesh(BOX, paper("#4a4d52")); leg.scale.set(0.12, 1.2, 0.12); leg.position.set(lx, 0.6, lz); tw.add(leg); }
        tw.position.set(-b.w * 0.25, 0, -b.d * 0.2); tw.traverse((o) => (o.castShadow = true)); b.roof.add(tw);
      }
      if (floors >= 24) { // antenna on towers
        const ant = new THREE.Mesh(BOX, paper("#d0d3d8")); ant.scale.set(0.15, 5, 0.15); ant.position.set(b.w * 0.2, 2.5, b.d * 0.2); ant.castShadow = true; b.roof.add(ant);
        const tipL = new THREE.Mesh(ICO, paper("#ff3b30", { emissive: "#ff3b30", emissiveIntensity: 1.2 })); tipL.scale.setScalar(0.35); tipL.position.set(b.w * 0.2, 5.1, b.d * 0.2); tipL.name = "blink"; b.roof.add(tipL);
      }
    }
  }

  private ensureCrane(b: B, on: boolean) {
    if (on && !b.crane) {
      const c = new THREE.Group();
      const mast = new THREE.Mesh(BOX, paper("#f2c230")); mast.name = "mast"; c.add(mast);
      const jib = new THREE.Group(); jib.name = "jib";
      const arm = new THREE.Mesh(BOX, paper("#f2c230")); arm.scale.set(11, 0.35, 0.35); arm.position.x = 3; jib.add(arm);
      const cw = new THREE.Mesh(BOX, paper("#5a5d63")); cw.scale.set(1.2, 0.8, 0.8); cw.position.x = -2.2; jib.add(cw);
      const cab = new THREE.Mesh(BOX, paper("#e8e2d4")); cab.scale.set(0.9, 0.8, 0.8); cab.position.set(0.2, -0.6, 0); jib.add(cab);
      const line = new THREE.Mesh(BOX, paper("#2d2f3a")); line.name = "line"; line.scale.set(0.05, 1, 0.05); jib.add(line);
      const load = new THREE.Mesh(BOX, paper("#b8572e")); load.name = "load"; load.scale.set(1.2, 0.7, 0.9); jib.add(load);
      c.add(jib);
      const beacon = new THREE.Mesh(ICO, paper("#ff3b30", { emissive: "#ff3b30", emissiveIntensity: 2 })); beacon.scale.setScalar(0.4); c.add(beacon);
      c.traverse((o) => (o.castShadow = true));
      c.position.set(b.w / 2 + 0.6, 0, -b.d / 2 + 0.6);
      b.group.add(c); b.crane = c; b.jib = jib; b.hook = load; b.beacon = beacon;
    } else if (!on && b.crane) { b.group.remove(b.crane); b.crane = b.jib = b.hook = b.beacon = null; }
  }

  setLive(runs: LiveRun[]) { this.liveInfo = runs; }
  flash(cwd: string) { const b = this.bld.get(cwd); if (b) b.flash = performance.now(); }
  bump(cwd: string, by: number) { const b = this.bld.get(cwd); if (b) b.inp.floors = Math.min(60, b.inp.floors + by); }

  addBuilder(cwd: string, tool: string, label: string) {
    const b = this.bld.get(cwd);
    if (!b) return;
    const g = figure("#ff7a1a", hatColor(tool));
    g.scale.setScalar(0.9);
    this.scene.add(g);
    this.builders.push({ mesh: g, cwd, tool, born: performance.now(), side: Math.floor(Math.random() * 4), along: Math.random() - 0.5, frac: 0.15 + Math.random() * 0.85, label });
    if (this.builders.length > 50) { const old = this.builders.shift()!; this.scene.remove(old.mesh); }
  }

  pick(clientX: number, clientY: number): string | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.ray.setFromCamera(v, this.camera);
    const hits = this.ray.intersectObjects([...this.bld.values()].map((b) => b.group), true);
    for (const h of hits) { let o: THREE.Object3D | null = h.object; while (o) { for (const b of this.bld.values()) if (b.group === o) return b.inp.cwd; o = o.parent; } }
    return null;
  }

  onError: (msg: string) => void = () => {};
  private errored = false;
  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    if (this.errored) return;
    try { this.frame(now); } catch (e: any) {
      this.errored = true;
      console.error(e);
      this.onError(String(e?.stack ?? e));
    }
  };
  private frame(now: number) {
    const dt = Math.min(0.05, (now - this.last) / 1000) * this.opts.speed;
    this.last = now; this.t += dt;
    const t = this.t;
    const labels: Label[] = [];
    const W = this.renderer.domElement.clientWidth, H = this.renderer.domElement.clientHeight;
    const v = new THREE.Vector3();
    const project = (x: number, y: number, z: number) => { v.set(x, y, z).project(this.camera); return { x: (v.x * 0.5 + 0.5) * W, y: (-v.y * 0.5 + 0.5) * H, visible: v.z < 1 && v.z > -1 }; };

    for (const b of this.bld.values()) {
      const target = Math.max(1, b.inp.floors);
      b.shown += (target - b.shown) * Math.min(1, dt * 1.6);
      const floors = b.shown;
      const h = floors * FLOOR_H;
      b.body.scale.set(b.w, h, b.d);
      b.body.position.y = 0.14 + h / 2;
      for (const m of b.mats) if (m.map) { const tw = (m === b.mats[0] ? b.d : b.w) / 1.4; m.map.repeat.set(tw / this.wtex.N, floors / this.wtex.N); m.emissiveMap!.repeat.copy(m.map.repeat); }
      const door = b.group.getObjectByName("door")!; door.position.set(0, 0.14 + 0.65, b.d / 2 + 0.05);
      this.dressRoof(b, Math.round(floors));
      b.roof.position.y = 0.14 + h;
      const blink = b.roof.getObjectByName("blink"); if (blink) blink.visible = Math.sin(t * 3 + b.seed) > 0;
      // file-touch flash: windows pop bright for a moment
      const since = (now - b.flash) / 1000;
      const boost = since < 0.9 ? (1 - since / 0.9) * 2.5 : 0;
      const lit = Math.min(1, 0.35 + b.inp.stat.files / 50);
      for (const m of b.mats) if (m.emissiveMap) m.emissiveIntensity = SKY[this.opts.sky].win * lit + boost;
      // crane while a run is live here
      const lives = this.liveInfo.filter((l) => l.cwd === b.inp.cwd);
      this.ensureCrane(b, lives.length > 0);
      if (b.crane && b.jib && b.hook && b.beacon) {
        const mh = h + 6;
        const mast = b.crane.getObjectByName("mast")!; mast.scale.set(0.5, mh, 0.5); mast.position.y = mh / 2;
        b.jib.position.y = mh; b.jib.rotation.y = Math.sin(t * 0.35 + b.seed) * 1.3 + 2.4;
        const drop = 3 + Math.sin(t * 0.9 + b.seed) * 1.5;
        const lx = 5 + Math.sin(t * 0.5 + b.seed) * 2.5;
        const line = b.jib.getObjectByName("line")!; line.scale.y = drop; line.position.set(lx, -drop / 2, 0);
        b.hook.position.set(lx, -drop - 0.35, 0);
        b.beacon.position.y = mh + 0.5; b.beacon.visible = Math.sin(t * 5) > 0;
      }
      const top = project(b.x, 0.14 + h + (b.crane ? 7 : b.pitched ? 2.6 : 1.2), b.z);
      if (b.group.userData.label) labels.push({ key: b.inp.cwd, x: top.x, y: top.y, text: b.inp.name, kind: "bld", visible: top.visible, color: b.inp.color });
    }

    // agents at the door for live runs
    const seen = new Set<string>();
    const perCwd = new Map<string, number>();
    for (const run of this.liveInfo) {
      const b = this.bld.get(run.cwd); if (!b) continue;
      seen.add(run.id);
      let g = this.live.get(run.id);
      if (!g) { g = figure(run.color, undefined, run.boss); g.scale.setScalar(1.1); this.scene.add(g); this.live.set(run.id, g); }
      const i = perCwd.get(run.cwd) ?? 0; perCwd.set(run.cwd, i + 1);
      const sway = Math.sin(t * 1.1 + i * 2.1 + b.seed) * 1.6;
      g.position.set(b.x + (i - 0.5) * 1.6 + sway, 0.14, b.z + b.d / 2 + 1.4 + (i % 2) * 0.8);
      g.rotation.y = Math.cos(t * 1.1 + i * 2.1 + b.seed) > 0 ? Math.PI / 2 : -Math.PI / 2;
      g.position.y = 0.14 + Math.abs(Math.sin(t * 8 + i)) * 0.12;
    }
    for (const [id, g] of this.live) if (!seen.has(id)) { this.scene.remove(g); this.live.delete(id); }

    // builders climb the wall for a few seconds per tool call
    const life = 6 / Math.max(0.25, this.opts.speed);
    this.builders = this.builders.filter((bd) => {
      const age = (now - bd.born) / 1000;
      const b = this.bld.get(bd.cwd);
      if (age > life || !b) { this.scene.remove(bd.mesh); return false; }
      const h = b.shown * FLOOR_H;
      const climb = Math.min(1, age / 1.4);
      const y = 0.14 + (h - 1.2) * bd.frac * climb;
      const off = 0.55;
      const pos = [
        [b.x + bd.along * b.w, b.z + b.d / 2 + off, 0],
        [b.x + b.w / 2 + off, b.z + bd.along * b.d, Math.PI / 2],
        [b.x + bd.along * b.w, b.z - b.d / 2 - off, Math.PI],
        [b.x - b.w / 2 - off, b.z + bd.along * b.d, -Math.PI / 2],
      ][bd.side];
      bd.mesh.position.set(pos[0], y, pos[1]);
      bd.mesh.rotation.y = pos[2] + Math.PI;
      bd.mesh.rotation.z = Math.sin(age * 14) * 0.08;
      const fade = age > life - 0.6 ? Math.max(0.01, (life - age) / 0.6) : 1;
      bd.mesh.scale.setScalar(0.9 * fade);
      if (age < 3) { const p = project(bd.mesh.position.x, y + 1.8, bd.mesh.position.z); labels.push({ key: `t${bd.born}`, x: p.x, y: p.y, text: bd.label, kind: "tool", color: hatColor(bd.tool), visible: p.visible }); }
      return true;
    });

    // traffic and clouds
    const { w: mw, d: md } = this.dims;
    for (const c of this.cars) {
      if (!c.mesh.visible) continue;
      const lim = (c.axis === "x" ? mw : md) / 2 - MARGIN - 1;
      c.pos += c.dir * c.v * dt;
      if (c.pos > lim) c.pos = -lim; if (c.pos < -lim) c.pos = lim;
      const lane = c.dir * 0.65;
      if (c.axis === "x") { c.mesh.position.set(c.pos, 0.05, c.line + lane); c.mesh.rotation.y = c.dir > 0 ? 0 : Math.PI; }
      else { c.mesh.position.set(c.line - lane, 0.05, c.pos); c.mesh.rotation.y = c.dir > 0 ? -Math.PI / 2 : Math.PI / 2; }
    }
    for (const c of this.clouds) { c.position.x += c.userData.v * dt; if (c.position.x > mw * 0.8) c.position.x = -mw * 0.8; }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.onLabels(labels);
  };
}
