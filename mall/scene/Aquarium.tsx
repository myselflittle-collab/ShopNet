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
 * The sea life is real footage (or, until the footage exists, a photographic still) shown on one
 * continuous screen a short way behind one uninterrupted pane of glass. The film runs along the
 * curved wall at nearly its own proportions; each next copy is mirrored so every join is seamless. In front of it, in real 3D: reflective glass, a few rising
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

/**
 * One continuous screen along the whole tank on the picture plane. aAlong = metres along the wall,
 * counted left-to-right as seen from the walkway.
 */
function screenGeometry(t: TankSpec) {
  const d = t.sign * (CORE_D + GAP);
  const g = wallGeometry(t.s0, t.s1, () => d, SILL, TOP, { uScale: 1, vScale: 1 });
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  let total = 0;
  for (let k = 0; k < uv.count; k++) total = Math.max(total, uv.getX(k)); // u = arc length
  const along = new Float32Array(uv.count);
  // seen from the walkway, s runs right-to-left on the left-hand wall
  for (let k = 0; k < uv.count; k++) {
    along[k] = t.sign > 0 ? total - uv.getX(k) : uv.getX(k);
    uv.setXY(k, uv.getX(k), (uv.getY(k) - SILL) / (TOP - SILL));
  }
  g.setAttribute("aAlong", new THREE.BufferAttribute(along, 1));
  return { geo: g, length: total };
}

/**
 * The film runs continuously along the wall at (nearly) its own proportions. Where one copy ends the
 * next starts mirrored, so the join is seamless and the wall reads as a single screen.
 */
function screenMaterial(map: THREE.Texture, time: { value: number }, length: number) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: map },
      uTime: time,
      uTile: { value: 6 },
      uOffset: { value: 0 },
      uStill: { value: 1 },
      uLength: { value: length },
    },
    toneMapped: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute float aAlong;
      varying vec2 vUv;
      varying float vAlong;
      void main() {
        vUv = uv;
        vAlong = aAlong;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uTime;
      uniform float uTile;
      uniform float uOffset;
      uniform float uStill;
      uniform float uLength;
      varying vec2 vUv;
      varying float vAlong;
      ${CAUSTIC}
      void main() {
        float u = (vAlong + uOffset) / uTile;
        float m = mod(u, 2.0);
        float x = m < 1.0 ? m : 2.0 - m; // mirrored repeat: continuous at every join
        vec2 uv = vec2(x, vUv.y);
        // light refraction through moving water (a touch more on stills, which have no motion of their own)
        uv += vec2(sin(vUv.y * 38.0 + uTime * 1.3 + vAlong), cos(vAlong * 6.0 + uTime * 1.05)) * mix(0.0008, 0.0016, uStill);
        uv = clamp(uv, 0.001, 0.999);
        vec3 c = texture2D(uMap, uv).rgb;
        if (uStill > 0.5) {
          float sand = smoothstep(0.32, 0.0, vUv.y);
          c += c * aqCaustic(vec2(vAlong * 1.8, vUv.y * 5.0), uTime * 0.45) * 0.45 * sand;
          c *= 1.0 + 0.07 * sin(uTime * 0.6 + vAlong * 2.5) * smoothstep(0.45, 1.0, vUv.y);
        }
        // the water darkens only toward the two ends of the tank
        float e = smoothstep(0.0, 1.2, vAlong) * smoothstep(0.0, 1.2, uLength - vAlong);
        c *= 0.75 + 0.25 * e;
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
    const screen = screenGeometry(t);
    // each tank has its own still as fallback; with wall.mp4 both show the same film
    const plate = plateList[(t.seed % plateList.length + plateList.length) % plateList.length];
    const screenMat = screenMaterial(plate.tex, time, screen.length);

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
    // bronze frames only at the two ends: the glass between them is one uninterrupted pane
    const mullions = [t.s0, t.s1].map((s) => {
      const p = offsetAt(s, glassD - t.sign * 0.02);
      const q = offsetAt(s + 0.01, glassD - t.sign * 0.02);
      o.position.set(p.x, (SILL + TOP) / 2, p.z);
      o.rotation.set(0, Math.atan2(-(q.z - p.z), q.x - p.x), 0);
      o.scale.set(0.07, TOP - SILL, 0.06);
      o.updateMatrix();
      return o.matrix.clone();
    });
    return { screen, plate, screenMat, shell, darkMat, bubbleGeo, bubbleMat, glass, glassMat, sill, fascia, mullions };
  }, [t, plateList, time, glassD, plateD]);

  useEffect(
    () => () => {
      parts.screen.geo.dispose();
      parts.screenMat.dispose();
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
    const p = parts.plate;
    const video = p.playing && p.videoTex && p.video ? p.video : null;
    const u = parts.screenMat.uniforms;
    const want = video ? p.videoTex! : p.tex;
    if (u.uMap.value !== want) u.uMap.value = want;
    u.uStill.value = video ? 0 : 1;
    // one copy of the film spans the wall at its own proportions, widened a little (the wall is very long)
    const img = (want as THREE.Texture).image as { videoWidth?: number; width?: number; videoHeight?: number; height?: number } | undefined;
    const w = img?.videoWidth || img?.width || 16;
    const h = img?.videoHeight || img?.height || 9;
    u.uTile.value = (TOP - SILL) * (w / h) * 1.25;
    u.uOffset.value = t.seed * 3.7;

  });

  return (
    <group>
      <mesh geometry={parts.screen.geo} material={parts.screenMat} />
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
