"use client";

import { memo, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { BACK_D, FRONT_D, MALL } from "@/lib/config/mall";
import { offsetAt, pointAt } from "@/lib/config/path";
import { SECTIONS, lcdLocal, type PlacedSection } from "@/lib/config/sections";
import { facadeReturns } from "@/lib/config/architecture";
import { useMallStore } from "@/lib/bridge/mallStore";
import { useTutorial } from "@/lib/bridge/tutorialStore";
import { getHerringbone, getReliefWall, getWalnutSlats } from "@/mall/scene/materialTextures";
import { HoloOffers } from "./HoloOffers";
import { LcdScreen } from "@/mall/video/LcdScreen";

const H = MALL.ceiling;
const PORTAL_H = MALL.portalHeight;
const W1_ID = SECTIONS[0].id;

const shared = (() => {
  if (typeof document === "undefined") return null;
  return {
    facade: new THREE.MeshStandardMaterial({ color: "#efe8dc", roughness: 0.38, metalness: 0.02, envMapIntensity: 0.7 }),
    brass: new THREE.MeshStandardMaterial({ color: "#c9a56a", metalness: 0.88, roughness: 0.22, envMapIntensity: 1.3 }),
    lacquer: {
      women: new THREE.MeshPhysicalMaterial({ color: "#2a2023", roughness: 0.18, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.2 }),
      men: new THREE.MeshPhysicalMaterial({ color: "#1b2026", roughness: 0.18, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.2 }),
    },
    fin: new THREE.MeshStandardMaterial({ map: getWalnutSlats(), color: "#ffffff", roughness: 0.5, envMapIntensity: 0.5 }),
    floor: {
      women: new THREE.MeshStandardMaterial({ map: repeated(getHerringbone("light"), 3.2), roughness: 0.32, envMapIntensity: 0.7 }),
      men: new THREE.MeshStandardMaterial({ map: repeated(getHerringbone("smoked"), 3.2), roughness: 0.3, envMapIntensity: 0.7 }),
    },
    downlight: new THREE.MeshBasicMaterial({ color: "#fff3dc", toneMapped: false }),
    light: new THREE.MeshBasicMaterial({ color: "#ffe7c2", toneMapped: false }),
  };
})();

function repeated(t: THREE.Texture | null, n: number) {
  if (!t) return null;
  const c = t.clone();
  c.wrapS = c.wrapT = THREE.RepeatWrapping;
  c.repeat.set(n, n);
  c.needsUpdate = true;
  return c;
}

/** Glowing category text with a baked halo, drawn once per store (no full-screen bloom). */
function signTexture(s: PlacedSection) {
  const w = 1024;
  const h = 192;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  g.clearRect(0, 0, w, h);
  g.textAlign = "center";
  g.textBaseline = "middle";
  const title = s.label.toUpperCase();
  const draw = (blur: number, alpha: number) => {
    g.save();
    g.shadowColor = `rgba(255,196,120,${alpha})`;
    g.shadowBlur = blur;
    const leaf = g.createLinearGradient(0, 40, 0, 120);
    leaf.addColorStop(0, "#fff3d2");
    leaf.addColorStop(0.45, "#e9c47e");
    leaf.addColorStop(0.55, "#c99a4e");
    leaf.addColorStop(1, "#f6dca0");
    g.fillStyle = leaf;
    g.font = '600 78px "Didot", "Bodoni 72", Georgia, "Times New Roman", serif';
    if ("letterSpacing" in g) (g as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = "10px";
    g.fillText(title, w / 2, 82);
    g.restore();
  };
  draw(34, 0.9);
  draw(12, 0.9);
  draw(0, 0);
  g.font = '500 24px "Helvetica Neue", Arial, sans-serif';
  if ("letterSpacing" in g) (g as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = "9px";
  g.fillStyle = "rgba(226,190,130,0.95)";
  g.fillText(s.gender === "women" ? "WOMEN  ·  SHOPNET" : "MEN  ·  SHOPNET", w / 2, 150);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Gold-leaf sign with a light sweep and sparkle that come alive when the customer is near or looks at it. */
function signMaterial(map: THREE.Texture) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: { uMap: { value: map }, uGlow: { value: 0 }, uTime: { value: 0 }, uOpacity: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uGlow;
      uniform float uTime;
      uniform float uOpacity;
      varying vec2 vUv;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main() {
        vec4 t = texture2D(uMap, vUv);
        float phase = fract(uTime / 2.8) * 2.0 - 0.5;
        float sweep = exp(-pow((vUv.x - vUv.y * 0.3 - phase) * 8.0, 2.0));
        vec2 cell = floor(vUv * vec2(160.0, 30.0));
        float tw = step(0.992, hash(cell + floor(uTime * 5.0)));
        float solid = smoothstep(0.55, 0.9, t.a);
        vec3 c = t.rgb * (0.82 + 0.38 * uGlow);
        c += vec3(1.0, 0.92, 0.75) * sweep * uGlow * 1.3 * solid;
        c += vec3(1.0, 0.97, 0.9) * tw * uGlow * solid * 1.2;
        gl_FragColor = vec4(c, t.a * uOpacity);
      }
    `,
  });
}

function quadGeometry(pts: [number, number][], y: number) {
  const g = new THREE.BufferGeometry();
  const [a, b, c, d] = pts;
  g.setAttribute("position", new THREE.Float32BufferAttribute([a[0], y, a[1], b[0], y, b[1], c[0], y, c[1], d[0], y, d[1]], 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

function StoreUnitImpl({ s }: { s: PlacedSection }) {
  const m = shared!;
  const hf = s.halfFront - MALL.fin / 2;
  const back = { l: s.backLeft, r: s.backRight };
  const backMid = { x: (back.l.x + back.r.x) / 2, z: (back.l.z + back.r.z) / 2 };
  const backLen = Math.hypot(back.r.x - back.l.x, back.r.z - back.l.z) - MALL.fin;
  const backAngle = -Math.atan2(back.r.z - back.l.z, back.r.x - back.l.x);
  // sculpted 3D wall panels behind the screen
  const backMat = useMemo(() => {
    const r = getReliefWall(s.gender);
    const rep = (t: THREE.Texture | undefined) => {
      if (!t) return null;
      const c = t.clone();
      c.wrapS = c.wrapT = THREE.RepeatWrapping;
      c.repeat.set(backLen / 1.4, H / 1.4);
      c.needsUpdate = true;
      return c;
    };
    return new THREE.MeshStandardMaterial({
      map: rep(r?.map),
      normalMap: rep(r?.normalMap),
      normalScale: new THREE.Vector2(1.1, 1.1),
      color: "#ffffff",
      roughness: s.gender === "women" ? 0.78 : 0.42,
      metalness: s.gender === "women" ? 0.02 : 0.35,
      envMapIntensity: 0.6,
    });
  }, [s.gender, backLen]);
  const sign = useMemo(() => signTexture(s), [s]);
  const signMat = useMemo(() => signMaterial(sign), [sign]);
  const washMat = useMemo(() => new THREE.MeshBasicMaterial({ color: "#ffd9a0", toneMapped: false }), []);
  const floor = useMemo(
    () =>
      quadGeometry(
        [
          [-hf, 0.02],
          [hf, 0.02],
          [back.r.x - 0.1, back.r.z + 0.05],
          [back.l.x + 0.1, back.l.z + 0.05],
        ],
        0.012,
      ),
    [hf, back.l.x, back.l.z, back.r.x, back.r.z],
  );
  useEffect(
    () => () => {
      sign.dispose();
      signMat.dispose();
      backMat.map?.dispose();
      backMat.normalMap?.dispose();
      backMat.dispose();
      washMat.dispose();
      floor.dispose();
    },
    [sign, signMat, backMat, washMat, floor],
  );

  // W1 stays softly lit behind its scrim until the tutorial's last step
  const isW1 = s.id === W1_ID;
  const signRef = useRef<THREE.Mesh>(null);
  const lightRef = useRef<THREE.Mesh>(null);
  const camera = useThree((st) => st.camera);
  const glint = useRef(0);
  const tmp = useMemo(() => ({ p: new THREE.Vector3(), f: new THREE.Vector3() }), []);
  useFrame((clock, dt) => {
    // the nameplate wakes up when the customer is near it or looks at it
    const sg = signRef.current;
    if (sg) {
      sg.getWorldPosition(tmp.p);
      const dist = tmp.p.distanceTo(camera.position);
      let target = 0;
      if (dist < 16) {
        camera.getWorldDirection(tmp.f);
        const dir = tmp.p.sub(camera.position).normalize();
        const look = THREE.MathUtils.smoothstep(tmp.f.dot(dir), 0.93, 0.99);
        const near = THREE.MathUtils.smoothstep(9 - dist, 0, 5);
        target = Math.max(near, look * THREE.MathUtils.smoothstep(16 - dist, 0, 4));
      }
      glint.current += (target - glint.current) * Math.min(1, dt * 2.5);
      signMat.uniforms.uGlow.value = glint.current;
      signMat.uniforms.uTime.value = clock.clock.elapsedTime;
      washMat.color.setRGB(1, 0.85, 0.63).multiplyScalar(0.45 + 0.75 * glint.current);
    }
    if (!isW1) return;
    const t = useTutorial.getState();
    const k = t.revealed ? Math.min(1, (performance.now() - t.revealAt) / 1600) : 0;
    const level = 0.35 + 0.65 * k;
    signMat.uniforms.uOpacity.value = level;
    if (lightRef.current) (lightRef.current.material as THREE.MeshBasicMaterial).color.setScalar(level);
  });
  const lightMat = useMemo(() => (isW1 ? m.light.clone() : m.light), [isW1, m.light]);
  const boardW = hf * 2 + 0.02;
  const boardH = H - PORTAL_H;
  const frameInset = 0.07;

  return (
    <group position={[s.origin.x, 0, s.origin.z]} rotation-y={s.rotationY}>
      {/* facade returns (each store's own framing, never across the entrance) */}
      {facadeReturns(s).map(([x0, x1]) => (
        <mesh key={x0} position={[(x0 + x1) / 2, PORTAL_H / 2, -0.11]} material={m.facade}>
          <boxGeometry args={[x1 - x0 + 0.02, PORTAL_H, 0.22]} />
        </mesh>
      ))}
      {/* brass jambs */}
      {[-1, 1].map((k) => (
        <mesh key={k} position={[(k * s.opening) / 2, PORTAL_H / 2, -0.11]} material={m.brass}>
          <boxGeometry args={[0.05, PORTAL_H, 0.24]} />
        </mesh>
      ))}
      {/* lacquered nameplate board: brass soffit edge, inset brass frame, gold-leaf name with a light sweep */}
      <mesh position={[0, PORTAL_H + boardH / 2, -0.15]} material={m.lacquer[s.gender]}>
        <boxGeometry args={[boardW, boardH, 0.3]} />
      </mesh>
      {/* soffit edge sits just below the board (no coplanar faces, so no shimmer) */}
      <mesh position={[0, PORTAL_H - 0.012, -0.15]} material={m.brass}>
        <boxGeometry args={[boardW, 0.03, 0.33]} />
      </mesh>
      {/* warm wash along the underside of the board */}
      <mesh position={[0, PORTAL_H - 0.03, 0.005]} material={washMat}>
        <boxGeometry args={[boardW - 0.2, 0.012, 0.012]} />
      </mesh>
      {[
        [0, boardH - frameInset, boardW - 2 * frameInset, 0.022],
        [0, frameInset, boardW - 2 * frameInset, 0.022],
        [-(boardW / 2 - frameInset), boardH / 2, 0.022, boardH - 2 * frameInset + 0.022],
        [boardW / 2 - frameInset, boardH / 2, 0.022, boardH - 2 * frameInset + 0.022],
      ].map(([x, y, w, h], i) => (
        <mesh key={i} position={[x, PORTAL_H + y, 0.008]} material={m.brass}>
          <boxGeometry args={[w, h, 0.018]} />
        </mesh>
      ))}
      <mesh ref={signRef} position={[0, PORTAL_H + 0.58, 0.022]} material={signMat}>
        <planeGeometry args={[Math.min(3.6, boardW - 0.4), Math.min(3.6, boardW - 0.4) * (192 / 1024)]} />
      </mesh>
      {/* interior */}
      <mesh geometry={floor} material={m.floor[s.gender]} />
      <mesh position={[backMid.x, H / 2, backMid.z + 0.02]} rotation-y={backAngle} material={backMat}>
        <planeGeometry args={[backLen, H]} />
      </mesh>
      <mesh ref={lightRef} position={[backMid.x, H - 0.08, backMid.z + 0.35]} rotation-y={backAngle} material={lightMat}>
        <boxGeometry args={[backLen - 0.5, 0.04, 0.05]} />
      </mesh>
      <LcdScreen section={s} position={lcdLocal(s)} rotationY={backAngle} />
      <HoloOffers s={s} />
      {isW1 && <Scrim s={s} />}
    </group>
  );
}

export const StoreUnit = memo(StoreUnitImpl);

/** Translucent fashion scrim inside W1's portal; it rises into the portal header when the tour ends. */
function Scrim({ s }: { s: PlacedSection }) {
  const ref = useRef<THREE.Mesh>(null);
  const tex = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 256;
    const g = c.getContext("2d")!;
    for (let x = 0; x < 256; x++) {
      const v = 0.5 + 0.5 * Math.sin((x / 256) * Math.PI * 14);
      g.fillStyle = `rgba(250,244,234,${0.45 + v * 0.35})`;
      g.fillRect(x, 0, 1, 256);
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);
  const mat = useMemo(
    () => new THREE.MeshStandardMaterial({ map: tex, transparent: true, opacity: 0.72, roughness: 0.9, side: THREE.DoubleSide, depthWrite: false }),
    [tex],
  );
  useEffect(() => () => (tex.dispose(), mat.dispose()), [tex, mat]);
  useFrame(() => {
    const m = ref.current;
    if (!m) return;
    const t = useTutorial.getState();
    const k = t.revealed ? Math.min(1, (performance.now() - t.revealAt) / 1600) : 0;
    const e = k * k * (3 - 2 * k);
    const h = PORTAL_H * (1 - e);
    m.visible = h > 0.01;
    m.scale.y = Math.max(0.0001, 1 - e);
    m.position.y = PORTAL_H - h / 2;
  });
  return (
    <mesh ref={ref} position={[0, PORTAL_H / 2, -0.17]} material={mat}>
      <planeGeometry args={[s.opening - 0.02, PORTAL_H]} />
    </mesh>
  );
}

/** Radial divider fins (floor to ceiling) with brass nosings, plus row-end pilasters: one draw call each. */
export function Fins() {
  const fins = useMemo(() => {
    const out: { s: number; d0: number; d1: number }[] = [];
    for (const st of SECTIONS) {
      const d0 = st.side === -1 ? FRONT_D : -FRONT_D;
      const d1 = st.side === -1 ? BACK_D : -BACK_D;
      for (const sf of [st.s0, st.s1]) if (!out.some((f) => Math.abs(f.s - sf) < 0.05 && Math.sign(f.d0) === Math.sign(d0))) out.push({ s: sf, d0, d1 });
    }
    return out;
  }, []);
  const body = useRef<THREE.InstancedMesh>(null);
  const nose = useRef<THREE.InstancedMesh>(null);
  const bodyGeo = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);
  useLayoutEffect(() => {
    const o = new THREE.Object3D();
    fins.forEach((f, i) => {
      const a = offsetAt(f.s, f.d0);
      const b = offsetAt(f.s, f.d1);
      const yaw = pointAt(f.s).yaw;
      o.position.set((a.x + b.x) / 2, H / 2, (a.z + b.z) / 2);
      o.rotation.set(0, yaw, 0);
      o.scale.set(Math.hypot(b.x - a.x, b.z - a.z), H, MALL.fin);
      o.updateMatrix();
      body.current?.setMatrixAt(i, o.matrix);
      const n = offsetAt(f.s, f.d0 - Math.sign(f.d0) * 0.012);
      o.position.set(n.x, H / 2, n.z);
      o.scale.set(0.04, H, MALL.fin + 0.04);
      o.updateMatrix();
      nose.current?.setMatrixAt(i, o.matrix);
    });
    if (body.current) body.current.instanceMatrix.needsUpdate = true;
    if (nose.current) nose.current.instanceMatrix.needsUpdate = true;
  }, [fins]);
  if (!shared) return null;
  return (
    <group>
      <instancedMesh ref={body} args={[bodyGeo, shared.fin, fins.length]} />
      <instancedMesh ref={nose} args={[bodyGeo, shared.brass, fins.length]} />
    </group>
  );
}

/** Ceiling downlights in every store, instanced. (The display tables became holographic offer screens.) */
export function Fixtures() {
  const lights = useMemo(() => {
    const out: THREE.Matrix4[] = [];
    const parent = new THREE.Object3D();
    const o = new THREE.Object3D();
    for (const s of SECTIONS) {
      parent.position.set(s.origin.x, 0, s.origin.z);
      parent.rotation.set(0, s.rotationY, 0);
      parent.updateMatrixWorld(true);
      for (const x of s.width > 4 ? [-2.6, 0, 2.6] : [-0.9, 0.9]) {
        o.position.set(x, H - 0.005, -1.8);
        o.rotation.set(Math.PI / 2, 0, 0);
        o.scale.set(0.22, 0.22, 1);
        o.updateMatrix();
        out.push(new THREE.Matrix4().multiplyMatrices(parent.matrixWorld, o.matrix));
      }
    }
    return out;
  }, []);
  const l = useRef<THREE.InstancedMesh>(null);
  const disc = useMemo(() => new THREE.CircleGeometry(0.5, 24), []);
  useLayoutEffect(() => {
    lights.forEach((m, i) => l.current?.setMatrixAt(i, m));
    if (l.current) l.current.instanceMatrix.needsUpdate = true;
  }, [lights]);
  if (!shared) return null;
  return <instancedMesh ref={l} args={[disc, shared.downlight, lights.length]} />;
}

/** All boutiques. Featured state is read inside each LCD; nothing here re-renders per frame. */
export function Stores() {
  useMallStore((st) => st.ready);
  return (
    <group>
      {SECTIONS.map((s) => (
        <StoreUnit key={s.id} s={s} />
      ))}
      <Fins />
      <Fixtures />
    </group>
  );
}
