"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { offsetAt } from "@/lib/config/path";
import { CORE_D, MALL } from "@/lib/config/mall";
import { wallGeometry, stripGeometry } from "./ribbons";

/**
 * Walk-past ocean aquarium set into the atrium (core) wall of each lobe.
 * Everything inside is real geometry: a rippled sand bed, rocks, swaying kelp, schools of sardines
 * and larger reef fish, rising bubbles and shafts of light from a moving surface. Underwater look:
 * distance fog toward deep-water blue measured from the glass, animated caustics on every surface,
 * and a reflective glass front with bronze mullions.
 */

export interface TankSpec {
  s0: number;
  s1: number;
  /** -1: tank on the right of the walkway, +1: on the left */
  sign: number;
  /** a point at the centre of the lobe (for depth-behind-glass) */
  centre: { x: number; z: number };
  /** radius of the glass from the lobe centre */
  glassR: number;
  seed: number;
}

const SILL = 0.45;
const TOP = 3.9;
const SURFACE = 3.78;
const DEPTH = 4.6; // metres from glass to the back of the tank
const H = MALL.ceiling;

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

// ───────────────────────── shared underwater shading ─────────────────────────

const CAUSTIC = /* glsl */ `
  float aqCaustic(vec2 xz, float t) {
    vec2 p = mod(xz * 0.9, 6.28318) - 250.0;
    vec2 i = p;
    float c = 1.0;
    float inten = 0.005;
    for (int n = 0; n < 4; n++) {
      float tt = t * (1.0 - (3.5 / float(n + 1)));
      i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
      c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / inten), p.y / (cos(i.y + tt) / inten)));
    }
    c /= 4.0;
    c = 1.17 - pow(c, 1.4);
    return clamp(pow(abs(c), 8.0), 0.0, 1.5);
  }
  vec3 aqWater(float y) {
    float k = smoothstep(${SILL.toFixed(2)}, ${TOP.toFixed(2)}, y);
    return mix(vec3(0.004, 0.035, 0.07), vec3(0.03, 0.19, 0.29), k * k);
  }
`;

interface TankUniforms {
  uTime: { value: number };
  uC: { value: THREE.Vector2 };
  uR: { value: number };
}

/** Adds caustics and depth fog to a standard material (instanced or not). */
function underwater(mat: THREE.MeshStandardMaterial, U: TankUniforms, opts: { caustic?: number; swim?: boolean; sway?: boolean; countershade?: boolean } = {}) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = U.uTime;
    sh.uniforms.uC = U.uC;
    sh.uniforms.uR = U.uR;
    sh.vertexShader = sh.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
         uniform float uTime;
         varying vec3 vAqW;
         varying float vObjY;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
         vObjY = position.y;
         #ifdef USE_INSTANCING
           vec3 aqI = instanceMatrix[3].xyz;
         #else
           vec3 aqI = vec3(0.0);
         #endif
         ${
           opts.swim
             ? `float aqPh = aqI.x * 3.1 + aqI.z * 1.7;
                float aqTail = max(0.0, 0.3 - position.x);
                transformed.z += sin(position.x * 9.0 - uTime * 9.0 + aqPh) * 0.09 * aqTail * aqTail * 4.0;`
             : ""
         }
         ${
           opts.sway
             ? `float aqH = max(0.0, position.y);
                transformed.x += sin(uTime * 0.7 + aqI.x * 1.3 + aqH * 1.6) * 0.14 * aqH * aqH;
                transformed.z += cos(uTime * 0.55 + aqI.z * 1.1 + aqH * 1.2) * 0.08 * aqH * aqH;`
             : ""
         }`,
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
         vec4 aqWp = vec4(transformed, 1.0);
         #ifdef USE_INSTANCING
           aqWp = instanceMatrix * aqWp;
         #endif
         vAqW = (modelMatrix * aqWp).xyz;`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
         uniform float uTime;
         uniform vec2 uC;
         uniform float uR;
         varying vec3 vAqW;
         varying float vObjY;
         ${CAUSTIC}`,
      )
      .replace(
        "#include <color_fragment>",
        opts.countershade
          ? `#include <color_fragment>
             #if defined( USE_COLOR )
               diffuseColor.rgb = mix(vec3(0.86, 0.89, 0.9), vColor.rgb, smoothstep(-0.05, 0.08, vObjY));
             #endif`
          : "#include <color_fragment>",
      )
      .replace(
        "#include <opaque_fragment>",
        `float aqDepth = max(0.0, uR - length(vAqW.xz - uC));
         float aqLight = smoothstep(${SILL.toFixed(2)}, ${TOP.toFixed(2)}, vAqW.y);
         outgoingLight += vec3(0.55, 0.88, 1.0) * aqCaustic(vAqW.xz, uTime * 0.6) * ${(opts.caustic ?? 0.3).toFixed(2)} * (0.35 + 0.65 * aqLight);
         float aqF = 1.0 - exp(-aqDepth * 0.5);
         outgoingLight = mix(outgoingLight * vec3(0.62, 0.86, 1.0), aqWater(vAqW.y), clamp(0.34 + aqF * 0.66, 0.0, 0.96));
         #include <opaque_fragment>`,
      );
  };
  mat.customProgramCacheKey = () => `aq-${opts.swim ? 1 : 0}${opts.sway ? 1 : 0}${opts.countershade ? 1 : 0}-${opts.caustic ?? 0.3}`;
  return mat;
}

// ───────────────────────── geometry builders ─────────────────────────

/** A sand bed between the glass and the back of the tank, with ripples and low dunes. */
function sandGeometry(t: TankSpec, r: () => number) {
  const ds = 0.25;
  const n = Math.ceil((t.s1 - t.s0) / ds);
  const m = 18;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const ph = r() * 10;
  for (let i = 0; i <= n; i++) {
    const s = t.s0 + ((t.s1 - t.s0) * i) / n;
    for (let j = 0; j <= m; j++) {
      const f = j / m;
      const d = t.sign * (CORE_D + 0.02 + f * (DEPTH - 0.04));
      const p = offsetAt(s, d);
      // sand slopes up toward the back, with dunes and ripples
      const y =
        SILL + 0.06 + f * 0.55 + 0.12 * Math.sin(s * 0.31 + ph) * Math.sin(f * 3.1 + s * 0.07) + 0.025 * Math.sin(s * 3.3 + f * 9) + 0.015 * Math.sin(s * 7.1 - f * 5);
      pos.push(p.x, y, p.z);
      uv.push(s, f * DEPTH);
    }
  }
  for (let i = 0; i < n; i++)
    for (let j = 0; j < m; j++) {
      const a = i * (m + 1) + j;
      const b = a + m + 1;
      if (t.sign < 0) idx.push(a, b, a + 1, b, b + 1, a + 1);
      else idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function sandHeight(t: TankSpec, s: number, f: number) {
  return SILL + 0.06 + f * 0.55;
}

/** Rough boulder: a noisy, flattened icosphere. */
function rockGeometry(seed: number) {
  const g = new THREE.IcosahedronGeometry(1, 3);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const r = rng(seed);
  const a = [r() * 6, r() * 6, r() * 6];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const n =
      1 +
      0.22 * Math.sin(x * 2.3 + a[0]) * Math.sin(y * 2.9 + a[1]) +
      0.12 * Math.sin(z * 4.7 + a[2]) * Math.sin(x * 3.9) +
      0.05 * Math.sin(y * 11 + z * 9);
    p.setXYZ(i, x * n, Math.max(-0.35, y * n * 0.62), z * n);
  }
  g.computeVertexNormals();
  return g;
}

/** A kelp frond: a tall, tapering, slightly twisted ribbon rooted at y = 0. */
function kelpGeometry() {
  const g = new THREE.PlaneGeometry(0.2, 1, 1, 16);
  g.translate(0, 0.5, 0);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const x = p.getX(i);
    const w = 0.35 + 0.65 * Math.sin(Math.min(1, y * 1.15) * Math.PI * 0.85);
    const tw = y * 1.4;
    p.setXYZ(i, x * w * Math.cos(tw), y, x * w * Math.sin(tw));
  }
  g.computeVertexNormals();
  return g;
}

/** A laterally compressed fish, nose at +x (length 1), with a forked tail and dorsal fin. */
function fishGeometry() {
  const body = new THREE.SphereGeometry(0.5, 22, 14);
  const p = body.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    let y = p.getY(i) * 0.4;
    let z = p.getZ(i) * 0.14;
    const k = x < 0 ? 1 + x * 1.5 : 1 - Math.pow(x / 0.5, 3) * 0.25;
    y *= k;
    z *= k;
    p.setXYZ(i, x, y, z);
  }
  body.computeVertexNormals();
  const fins = new THREE.BufferGeometry();
  const v = [
    // forked tail
    -0.47, 0, 0, -0.8, 0.22, 0, -0.66, 0.0, 0,
    -0.47, 0, 0, -0.66, 0.0, 0, -0.8, -0.22, 0,
    // dorsal fin
    0.12, 0.16, 0, -0.18, 0.13, 0, -0.06, 0.28, 0,
    // pectoral hint and anal fin
    -0.12, -0.12, 0, -0.32, -0.08, 0, -0.26, -0.2, 0,
  ];
  fins.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
  fins.setAttribute("normal", new THREE.Float32BufferAttribute(Array.from({ length: v.length / 3 }, () => [0, 0, 1]).flat(), 3));
  fins.setAttribute("uv", new THREE.Float32BufferAttribute(Array.from({ length: v.length / 3 }, () => [0, 0]).flat(), 2));
  return mergeGeometries([body.toNonIndexed(), fins])!;
}

// ───────────────────────── fish life ─────────────────────────

interface Fish {
  group: number; // which school / individual track
  off: THREE.Vector3; // (along, depth, up) offset within the school
  size: number;
  deep: number; // body height factor
  wob: number;
}

interface Track {
  w: number; // rad/s along the tank
  ph: number;
  dPh: number;
  yPh: number;
  dMid: number; // fraction of depth
  yMid: number;
  yAmp: number;
}

interface Species {
  name: string;
  colour: string;
  size: [number, number];
  deep: number;
  schools: number;
  perSchool: number;
  speed: number;
  spread: [number, number, number];
}

const SPECIES: Species[] = [
  { name: "sardine", colour: "#3b5c74", size: [0.15, 0.2], deep: 0.9, schools: 3, perSchool: 46, speed: 1, spread: [1.6, 0.7, 0.45] },
  { name: "trevally", colour: "#7f8f99", size: [0.5, 0.7], deep: 1.15, schools: 4, perSchool: 2, speed: 0.6, spread: [1.4, 0.8, 0.5] },
  { name: "snapper", colour: "#a24a3e", size: [0.42, 0.55], deep: 1.2, schools: 3, perSchool: 2, speed: 0.45, spread: [1.2, 0.6, 0.4] },
  { name: "grouper", colour: "#5b4836", size: [0.8, 1.0], deep: 1.35, schools: 2, perSchool: 1, speed: 0.22, spread: [0, 0, 0] },
];

function FishLife({ t, U }: { t: TankSpec; U: TankUniforms }) {
  const { tracks, fish, geo, mat, colours } = useMemo(() => {
    const r = rng(t.seed * 7 + 3);
    const tracks: Track[] = [];
    const fish: Fish[] = [];
    const colours: THREE.Color[] = [];
    const len = t.s1 - t.s0;
    for (const sp of SPECIES) {
      for (let k = 0; k < sp.schools; k++) {
        const gi = tracks.length;
        tracks.push({
          w: ((sp.speed * (0.8 + r() * 0.4)) / len) * Math.PI,
          ph: r() * Math.PI * 2,
          dPh: r() * 6,
          yPh: r() * 6,
          dMid: 0.25 + r() * 0.5,
          yMid: 1.3 + r() * 1.6,
          yAmp: 0.25 + r() * 0.5,
        });
        for (let n = 0; n < sp.perSchool; n++) {
          fish.push({
            group: gi,
            off: new THREE.Vector3((r() - 0.5) * 2 * sp.spread[0], (r() - 0.5) * 2 * sp.spread[1], (r() - 0.5) * 2 * sp.spread[2]),
            size: sp.size[0] + r() * (sp.size[1] - sp.size[0]),
            deep: sp.deep * (0.92 + r() * 0.16),
            wob: r() * 6,
          });
          const c = new THREE.Color(sp.colour);
          c.offsetHSL((r() - 0.5) * 0.03, (r() - 0.5) * 0.1, (r() - 0.5) * 0.08);
          colours.push(c);
        }
      }
    }
    const geo = fishGeometry();
    const mat = underwater(
      new THREE.MeshStandardMaterial({ color: "#ffffff", metalness: 0.55, roughness: 0.32, side: THREE.DoubleSide, envMapIntensity: 1.1 }),
      U,
      { swim: true, countershade: true, caustic: 0.18 },
    );
    return { tracks, fish, geo, mat, colours };
  }, [t, U]);
  useEffect(() => () => (geo.dispose(), mat.dispose()), [geo, mat]);
  const ref = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const m = ref.current;
    if (!m) return;
    colours.forEach((c, i) => m.setColorAt(i, c));
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [colours]);

  const tmp = useMemo(
    () => ({ o: new THREE.Object3D(), a: new THREE.Vector3(), b: new THREE.Vector3(), dir: new THREE.Vector3(), e: new THREE.Euler(0, 0, 0, "YZX") }),
    [],
  );
  const where = (tr: Track, f: Fish, time: number, out: THREE.Vector3) => {
    const len = t.s1 - t.s0;
    const mid = t.s0 + len / 2;
    const s = mid + (len / 2 - 2.2) * Math.sin(tr.w * time + tr.ph) + f.off.x + 0.15 * Math.sin(time * 0.9 + f.wob);
    const depthF = THREE.MathUtils.clamp(tr.dMid + 0.2 * Math.sin(time * 0.11 + tr.dPh) + f.off.y / DEPTH, 0.08, 0.92);
    const d = t.sign * (CORE_D + 0.25 + depthF * (DEPTH - 0.5));
    const y = THREE.MathUtils.clamp(tr.yMid + tr.yAmp * Math.sin(time * 0.17 + tr.yPh) + f.off.z + 0.06 * Math.sin(time * 1.3 + f.wob), SILL + 0.6 + depthF * 0.5, SURFACE - 0.25);
    const p = offsetAt(THREE.MathUtils.clamp(s, t.s0 + 0.4, t.s1 - 0.4), d);
    return out.set(p.x, y, p.z);
  };

  useFrame((st) => {
    const m = ref.current;
    if (!m) return;
    const time = st.clock.elapsedTime;
    const { o, a, b, dir, e } = tmp;
    fish.forEach((f, i) => {
      const tr = tracks[f.group];
      where(tr, f, time, a);
      where(tr, f, time + 0.25, b);
      dir.subVectors(b, a);
      const yaw = Math.atan2(-dir.z, dir.x);
      const pitch = Math.atan2(dir.y, Math.hypot(dir.x, dir.z)) * 0.6;
      e.set(0, yaw, pitch);
      o.position.copy(a);
      o.rotation.copy(e);
      o.scale.set(f.size, f.size * f.deep, f.size);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
  });

  return <instancedMesh ref={ref} args={[geo, mat, fish.length]} frustumCulled={false} />;
}

// ───────────────────────── one tank ─────────────────────────

function Tank({ t, frame, trim }: { t: TankSpec; frame: THREE.Material; trim: THREE.Material }) {
  const U = useMemo<TankUniforms>(
    () => ({ uTime: { value: 0 }, uC: { value: new THREE.Vector2(t.centre.x, t.centre.z) }, uR: { value: t.glassR } }),
    [t],
  );
  const glassD = t.sign * CORE_D;
  const backD = t.sign * (CORE_D + DEPTH);
  const L = t.sign > 0 ? [backD, glassD] : [glassD, backD]; // [left, right] for ribbon builders

  const parts = useMemo(() => {
    const r = rng(t.seed);
    const sand = sandGeometry(t, r);
    const sandMat = underwater(new THREE.MeshStandardMaterial({ color: "#a99a7b", roughness: 0.95, side: THREE.DoubleSide }), U, { caustic: 0.55 });

    // back of the tank: open water fading to deep blue, with distant reef silhouettes
    const back = wallGeometry(t.s0, t.s1, () => backD, SILL, TOP, { uScale: 1, vScale: 1 });
    const backMat = new THREE.ShaderMaterial({
      uniforms: { uTime: U.uTime },
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv; // x = metres along the path, y = height in metres
        ${CAUSTIC}
        float hash(float n) { return fract(sin(n) * 43758.5453); }
        float noise(float x) { float i = floor(x); float f = fract(x); return mix(hash(i), hash(i + 1.0), f * f * (3.0 - 2.0 * f)); }
        void main() {
          float y = vUv.y;
          // open water: deep blue that brightens toward the surface, with soft far shapes
          vec3 c = aqWater(y) * 0.92;
          float far = noise(vUv.x * 0.22) * 0.6 + noise(vUv.x * 0.7 + 3.0) * 0.4;
          float ridge = ${SILL.toFixed(2)} + 0.4 + 1.2 * far;
          c *= 1.0 - 0.35 * (1.0 - smoothstep(ridge - 0.6, ridge + 0.4, y));
          c += vec3(0.2, 0.45, 0.55) * aqCaustic(vec2(vUv.x, y * 2.0), uTime * 0.5) * 0.025 * smoothstep(2.0, 3.9, y);
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
        }
      `,
    });

    // the surface seen from below
    const surface = stripGeometry(t.s0, t.s1, () => L[0], () => L[1], SURFACE, { step: 0.4, uvScale: 1, facing: "down" });
    const surfaceMat = new THREE.ShaderMaterial({
      uniforms: { uTime: U.uTime },
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        ${CAUSTIC}
        void main() {
          float c = aqCaustic(vUv * 1.4, uTime * 0.8);
          vec3 col = vec3(0.05, 0.2, 0.27) + vec3(0.5, 0.8, 0.9) * c * 0.35;
          // the far part of the surface fades into the open water like everything else
          float depth = abs(vUv.y) - ${CORE_D.toFixed(3)};
          col = mix(col, aqWater(${SURFACE.toFixed(2)}) * 0.92, clamp(1.0 - exp(-depth * 0.6), 0.0, 0.97));
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }
      `,
    });

    // closing panels at both ends
    const ends = mergeGeometries(
      [t.s0, t.s1].map((s, i) => {
        const a = offsetAt(s, glassD);
        const b = offsetAt(s, backD);
        const g = new THREE.PlaneGeometry(1, TOP - SILL);
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len = Math.hypot(dx, dz);
        g.scale(len, 1, 1);
        g.rotateY(-Math.atan2(dz, dx) + (i === 0 ? 0 : Math.PI));
        g.translate((a.x + b.x) / 2, (SILL + TOP) / 2, (a.z + b.z) / 2);
        return g;
      }),
    )!;
    const endMat = underwater(new THREE.MeshStandardMaterial({ color: "#3d4a4c", roughness: 0.9, side: THREE.DoubleSide }), U, { caustic: 0.2 });

    // rocks along the back and a few reef outcrops mid-tank
    const rockGeos = [0, 1, 2, 3].map((k) => rockGeometry(t.seed * 31 + k));
    const rockMat = underwater(new THREE.MeshStandardMaterial({ color: "#6d665c", roughness: 0.92, vertexColors: false }), U, { caustic: 0.45 });
    const rocks: THREE.Matrix4[][] = [[], [], [], []];
    const o = new THREE.Object3D();
    const len = t.s1 - t.s0;
    const nRocks = Math.round(len * 1.1);
    for (let i = 0; i < nRocks; i++) {
      const s = t.s0 + 0.5 + r() * (len - 1);
      const back = r() < 0.7;
      const f = back ? 0.72 + r() * 0.26 : 0.3 + r() * 0.4;
      const p = offsetAt(s, t.sign * (CORE_D + f * DEPTH));
      const sc = back ? 0.35 + r() * 0.75 : 0.18 + r() * 0.35;
      o.position.set(p.x, sandHeight(t, s, f) + sc * 0.12, p.z);
      o.rotation.set(r() * 0.4, r() * Math.PI * 2, r() * 0.4);
      o.scale.set(sc * (1 + r() * 0.6), sc * (0.7 + r() * 0.6), sc * (1 + r() * 0.4));
      o.updateMatrix();
      rocks[i % 4].push(o.matrix.clone());
    }

    // kelp forest: clusters near the back and sides
    const kelpGeo = kelpGeometry();
    const kelpMat = underwater(
      new THREE.MeshStandardMaterial({ color: "#5b6a2c", roughness: 0.7, side: THREE.DoubleSide, emissive: "#1c2a0e", emissiveIntensity: 0.4 }),
      U,
      { sway: true, caustic: 0.25 },
    );
    const kelp: THREE.Matrix4[] = [];
    const clusters = Math.round(len / 3.2);
    for (let c = 0; c < clusters; c++) {
      const sc = t.s0 + 1 + r() * (len - 2);
      const fc = 0.5 + r() * 0.45;
      const n = 3 + Math.floor(r() * 6);
      for (let k = 0; k < n; k++) {
        const s = sc + (r() - 0.5) * 1.4;
        const f = Math.min(0.97, fc + (r() - 0.5) * 0.25);
        const p = offsetAt(THREE.MathUtils.clamp(s, t.s0 + 0.2, t.s1 - 0.2), t.sign * (CORE_D + f * DEPTH));
        const h = 1.4 + r() * (SURFACE - SILL - 1.6);
        o.position.set(p.x, sandHeight(t, s, f) - 0.05, p.z);
        o.rotation.set(0, r() * Math.PI * 2, 0);
        o.scale.set(0.8 + r() * 0.8, h, 1);
        o.updateMatrix();
        kelp.push(o.matrix.clone());
      }
    }

    // shafts of light from the surface
    const rays: THREE.Matrix4[] = [];
    const nRays = Math.round(len / 2.6);
    for (let i = 0; i < nRays; i++) {
      const s = t.s0 + 1 + r() * (len - 2);
      const f = 0.2 + r() * 0.65;
      const p = offsetAt(s, t.sign * (CORE_D + f * DEPTH));
      const q = offsetAt(s, 0);
      o.position.set(p.x, (SURFACE + SILL) / 2 + 0.3, p.z);
      o.rotation.set(0, Math.atan2(q.x - p.x, q.z - p.z), 0.18 + r() * 0.12, "YXZ");
      o.scale.set(0.5 + r() * 0.9, SURFACE - SILL, 1);
      o.updateMatrix();
      rays.push(o.matrix.clone());
    }
    const rayGeo = new THREE.PlaneGeometry(1, 1);
    const rayMat = new THREE.ShaderMaterial({
      uniforms: { uTime: U.uTime },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying float vSeed;
        void main() {
          vUv = uv;
          vSeed = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.21;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        varying float vSeed;
        void main() {
          float across = sin(vUv.x * 3.14159);
          float fall = smoothstep(0.0, 1.0, vUv.y);
          float flick = 0.6 + 0.4 * sin(uTime * 0.6 + vSeed * 7.0) * sin(uTime * 0.23 + vSeed * 3.0);
          float a = across * across * fall * flick * 0.05;
          gl_FragColor = vec4(vec3(0.55, 0.85, 0.95) * a, 1.0);
        }
      `,
    });

    // rising bubbles
    const nB = Math.round(len * 3);
    const bpos = new Float32Array(nB * 3);
    const bseed = new Float32Array(nB);
    const emitters = Array.from({ length: Math.max(3, Math.round(len / 9)) }, () => ({ s: t.s0 + 1 + r() * (len - 2), f: 0.4 + r() * 0.5 }));
    for (let i = 0; i < nB; i++) {
      const e = emitters[i % emitters.length];
      const p = offsetAt(e.s + (r() - 0.5) * 0.25, t.sign * (CORE_D + e.f * DEPTH));
      bpos.set([p.x, sandHeight(t, e.s, e.f), p.z], i * 3);
      bseed[i] = r();
    }
    const bubbleGeo = new THREE.BufferGeometry();
    bubbleGeo.setAttribute("position", new THREE.BufferAttribute(bpos, 3));
    bubbleGeo.setAttribute("seed", new THREE.BufferAttribute(bseed, 1));
    const bubbleMat = new THREE.ShaderMaterial({
      uniforms: { uTime: U.uTime },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        uniform float uTime;
        attribute float seed;
        varying float vA;
        void main() {
          vec3 p = position;
          float rise = mod(uTime * (0.35 + seed * 0.35) + seed * 10.0, ${(SURFACE - SILL - 0.6).toFixed(2)});
          p.y += rise;
          p.x += sin(uTime * 2.0 + seed * 20.0 + rise * 3.0) * 0.04;
          p.z += cos(uTime * 1.7 + seed * 13.0 + rise * 2.0) * 0.04;
          vA = smoothstep(0.0, 0.3, rise) * (1.0 - smoothstep(${(SURFACE - SILL - 1.0).toFixed(2)}, ${(SURFACE - SILL - 0.6).toFixed(2)}, rise));
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = (0.025 + seed * 0.035) * 900.0 / -mv.z;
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
          gl_FragColor = vec4(vec3(0.85, 0.97, 1.0), rim * vA * 0.75);
        }
      `,
    });

    // glass front, with bronze sill, fascia and mullions
    const glass = wallGeometry(t.s0, t.s1, () => glassD, SILL, TOP, { uScale: 1, vScale: 1 });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: "#d8f1f4",
      roughness: 0.04,
      metalness: 0,
      transparent: true,
      opacity: 0.1,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      envMapIntensity: 1.4,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const lid = stripGeometry(t.s0, t.s1, () => L[0], () => L[1], TOP, { step: 0.4, uvScale: 1, facing: "down" });
    const inward = (k: number) => () => glassD - t.sign * k;
    const sill = mergeGeometries([
      wallGeometry(t.s0, t.s1, inward(0.03), 0, SILL, { uScale: 1 }),
      stripGeometry(t.s0, t.s1, t.sign > 0 ? () => glassD : inward(0.03), t.sign > 0 ? inward(0.03) : () => glassD, SILL, { uvScale: 1 }),
    ])!;
    const fascia = wallGeometry(t.s0, t.s1, inward(0.03), TOP, H - 0.16, { uScale: 1 });
    const mullions: THREE.Matrix4[] = [];
    for (let s = t.s0; s <= t.s1 + 1e-3; s += (t.s1 - t.s0) / Math.round((t.s1 - t.s0) / 4.8)) {
      const p = offsetAt(s, glassD - t.sign * 0.02);
      const q = offsetAt(s + 0.01, glassD - t.sign * 0.02);
      o.position.set(p.x, (SILL + TOP) / 2, p.z);
      o.rotation.set(0, Math.atan2(-(q.z - p.z), q.x - p.x), 0);
      o.scale.set(0.07, TOP - SILL, 0.06);
      o.updateMatrix();
      mullions.push(o.matrix.clone());
    }

    return {
      sand, sandMat, back, backMat, surface, surfaceMat, ends, endMat,
      rockGeos, rockMat, rocks, kelpGeo, kelpMat, kelp, rayGeo, rayMat, rays,
      bubbleGeo, bubbleMat, glass, glassMat, sill, fascia, mullions, lid,
    };
  }, [t, U, glassD, backD, L]);

  useEffect(
    () => () => {
      for (const v of Object.values(parts)) {
        if (Array.isArray(v)) v.forEach((x) => (x as { dispose?: () => void }).dispose?.());
        else (v as { dispose?: () => void }).dispose?.();
      }
    },
    [parts],
  );

  const box = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);
  const refs = {
    rocks: [useRef<THREE.InstancedMesh>(null), useRef<THREE.InstancedMesh>(null), useRef<THREE.InstancedMesh>(null), useRef<THREE.InstancedMesh>(null)],
    kelp: useRef<THREE.InstancedMesh>(null),
    rays: useRef<THREE.InstancedMesh>(null),
    mull: useRef<THREE.InstancedMesh>(null),
  };
  useEffect(() => {
    parts.rocks.forEach((list, k) => {
      const m = refs.rocks[k].current;
      list.forEach((x, i) => m?.setMatrixAt(i, x));
      if (m) m.instanceMatrix.needsUpdate = true;
    });
    const fill = (m: THREE.InstancedMesh | null, list: THREE.Matrix4[]) => {
      list.forEach((x, i) => m?.setMatrixAt(i, x));
      if (m) {
        m.instanceMatrix.needsUpdate = true;
        m.computeBoundingSphere();
      }
    };
    fill(refs.kelp.current, parts.kelp);
    fill(refs.rays.current, parts.rays);
    fill(refs.mull.current, parts.mullions);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parts]);

  useFrame((st) => {
    U.uTime.value = st.clock.elapsedTime;
  });

  return (
    <group>
      <mesh geometry={parts.back} material={parts.backMat} />
      <mesh geometry={parts.ends} material={parts.endMat} />
      <mesh geometry={parts.lid} material={parts.endMat} />
      <mesh geometry={parts.sand} material={parts.sandMat} />
      {parts.rockGeos.map((g, k) => (
        <instancedMesh key={k} ref={refs.rocks[k]} args={[g, parts.rockMat, parts.rocks[k].length]} frustumCulled={false} />
      ))}
      <instancedMesh ref={refs.kelp} args={[parts.kelpGeo, parts.kelpMat, parts.kelp.length]} frustumCulled={false} />
      <FishLife t={t} U={U} />
      <mesh geometry={parts.surface} material={parts.surfaceMat} renderOrder={1} />
      <instancedMesh ref={refs.rays} args={[parts.rayGeo, parts.rayMat, parts.rays.length]} frustumCulled={false} renderOrder={2} />
      <points geometry={parts.bubbleGeo} material={parts.bubbleMat} frustumCulled={false} renderOrder={3} />
      <mesh geometry={parts.glass} material={parts.glassMat} renderOrder={8} />
      <mesh geometry={parts.sill} material={frame} />
      <mesh geometry={parts.fascia} material={frame} />
      <instancedMesh ref={refs.mull} args={[box, trim, parts.mullions.length]} />
    </group>
  );
}

export function Aquarium({ tanks }: { tanks: TankSpec[] }) {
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
      {tanks.map((t) => (
        <Tank key={t.seed} t={t} frame={frame} trim={trim} />
      ))}
    </group>
  );
}
