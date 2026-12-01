"use client";

import { useEffect, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { PATH_LENGTH } from "@/lib/config/path";
import { LED_MODES, useMallStore } from "@/lib/bridge/mallStore";
import { stripGeometry } from "./ribbons";

/**
 * Light strips set into the floor along both edges of the walkway, entrance to exit.
 * Colour travels along the strip and soft pulses run in the walking direction; a faint halo on the
 * floor stands in for bloom. The colour scene is switchable from the HUD (Champagne, Spectrum, Rose, Ice).
 */
const CORE = [1.935, 1.905];
const HALO = [2.0, 1.76];

const PALETTE: Record<string, [THREE.Color, THREE.Color]> = {
  Champagne: [new THREE.Color("#ffd28a"), new THREE.Color("#fff1d6")],
  Spectrum: [new THREE.Color("#ffffff"), new THREE.Color("#ffffff")],
  Rose: [new THREE.Color("#ff7fa8"), new THREE.Color("#ffc3a0")],
  Ice: [new THREE.Color("#7fd8ff"), new THREE.Color("#c8b8ff")],
};

function sided(a: number, b: number, y: number) {
  const L = PATH_LENGTH;
  const left = stripGeometry(0.15, L - 0.15, () => a, () => b, y, { step: 0.2, uvScale: 1 });
  const right = stripGeometry(0.15, L - 0.15, () => -b, () => -a, y, { step: 0.2, uvScale: 1 });
  return mergeGeometries([left, right])!;
}

const vertex = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const fragment = /* glsl */ `
  uniform float uTime;
  uniform float uMode;
  uniform vec3 uA;
  uniform vec3 uB;
  uniform float uHalo;
  varying vec2 vUv; // x = metres along the path, y = lateral offset in metres
  vec3 hsv(float h) { return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }
  void main() {
    float s = vUv.x;
    vec3 col = (uMode > 0.5 && uMode < 1.5)
      ? mix(vec3(1.0), hsv(fract(s * 0.012 - uTime * 0.04)), 0.85)
      : mix(uA, uB, 0.5 + 0.5 * sin(s * 0.09 - uTime * 0.35));
    float pulse = pow(0.5 + 0.5 * sin(s * 0.55 - uTime * 2.6), 8.0);
    float level = 0.55 + 1.1 * pulse;
    if (uHalo > 0.5) {
      float d = abs(abs(vUv.y) - 1.92);
      float k = 1.0 - smoothstep(0.0, 0.16, d);
      gl_FragColor = vec4(col * level * k * k * 0.32, 1.0);
    } else {
      gl_FragColor = vec4(col * level * 1.25, 1.0);
    }
  }
`;

export function LedStrips() {
  const { core, halo, coreMat, haloMat } = useMemo(() => {
    const uniforms = () => ({
      uTime: { value: 0 },
      uMode: { value: 0 },
      uA: { value: PALETTE.Champagne[0].clone() },
      uB: { value: PALETTE.Champagne[1].clone() },
      uHalo: { value: 0 },
    });
    const coreMat = new THREE.ShaderMaterial({ uniforms: uniforms(), vertexShader: vertex, fragmentShader: fragment, toneMapped: false });
    const haloMat = new THREE.ShaderMaterial({
      uniforms: { ...uniforms(), uHalo: { value: 1 } },
      vertexShader: vertex,
      fragmentShader: fragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    return { core: sided(CORE[0], CORE[1], 0.012), halo: sided(HALO[0], HALO[1], 0.01), coreMat, haloMat };
  }, []);
  useEffect(
    () => () => {
      core.dispose();
      halo.dispose();
      coreMat.dispose();
      haloMat.dispose();
    },
    [core, halo, coreMat, haloMat],
  );
  useFrame((st) => {
    const mode = useMallStore.getState().ledMode;
    const [a, b] = PALETTE[mode];
    for (const m of [coreMat, haloMat]) {
      m.uniforms.uTime.value = st.clock.elapsedTime;
      m.uniforms.uMode.value = LED_MODES.indexOf(mode);
      (m.uniforms.uA.value as THREE.Color).lerp(a, 0.08);
      (m.uniforms.uB.value as THREE.Color).lerp(b, 0.08);
    }
  });
  return (
    <group>
      <mesh geometry={halo} material={haloMat} renderOrder={2} />
      <mesh geometry={core} material={coreMat} />
    </group>
  );
}
