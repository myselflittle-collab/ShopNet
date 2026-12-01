"use client";

import * as THREE from "three";

/** Image cache for product photos drawn into hologram canvases (Unsplash serves CORS headers). */
const images = new Map<string, HTMLImageElement>();
export function holoImage(src: string, onLoad: () => void) {
  let img = images.get(src);
  if (!img) {
    img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.src = src;
    images.set(src, img);
  }
  if (!(img.complete && img.naturalWidth)) img.addEventListener("load", onLoad, { once: true });
  return img;
}

export function drawCover(g: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number, focusY = 0.3) {
  if (!(img.complete && img.naturalWidth)) return false;
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const k = Math.max(w / iw, h / ih);
  const sw = w / k;
  const sh = h / k;
  g.drawImage(img, (iw - sw) / 2, Math.max(0, (ih - sh) * focusY), sw, sh, x, y, w, h);
  return true;
}

export const HOLO_SANS = '"Helvetica Neue", "Segoe UI", system-ui, Arial, sans-serif';
export const HOLO_SERIF = '"Didot", "Bodoni 72", "Playfair Display", Georgia, "Times New Roman", serif';

/**
 * Additive hologram material: the canvas picture tinted as projected light, with scan lines,
 * a travelling scan band, a soft flicker and faded edges. Whatever is behind stays visible.
 * `scroll` > 0 makes the picture loop upward (v wraps).
 */
export function hologramMaterial(map: THREE.Texture, opts: { tint: THREE.ColorRepresentation; scroll?: number; window?: number; lines?: number }) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: {
      uMap: { value: map },
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uTint: { value: new THREE.Color(opts.tint) },
      uScroll: { value: opts.scroll ?? 0 },
      uWindow: { value: opts.window ?? 1 },
      uLines: { value: opts.lines ?? 380 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uTint;
      uniform float uScroll;
      uniform float uWindow;
      uniform float uLines;
      varying vec2 vUv;
      void main() {
        vec2 uv = vUv;
        if (uScroll > 0.0) uv.y = fract(uv.y * uWindow - uTime * uScroll);
        vec4 tex = texture2D(uMap, uv);
        // projected light: picture colours lifted toward the beam colour
        vec3 c = mix(tex.rgb, tex.rgb * uTint * 1.6, 0.45) + uTint * 0.05;
        float lines = 0.82 + 0.18 * sin(vUv.y * uLines + uTime * 3.0);
        float band = (1.0 - smoothstep(0.0, 0.05, abs(fract(vUv.y - uTime * 0.12) - 0.5))) * 0.5;
        float flicker = 0.94 + 0.06 * sin(uTime * 41.0) * sin(uTime * 13.0);
        vec2 e = min(vUv, 1.0 - vUv);
        float edge = smoothstep(0.0, 0.04, e.x) * smoothstep(0.0, 0.05, e.y);
        float a = tex.a * edge * uOpacity * flicker;
        gl_FragColor = vec4(c * a * (lines + band), 1.0);
      }
    `,
  });
}
