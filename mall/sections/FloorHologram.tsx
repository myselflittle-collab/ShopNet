"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { SECTION_BY_ID, type PlacedSection } from "@/lib/config/sections";
import { catalog } from "@/lib/catalog/mockCatalog";
import { inr } from "@/lib/catalog/productImage";
import { photoUrl } from "@/lib/catalog/photos";
import { useMallStore } from "@/lib/bridge/mallStore";
import { lookedStore } from "@/mall/interaction/pick";
import { HOLO_SANS, drawCover, holoImage, hologramMaterial } from "./holoShared";

const PX_PER_M = 300;

interface Layout {
  w: number; // metres across the store
  d: number; // metres front-to-back
  cx: number;
  cz: number;
  cols: number;
  rows: number;
}

function layoutFor(s: PlacedSection): Layout {
  const back = Math.max(s.backLeft.z, s.backRight.z);
  const front = -0.35;
  const z0 = back + 0.45;
  const w = Math.min(s.halfFront * 2 - 0.7, s.width > 4 ? 7 : 3.3);
  const d = front - z0;
  const n = catalog.listBySection(s.id).length;
  const cols = s.width > 4 ? 4 : 3;
  const rows = Math.max(1, Math.min(2, Math.ceil(n / cols)));
  return { w, d, cx: 0, cz: (front + z0) / 2, cols, rows };
}

function rounded(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** Floating glass product cards in true colour, laid out to be read from the portal. */
function drawFloor(g: CanvasRenderingContext2D, W: number, H: number, s: PlacedSection, L: Layout, redraw: () => void) {
  g.clearRect(0, 0, W, H);
  const items = catalog.listBySection(s.id).slice(0, L.cols * L.rows);
  const pad = 30;
  const gap = 40;
  const cw = (W - pad * 2 - gap * (L.cols - 1)) / L.cols;
  const ch = (H - pad * 2 - gap * (L.rows - 1)) / L.rows;
  const side = Math.min(cw, ch);
  const r = side * 0.06;
  items.forEach((p, k) => {
    const c = k % L.cols;
    // first row nearest the portal (bottom of the canvas = front of the store)
    const row = L.rows - 1 - Math.floor(k / L.cols);
    const x = pad + c * (cw + gap) + (cw - side) / 2;
    const y = pad + row * (ch + gap) + (ch - side) / 2;
    // soft light halo under the card
    g.save();
    g.shadowColor = "rgba(140,225,255,0.55)";
    g.shadowBlur = 28;
    rounded(g, x, y, side, side, r);
    g.fillStyle = "rgba(225,246,255,0.20)";
    g.fill();
    g.restore();
    g.save();
    rounded(g, x, y, side, side, r);
    g.lineWidth = 3;
    g.strokeStyle = "rgba(190,240,255,0.85)";
    g.stroke();
    g.restore();
    // the product photo in its own colours, slightly see-through
    const img = holoImage(photoUrl(p.photos[0], 400), redraw);
    const inset = side * 0.05;
    const ph = side * 0.7;
    g.save();
    rounded(g, x + inset, y + inset, side - inset * 2, ph, r * 0.7);
    g.clip();
    g.globalAlpha = 0.88;
    if (!drawCover(g, img, x + inset, y + inset, side - inset * 2, ph)) {
      g.fillStyle = "rgba(200,235,250,0.35)";
      g.fillRect(x + inset, y + inset, side - inset * 2, ph);
    }
    g.restore();
    // caption on a dark glass strip so it stays readable on the light floor
    const capY = y + inset + ph + side * 0.03;
    const capH = side - (capY - y) - inset;
    g.save();
    rounded(g, x + inset, capY, side - inset * 2, capH, r * 0.6);
    g.fillStyle = "rgba(14,22,30,0.62)";
    g.fill();
    g.restore();
    g.textAlign = "center";
    g.fillStyle = "#ffffff";
    g.font = `600 ${Math.round(side * 0.07)}px ${HOLO_SANS}`;
    g.fillText(p.name, x + side / 2, capY + capH * 0.45, side - inset * 4);
    g.fillStyle = "#ffd99a";
    g.font = `700 ${Math.round(side * 0.072)}px ${HOLO_SANS}`;
    g.fillText(inr(p.price), x + side / 2, capY + capH * 0.85);
    g.textAlign = "left";
  });
}

/**
 * The floor projection: while the centre of the view points into a boutique, a grid of laser
 * cards with that store's products floats just above its floor, in true colour but see-through,
 * so the herringbone floor stays visible beneath it.
 */
export function FloorHologram() {
  const camera = useThree((st) => st.camera);
  const mesh = useRef<THREE.Group>(null);
  const cur = useRef<{ id: string | null; want: string | null; fade: number; since: number }>({ id: null, want: null, fade: 0, since: 0 });
  const { canvas, tex, mat } = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 2048;
    canvas.height = 1024;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const mat = hologramMaterial(tex, { lines: 700 });
    return { canvas, tex, mat };
  }, []);
  useEffect(() => () => (tex.dispose(), mat.dispose()), [tex, mat]);

  const show = (s: PlacedSection) => {
    const m = mesh.current;
    if (!m) return;
    const L = layoutFor(s);
    const W = Math.round(Math.min(2048, L.w * PX_PER_M));
    const H = Math.round(Math.min(1024, L.d * PX_PER_M));
    canvas.width = W;
    canvas.height = H;
    const g = canvas.getContext("2d");
    const id = s.id;
    const redraw = () => {
      if (!g || cur.current.id !== id) return;
      drawFloor(g, W, H, s, L, redraw);
      tex.needsUpdate = true;
    };
    redraw();
    tex.dispose(); // canvas size changed: let three re-allocate
    tex.needsUpdate = true;
    m.position.set(s.origin.x, 0, s.origin.z);
    m.rotation.set(0, s.rotationY, 0);
    const plane = m.children[0] as THREE.Mesh;
    plane.position.set(L.cx, 0.06, L.cz);
    plane.scale.set(L.w, L.d, 1);
  };

  useFrame((clock, dt) => {
    const c = cur.current;
    const walking = useMallStore.getState().mode === "walking";
    const looked = walking ? lookedStore(camera) : null;
    const want = looked?.id ?? null;
    // small hold so a passing glance does not flash the projection
    if (want !== c.want) {
      c.want = want;
      c.since = clock.clock.elapsedTime;
    }
    const settled = clock.clock.elapsedTime - c.since > 0.25;
    if (c.id !== c.want && (c.fade < 0.02 || !c.id)) {
      if (settled || !c.want) {
        c.id = c.want;
        if (c.id) {
          const s = SECTION_BY_ID[c.id];
          if (s) show(s);
        }
      }
    }
    const target = c.id && c.id === c.want ? 1 : 0;
    c.fade += (target - c.fade) * Math.min(1, dt * (target ? 3 : 6));
    mat.uniforms.uOpacity.value = c.fade;
    mat.uniforms.uTime.value = clock.clock.elapsedTime;
    if (mesh.current) {
      mesh.current.visible = c.fade > 0.01 && !!c.id;
      // a gentle float above the floor
      const plane = mesh.current.children[0];
      if (plane) plane.position.y = 0.07 + 0.015 * Math.sin(clock.clock.elapsedTime * 1.2);
    }
  });

  return (
    <group ref={mesh} visible={false}>
      <mesh rotation-x={-Math.PI / 2} material={mat} renderOrder={4}>
        <planeGeometry args={[1, 1]} />
      </mesh>
    </group>
  );
}
