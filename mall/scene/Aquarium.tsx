"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { offsetAt } from "@/lib/config/path";
import { CORE_D, MALL } from "@/lib/config/mall";
import { walker } from "@/mall/navigation/walker";
import { stripGeometry, wallGeometry } from "./ribbons";

/**
 * Ocean aquarium set into the atrium (core) wall of each lobe.
 *
 * The sea life is real footage (or, until the footage exists, photographic stills) shown on
 * panels a short way behind the glass, one panel between each pair of bronze mullions. Each panel
 * shows a different crop of a different plate (some mirrored, each at its own time offset), so the
 * 50 m wall never repeats side by side. In front of it, in real 3D: reflective glass, a few rising
 * bubbles, a soft refraction wobble and caustic shimmer on the sand.
 *
 * Cost: two textures (or two decoding videos) for the whole mall and a few hundred triangles.
 */

export interface TankSpec {
  s0: number;
  s1: number;
  /** -1: tank on the right of the walkway, +1: on the left */
  sign: number;
  centre: { x: number; z: number };
  glassR: number;
  seed: number;
}

/**
 * The aquarium plates (photographic stills). If /public/aquarium/wall.mp4 exists, that film plays on
 * every panel of both tanks instead (each panel a different crop, some mirrored); the stills stay as
 * the fallback while it loads or if the file is missing. Replace wall.mp4 and refresh to try another film.
 */
export const WALL_VIDEO = "/aquarium/wall.mp4";
export const AQUARIUM_PLATES: { image: string; video?: string }[] = [
  { image: "/aquarium/plate-1.webp" },
  { image: "/aquarium/plate-2.webp" },
];
const PLATE_ASPECT = 1376 / 768;

const SILL = 0.45;
const TOP = 3.9;
const GAP = 0.4; // glass to picture plane
const H = MALL.ceiling;
const PLAY_RANGE = 14; // metres beyond the ends of a tank where its videos keep playing

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CAUSTIC = /* glsl */ `
  float aqCaustic(vec2 xz, float t) {
    vec2 p = mod(xz * 0.9, 6.28318) - 250.0;
    vec2 i = p;
    float c = 1.0;
    float inten = 0.005;
    for (int n = 0; n < 3; n++) {
      float tt = t * (1.0 - (3.5 / float(n + 1)));
      i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
      c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / inten), p.y / (cos(i.y + tt) / inten)));
    }
    c /= 3.0;
    c = 1.17 - pow(c, 1.4);
    return clamp(pow(abs(c), 8.0), 0.0, 1.5);
  }
`;

/** Shared plate textures: the still, swapped for the video once it is actually playing. */
interface Plate {
  tex: THREE.Texture;
  video: HTMLVideoElement | null;
  videoTex: THREE.VideoTexture | null;
  playing: boolean;
}
let plates: Plate[] | null = null;
let plateUsers = 0;
function acquirePlates(): Plate[] {
  plateUsers++;
  if (plates) return plates;
  const loader = new THREE.TextureLoader();
  const list: Plate[] = AQUARIUM_PLATES.map((p) => {
    const tex = loader.load(p.image);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return { tex, video: null, videoTex: null, playing: false };
  });
  plates = list;
  const attach = (src: string, targets: Plate[]) => {
    const v = document.createElement("video");
    v.src = src;
    v.muted = true;
    v.loop = true;
    v.playsInline = true;
    v.preload = "auto";
    const vt = new THREE.VideoTexture(v);
    vt.colorSpace = THREE.SRGBColorSpace;
    for (const plate of targets) {
      plate.video = v;
      plate.videoTex = vt;
    }
    v.addEventListener("playing", () => targets.forEach((p) => (p.playing = true)));
    v.addEventListener("pause", () => targets.forEach((p) => (p.playing = false)));
    v.addEventListener("error", () =>
      targets.forEach((p) => {
        p.playing = false;
        p.video = null;
      }),
    );
  };
  // one wall film for everything, if it is there (checked first so a missing file makes no video error)
  fetch(WALL_VIDEO, { method: "HEAD", cache: "no-cache" })
    .then((r) => {
      if (plates !== list) return;
      if (r.ok && (r.headers.get("content-type") ?? "").includes("video")) attach(WALL_VIDEO, list);
      else AQUARIUM_PLATES.forEach((p, i) => p.video && attach(p.video, [list[i]]));
    })
    .catch(() => undefined);
  return list;
}
function releasePlates() {
  plateUsers--;
  if (plateUsers > 0 || !plates) return;
  const videos = new Set(plates.map((p) => p.video).filter(Boolean) as HTMLVideoElement[]);
  const vts = new Set(plates.map((p) => p.videoTex).filter(Boolean) as THREE.VideoTexture[]);
  for (const p of plates) p.tex.dispose();
  vts.forEach((t) => t.dispose());
  videos.forEach((v) => {
    v.pause();
    v.removeAttribute("src");
    v.load();
  });
  plates = null;
}

/** Panels between mullions on the picture plane; uv = crop of the plate, aEdge = 0..1 across the panel. */
function panelGeometries(t: TankSpec, mullS: number[], plateCount: number) {
  const r = rng(t.seed);
  const d = t.sign * (CORE_D + GAP);
  const byPlate: THREE.BufferGeometry[][] = Array.from({ length: plateCount }, () => []);
  for (let i = 0; i + 1 < mullS.length; i++) {
    const a = mullS[i];
    const b = mullS[i + 1];
    const g = wallGeometry(a, b, () => d, SILL, TOP, { uScale: 1, vScale: 1 });
    const span = Math.min(1, (b - a) / (TOP - SILL) / PLATE_ASPECT);
    const u0 = r() * (1 - span);
    const mirror = r() < 0.45;
    const uv = g.getAttribute("uv") as THREE.BufferAttribute;
    const edge = new Float32Array(uv.count);
    const seed = new Float32Array(uv.count).fill(r() * 50);
    // seen from the walkway, s runs right-to-left on the left-hand wall
    const flip = t.sign > 0;
    let total = 0;
    for (let k = 0; k < uv.count; k++) total = Math.max(total, uv.getX(k)); // u = arc length along the panel
    for (let k = 0; k < uv.count; k++) {
      let f = uv.getX(k) / total;
      if (flip) f = 1 - f;
      edge[k] = f;
      const fu = mirror ? 1 - f : f;
      uv.setXY(k, u0 + fu * span, (uv.getY(k) - SILL) / (TOP - SILL));
    }
    g.setAttribute("aEdge", new THREE.BufferAttribute(edge, 1));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
    byPlate[(i + t.seed) % plateCount].push(g);
  }
  return byPlate.map((list) => (list.length ? mergeGeometries(list)! : null));
}

function plateMaterial(map: THREE.Texture, time: { value: number }) {
  return new THREE.ShaderMaterial({
    uniforms: { uMap: { value: map }, uTime: time },
    toneMapped: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute float aEdge;
      attribute float aSeed;
      varying vec2 vUv;
      varying float vEdge;
      varying float vSeed;
      void main() {
        vUv = uv;
        vEdge = aEdge;
        vSeed = aSeed;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uTime;
      varying vec2 vUv;
      varying float vEdge;
      varying float vSeed;
      ${CAUSTIC}
      void main() {
        float t = uTime + vSeed;
        // light refraction through moving water
        vec2 uv = vUv + vec2(sin(vUv.y * 38.0 + t * 1.3), cos(vUv.x * 27.0 + t * 1.05)) * 0.0016;
        vec3 c = texture2D(uMap, uv).rgb;
        // caustics dancing over the sand, light rays breathing in the upper water
        float sand = smoothstep(0.32, 0.0, vUv.y);
        c += c * aqCaustic(vec2(vUv.x * 9.0, vUv.y * 5.0) + vSeed, t * 0.45) * 0.45 * sand;
        c *= 1.0 + 0.07 * sin(t * 0.6 + vUv.x * 14.0) * smoothstep(0.45, 1.0, vUv.y);
        // depth: the water darkens toward the mullions
        float e = smoothstep(0.0, 0.07, vEdge) * smoothstep(0.0, 0.07, 1.0 - vEdge);
        c *= 0.7 + 0.3 * e;
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

/** Both tanks share the plates: keep a video playing while either tank is near. */
let registered: TankSpec[] = [];
const nearTank = (k: TankSpec) => walker.s > k.s0 - PLAY_RANGE && walker.s < k.s1 + PLAY_RANGE;

function Tank({ t, frame, trim, lead }: { t: TankSpec; frame: THREE.Material; trim: THREE.Material; lead: boolean }) {
  const time = useMemo(() => ({ value: 0 }), []);
  const glassD = t.sign * CORE_D;
  const plateD = t.sign * (CORE_D + GAP);

  const plateList = useMemo(() => acquirePlates(), []);
  useEffect(() => () => releasePlates(), []);

  const parts = useMemo(() => {
    const L = t.sign > 0 ? [plateD, glassD] : [glassD, plateD];
    const r = rng(t.seed + 5);
    const len = t.s1 - t.s0;
    const n = Math.max(1, Math.round(len / 4.8));
    const mullS = Array.from({ length: n + 1 }, (_, i) => t.s0 + (len * i) / n);
    const panels = panelGeometries(t, mullS, plateList.length);
    const panelMats = plateList.map((p) => plateMaterial(p.tex, time));

    // dark closing surfaces between glass and picture plane
    const darkMat = new THREE.MeshBasicMaterial({ color: "#04121a", side: THREE.DoubleSide });
    const lid = stripGeometry(t.s0, t.s1, () => L[0], () => L[1], TOP, { step: 0.4, uvScale: 1, facing: "down" });
    const floor = stripGeometry(t.s0, t.s1, () => L[0], () => L[1], SILL, { step: 0.4, uvScale: 1 });
    const ends = [t.s0, t.s1].map((s) => {
      const a = offsetAt(s, glassD);
      const b = offsetAt(s, plateD);
      const g = new THREE.PlaneGeometry(1, TOP - SILL);
      g.scale(Math.hypot(b.x - a.x, b.z - a.z), 1, 1);
      g.rotateY(-Math.atan2(b.z - a.z, b.x - a.x));
      g.translate((a.x + b.x) / 2, (SILL + TOP) / 2, (a.z + b.z) / 2);
      return g;
    });
    const shell = mergeGeometries([lid, floor, ...ends].map((g) => (g.index ? g.toNonIndexed() : g)))!;

    // a few bubbles rising just behind the glass
    const nB = Math.round(len * 1.6);
    const bpos = new Float32Array(nB * 3);
    const bseed = new Float32Array(nB);
    const emitters = Array.from({ length: Math.max(3, Math.round(len / 8)) }, () => ({ s: t.s0 + 1 + r() * (len - 2), f: 0.12 + r() * 0.22 }));
    for (let i = 0; i < nB; i++) {
      const e = emitters[i % emitters.length];
      const p = offsetAt(e.s + (r() - 0.5) * 0.3, t.sign * (CORE_D + e.f));
      bpos.set([p.x, SILL + 0.05, p.z], i * 3);
      bseed[i] = r();
    }
    const bubbleGeo = new THREE.BufferGeometry();
    bubbleGeo.setAttribute("position", new THREE.BufferAttribute(bpos, 3));
    bubbleGeo.setAttribute("seed", new THREE.BufferAttribute(bseed, 1));
    const rise = (TOP - SILL - 0.15).toFixed(2);
    const bubbleMat = new THREE.ShaderMaterial({
      uniforms: { uTime: time },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        uniform float uTime;
        attribute float seed;
        varying float vA;
        void main() {
          vec3 p = position;
          float h = mod(uTime * (0.3 + seed * 0.3) + seed * 10.0, ${rise});
          p.y += h;
          p.x += sin(uTime * 2.0 + seed * 20.0 + h * 3.0) * 0.03;
          p.z += cos(uTime * 1.7 + seed * 13.0 + h * 2.0) * 0.03;
          vA = smoothstep(0.0, 0.25, h) * (1.0 - smoothstep(${rise} - 0.4, ${rise}, h));
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = (0.012 + seed * 0.02) * 900.0 / -mv.z;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          vec2 q = gl_PointCoord * 2.0 - 1.0;
          float r = dot(q, q);
          if (r > 1.0) discard;
          float rim = smoothstep(0.55, 1.0, r) + 0.6 * smoothstep(0.25, 0.0, length(q - vec2(-0.35, 0.35)));
          gl_FragColor = vec4(vec3(0.85, 0.95, 1.0), rim * vA * 0.55);
        }
      `,
    });

    // glass front, bronze sill, fascia and mullions
    const glass = wallGeometry(t.s0, t.s1, () => glassD, SILL, TOP, { uScale: 1, vScale: 1 });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: "#d8f1f4",
      roughness: 0.04,
      transparent: true,
      opacity: 0.08,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      envMapIntensity: 1.3,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const inward = (k: number) => () => glassD - t.sign * k;
    const sill = mergeGeometries([
      wallGeometry(t.s0, t.s1, inward(0.03), 0, SILL, { uScale: 1 }),
      stripGeometry(t.s0, t.s1, t.sign > 0 ? () => glassD : inward(0.03), t.sign > 0 ? inward(0.03) : () => glassD, SILL, { uvScale: 1 }),
    ])!;
    const fascia = wallGeometry(t.s0, t.s1, inward(0.03), TOP, H - 0.16, { uScale: 1 });
    const o = new THREE.Object3D();
    const mullions = mullS.map((s) => {
      const p = offsetAt(s, glassD - t.sign * 0.02);
      const q = offsetAt(s + 0.01, glassD - t.sign * 0.02);
      o.position.set(p.x, (SILL + TOP) / 2, p.z);
      o.rotation.set(0, Math.atan2(-(q.z - p.z), q.x - p.x), 0);
      o.scale.set(0.07, TOP - SILL, 0.06);
      o.updateMatrix();
      return o.matrix.clone();
    });
    return { panels, panelMats, shell, darkMat, bubbleGeo, bubbleMat, glass, glassMat, sill, fascia, mullions };
  }, [t, plateList, time, glassD, plateD]);

  useEffect(
    () => () => {
      parts.panels.forEach((g) => g?.dispose());
      parts.panelMats.forEach((m) => m.dispose());
      for (const k of ["shell", "darkMat", "bubbleGeo", "bubbleMat", "glass", "glassMat", "sill", "fascia"] as const) parts[k].dispose();
    },
    [parts],
  );

  const box = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);
  useEffect(() => () => box.dispose(), [box]);
  const mull = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const m = mull.current;
    if (!m) return;
    parts.mullions.forEach((x, i) => m.setMatrixAt(i, x));
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
  }, [parts]);

  useFrame((st) => {
    time.value = st.clock.elapsedTime;
    // the first tank decides playback for the shared videos: play only near either tank, never in a hidden tab
    if (lead) {
      const near = !document.hidden && registered.some(nearTank);
      const videos = new Set(plateList.map((p) => p.video).filter(Boolean) as HTMLVideoElement[]);
      videos.forEach((v) => {
        if (near && v.paused) v.play().catch(() => undefined);
        else if (!near && !v.paused) v.pause();
      });
    }
    plateList.forEach((p, i) => {
      const want = p.playing && p.videoTex ? p.videoTex : p.tex;
      const u = parts.panelMats[i].uniforms.uMap;
      if (u.value !== want) u.value = want;
    });
  });

  return (
    <group>
      {parts.panels.map((g, i) => (g ? <mesh key={i} geometry={g} material={parts.panelMats[i]} /> : null))}
      <mesh geometry={parts.shell} material={parts.darkMat} />
      <points geometry={parts.bubbleGeo} material={parts.bubbleMat} frustumCulled={false} renderOrder={3} />
      <mesh geometry={parts.glass} material={parts.glassMat} renderOrder={8} />
      <mesh geometry={parts.sill} material={frame} />
      <mesh geometry={parts.fascia} material={frame} />
      <instancedMesh ref={mull} args={[box, trim, parts.mullions.length]} />
    </group>
  );
}

export function Aquarium({ tanks }: { tanks: TankSpec[] }) {
  registered = tanks;
  const { frame, trim } = useMemo(
    () => ({
      frame: new THREE.MeshPhysicalMaterial({ color: "#2b2420", roughness: 0.22, metalness: 0.2, clearcoat: 0.8, clearcoatRoughness: 0.1 }),
      trim: new THREE.MeshStandardMaterial({ color: "#b8925a", metalness: 0.9, roughness: 0.25, envMapIntensity: 1.2 }),
    }),
    [],
  );
  useEffect(() => () => (frame.dispose(), trim.dispose()), [frame, trim]);
  return (
    <group>
      {tanks.map((t, i) => (
        <Tank key={t.seed} t={t} frame={frame} trim={trim} lead={i === 0} />
      ))}
    </group>
  );
}
