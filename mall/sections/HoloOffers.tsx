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
const PANE_W = 1.35;
const PANE_H = 1.2;
const PANE_Y = 0.75;
const NEAR = 15;

/** One continuous strip of offers on dark glass, drawn so its top and bottom join when it loops. */
function drawOffers(g: CanvasRenderingContext2D, s: PlacedSection, redraw: () => void) {
  g.clearRect(0, 0, CW, CH);
  g.fillStyle = "rgba(10,16,22,0.5)";
  g.fillRect(0, 0, CW, CH);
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
    g.fillStyle = "rgba(255,226,168,0.4)";
    g.fillRect(36, y + 4, CW - 72, 2);
    const thumb = Math.min(124, slot - 36);
    let tx = 36;
    if (o.p) {
      const img = holoImage(photoUrl(o.p.photos[0], 240), redraw);
      if (!drawCover(g, img, 36, y + 22, thumb, thumb)) {
        g.fillStyle = "rgba(255,255,255,0.15)";
        g.fillRect(36, y + 22, thumb, thumb);
      }
      g.strokeStyle = "rgba(255,226,168,0.8)";
      g.lineWidth = 2;
      g.strokeRect(36, y + 22, thumb, thumb);
      tx = 36 + thumb + 22;
    }
    const maxW = CW - tx - 26;
    g.fillStyle = "#ffffff";
    g.font = `700 40px ${HOLO_SANS}`;
    g.fillText(o.title, tx, y + 62, maxW);
    g.fillStyle = "#e8eef2";
    g.font = `400 24px ${HOLO_SANS}`;
    g.fillText(o.line, tx, y + 98, maxW);
    g.fillStyle = "#ffd99a";
    g.font = `600 23px ${HOLO_SANS}`;
    g.fillText(o.price, tx, y + 130, maxW);
  });
}

function drawHeader(g: CanvasRenderingContext2D, s: PlacedSection) {
  g.clearRect(0, 0, CW, 160);
  g.fillStyle = "rgba(10,16,22,0.62)";
  g.fillRect(0, 0, CW, 160);
  g.fillStyle = "#ffd99a";
  g.font = `600 22px ${HOLO_SANS}`;
  g.letterSpacing = "6px";
  g.fillText("TODAY'S OFFERS", 36, 50);
  g.letterSpacing = "0px";
  g.fillStyle = "#ffffff";
  g.font = `400 58px ${HOLO_SERIF}`;
  g.fillText(s.label, 34, 120, CW - 70);
  g.fillStyle = "rgba(255,226,168,0.7)";
  g.fillRect(36, 146, CW - 72, 2);
}

/** Store-local pose of a hologram panel standing just off one side wall, facing into the store. */
function sidePose(s: PlacedSection, side: -1 | 1) {
  const inner = s.halfFront - 0.06;
  const back = side < 0 ? s.backLeft : s.backRight;
  const ax = side * inner;
  const az = -0.2;
  const bx = back.x - side * 0.06;
  const bz = back.z;
  const t = 0.52;
  const mx = ax + (bx - ax) * t;
  const mz = az + (bz - az) * t;
  // inward normal (perpendicular to the wall, pointing toward the store centre)
  let nx = -(bz - az);
  let nz = bx - ax;
  const l = Math.hypot(nx, nz);
  nx /= l;
  nz /= l;
  if (nx * side > 0) {
    nx = -nx;
    nz = -nz;
  }
  const off = 0.12;
  return { x: mx + nx * off, z: mz + nz * off, yaw: Math.atan2(nx, nz), len: Math.hypot(bx - ax, bz - az) };
}

/**
 * Holographic offers on both side walls of the store, in true colour on see-through dark glass.
 * The store's offers scroll continuously from bottom to top (the two walls run out of step).
 * Canvases are only drawn once the customer comes near.
 */
export function HoloOffers({ s }: { s: PlacedSection }) {
  const camera = useThree((st) => st.camera);
  const group = useRef<THREE.Group>(null);
  const state = useRef({ drawn: false, fade: 0 });
  const { list, head, mats } = useMemo(() => {
    const lc = document.createElement("canvas");
    lc.width = CW;
    lc.height = CH;
    const hc = document.createElement("canvas");
    hc.width = CW;
    hc.height = 160;
    const list = new THREE.CanvasTexture(lc);
    list.wrapT = THREE.RepeatWrapping;
    list.colorSpace = THREE.SRGBColorSpace;
    list.anisotropy = 8;
    const head = new THREE.CanvasTexture(hc);
    head.colorSpace = THREE.SRGBColorSpace;
    head.anisotropy = 8;
    const mats = [0, 1].map(() => ({
      list: hologramMaterial(list, { scroll: 0.025, window: 0.34, lines: 420 }),
      head: hologramMaterial(head, { lines: 140 }),
    }));
    return { list, head, mats };
  }, []);
  useEffect(
    () => () => {
      list.dispose();
      head.dispose();
      for (const m of mats) {
        m.list.dispose();
        m.head.dispose();
      }
    },
    [list, head, mats],
  );
  const poses = useMemo(() => [sidePose(s, -1), sidePose(s, 1)], [s]);
  const world = useMemo(() => new THREE.Vector3(), []);

  useFrame((clock, dt) => {
    const g = group.current;
    if (!g) return;
    g.getWorldPosition(world);
    const near = world.distanceTo(camera.position) < NEAR;
    const st = state.current;
    if (near && !st.drawn) {
      st.drawn = true;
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
    st.fade += ((near ? 1 : 0) - st.fade) * Math.min(1, dt * 3);
    g.visible = st.fade > 0.01;
    const t = clock.clock.elapsedTime;
    mats.forEach((m, i) => {
      for (const x of [m.list, m.head]) {
        x.uniforms.uTime.value = t + i * 9;
        x.uniforms.uOpacity.value = st.fade;
      }
    });
  });

  return (
    <group ref={group} visible={false}>
      {poses.map((p, i) => {
        const w = Math.min(PANE_W, p.len - 0.9);
        return (
          <group key={i} position={[p.x, 0, p.z]} rotation-y={p.yaw}>
            <mesh position={[0, PANE_Y + PANE_H / 2, 0]} material={mats[i].list} renderOrder={6}>
              <planeGeometry args={[w, PANE_H]} />
            </mesh>
            <mesh position={[0, PANE_Y + PANE_H + (w * 160) / CW / 2 + 0.02, 0]} material={mats[i].head} renderOrder={6}>
              <planeGeometry args={[w, (w * 160) / CW]} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}
