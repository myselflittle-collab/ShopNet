"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { PlacedSection } from "@/lib/config/sections";
import { catalog } from "@/lib/catalog/mockCatalog";
import { inr } from "@/lib/catalog/productImage";
import { photoUrl } from "@/lib/catalog/photos";
import { HOLO_SANS, HOLO_SERIF, drawCover, holoImage, hologramMaterial } from "./holoShared";

const CW = 512;
const CH = 1536;
const PANE_W = 1.0;
const PANE_H = 0.78;
const NEAR = 15;

const plinth = (() => {
  if (typeof document === "undefined") return null;
  return {
    body: new THREE.MeshPhysicalMaterial({ color: "#121214", roughness: 0.15, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 }),
    brass: new THREE.MeshStandardMaterial({ color: "#c9a56a", metalness: 0.9, roughness: 0.2 }),
    emitter: new THREE.MeshBasicMaterial({ color: "#9fe8ff", toneMapped: false }),
  };
})();

/** One continuous strip of offers, drawn so its top and bottom join when it loops. */
function drawOffers(g: CanvasRenderingContext2D, s: PlacedSection, redraw: () => void) {
  g.clearRect(0, 0, CW, CH);
  const items = catalog.listBySection(s.id);
  const offers = [
    ...items.map((p) => ({
      p,
      title: `${Math.round(((p.mrp - p.price) / p.mrp) * 100)}% OFF`,
      line: p.name,
      price: `${inr(p.price)}  ·  was ${inr(p.mrp)}`,
    })),
    { p: null, title: "BUY 2, SAVE 10%", line: `Any two ${s.label.toLowerCase()} in this store`, price: "Applied at checkout" },
    { p: null, title: "FREE DELIVERY", line: "On orders above ₹1,999", price: "Easy 30-day returns" },
  ];
  const slot = CH / offers.length;
  offers.forEach((o, k) => {
    const y = k * slot;
    // divider
    g.fillStyle = "rgba(160,235,255,0.35)";
    g.fillRect(40, y + 6, CW - 80, 2);
    const thumb = Math.min(118, slot - 40);
    let tx = 40;
    if (o.p) {
      const img = holoImage(photoUrl(o.p.photos[0], 240), redraw);
      g.save();
      g.strokeStyle = "rgba(170,240,255,0.9)";
      g.lineWidth = 3;
      g.strokeRect(40, y + 24, thumb, thumb);
      if (!drawCover(g, img, 42, y + 26, thumb - 4, thumb - 4)) {
        g.fillStyle = "rgba(120,210,240,0.25)";
        g.fillRect(42, y + 26, thumb - 4, thumb - 4);
      }
      g.restore();
      tx = 40 + thumb + 22;
    }
    const maxW = CW - tx - 30;
    g.fillStyle = "#e9fbff";
    g.font = `700 40px ${HOLO_SANS}`;
    g.fillText(o.title, tx, y + 64, maxW);
    g.fillStyle = "#bdf1ff";
    g.font = `400 24px ${HOLO_SANS}`;
    g.fillText(o.line, tx, y + 100, maxW);
    g.fillStyle = "#ffe2a8";
    g.font = `500 22px ${HOLO_SANS}`;
    g.fillText(o.price, tx, y + 132, maxW);
  });
}

function drawHeader(g: CanvasRenderingContext2D, s: PlacedSection) {
  g.clearRect(0, 0, CW, 160);
  g.fillStyle = "#ffe2a8";
  g.font = `600 22px ${HOLO_SANS}`;
  g.letterSpacing = "6px";
  g.fillText("TODAY'S OFFERS", 40, 52);
  g.letterSpacing = "0px";
  g.fillStyle = "#e9fbff";
  g.font = `400 56px ${HOLO_SERIF}`;
  g.fillText(s.label, 38, 118, CW - 80);
  g.fillStyle = "rgba(160,235,255,0.6)";
  g.fillRect(40, 140, CW - 80, 2);
}

/**
 * Free-standing holographic offers screen on a slim plinth (replaces the display table).
 * The store's offers scroll continuously from bottom to top; a fixed title sits above them.
 * Canvases are only drawn once the customer comes near.
 */
export function HoloOffers({ s, x = 0, z = -1.55 }: { s: PlacedSection; x?: number; z?: number }) {
  const camera = useThree((st) => st.camera);
  const group = useRef<THREE.Group>(null);
  const state = useRef({ drawn: false, fade: 0 });
  const { list, head, listMat, headMat } = useMemo(() => {
    const lc = document.createElement("canvas");
    lc.width = CW;
    lc.height = CH;
    const hc = document.createElement("canvas");
    hc.width = CW;
    hc.height = 160;
    const list = new THREE.CanvasTexture(lc);
    list.wrapT = THREE.RepeatWrapping;
    list.colorSpace = THREE.SRGBColorSpace;
    list.anisotropy = 4;
    const head = new THREE.CanvasTexture(hc);
    head.colorSpace = THREE.SRGBColorSpace;
    const tint = "#8fe6ff";
    return {
      list,
      head,
      listMat: hologramMaterial(list, { tint, scroll: 0.03, window: 0.3, lines: 420 }),
      headMat: hologramMaterial(head, { tint, lines: 140 }),
    };
  }, []);
  useEffect(
    () => () => {
      list.dispose();
      head.dispose();
      listMat.dispose();
      headMat.dispose();
    },
    [list, head, listMat, headMat],
  );
  const world = useMemo(() => new THREE.Vector3(), []);

  useFrame((clock, dt) => {
    const g = group.current;
    if (!g) return;
    g.getWorldPosition(world);
    const near = world.distanceTo(camera.position) < NEAR;
    if (near && !state.current.drawn) {
      state.current.drawn = true;
      const lg = (list.image as HTMLCanvasElement).getContext("2d");
      const hg = (head.image as HTMLCanvasElement).getContext("2d");
      const redraw = () => {
        if (lg) drawOffers(lg, s, redraw);
        list.needsUpdate = true;
      };
      redraw();
      if (hg) drawHeader(hg, s);
      head.needsUpdate = true;
    }
    const st = state.current;
    st.fade += ((near ? 1 : 0) - st.fade) * Math.min(1, dt * 3);
    g.visible = st.fade > 0.01;
    const t = clock.clock.elapsedTime;
    for (const m of [listMat, headMat]) {
      m.uniforms.uTime.value = t;
      m.uniforms.uOpacity.value = st.fade;
    }
  });

  if (!plinth) return null;
  return (
    <group position={[x, 0, z]}>
      {/* plinth with a light emitter slot */}
      <mesh position={[0, 0.05, 0]} material={plinth.body}>
        <boxGeometry args={[PANE_W * 0.9, 0.1, 0.34]} />
      </mesh>
      <mesh position={[0, 0.101, 0]} material={plinth.brass}>
        <boxGeometry args={[PANE_W * 0.9 + 0.02, 0.006, 0.36]} />
      </mesh>
      <mesh position={[0, 0.106, 0]} material={plinth.emitter}>
        <boxGeometry args={[PANE_W * 0.82, 0.004, 0.03]} />
      </mesh>
      <group ref={group} visible={false}>
        <mesh position={[0, 0.14 + PANE_H / 2, 0]} material={listMat} renderOrder={6}>
          <planeGeometry args={[PANE_W, PANE_H]} />
        </mesh>
        <mesh position={[0, 0.14 + PANE_H + 0.12, 0]} material={headMat} renderOrder={6}>
          <planeGeometry args={[PANE_W, PANE_W * (160 / CW)]} />
        </mesh>
      </group>
    </group>
  );
}
