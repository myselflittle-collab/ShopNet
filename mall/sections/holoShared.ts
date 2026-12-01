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
 * Hologram material in true colour: the canvas picture is shown with its own colours and its own
 * transparency (normal alpha blending), with only a faint scan texture, a slow light band and soft
 * edges — so it reads like a floating pane of light while the room behind stays visible.
 * `scroll` > 0 makes the picture loop upward (v wraps).
 */
export function hologramMaterial(map: THREE.Texture, opts: { scroll?: number; window?: number; lines?: number }) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: {
      uMap: { value: map },
      uTime: { value: 0 },
      uOpacity: { value: 0 },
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
      uniform float uScroll;
      uniform float uWindow;
      uniform float uLines;
      varying vec2 vUv;
      void main() {
        vec2 uv = vUv;
        if (uScroll > 0.0) uv.y = fract(uv.y * uWindow - uTime * uScroll);
        vec4 tex = texture2D(uMap, uv);
        float lines = 0.97 + 0.03 * sin(vUv.y * uLines + uTime * 2.0);
        float band = (1.0 - smoothstep(0.0, 0.08, abs(fract(vUv.y - uTime * 0.08) - 0.5))) * 0.12;
        vec2 e = min(vUv, 1.0 - vUv);
        float edge = smoothstep(0.0, 0.03, e.x) * smoothstep(0.0, 0.04, e.y);
        vec3 c = tex.rgb * lines + band * vec3(0.75, 0.95, 1.0);
        gl_FragColor = vec4(c, tex.a * edge * uOpacity);
      }
    `,
  });
}
