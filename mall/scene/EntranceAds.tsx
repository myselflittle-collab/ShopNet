"use client";

import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { offsetAt } from "@/lib/config/path";
import { FRONT_D } from "@/lib/config/mall";

/**
 * Two large back-lit SHOPNET campaign walls in the entrance foyer, one on each side.
 * The artwork is drawn from the mall's own campaign stills (no external images).
 */
const S0 = 0.9;
const S1 = 7.4;
const Y0 = 0.55;
const Y1 = 3.65;
const W = 2048;
const HPX = Math.round((W * (Y1 - Y0)) / (S1 - S0));

const SERIF = '"Didot", "Bodoni 72", "Playfair Display", Georgia, "Times New Roman", serif';
const SANS = '"Helvetica Neue", "Segoe UI", system-ui, Arial, sans-serif';

interface Ad {
  side: 1 | -1; // +1 left wall, -1 right wall
  photo: string;
  align: "left" | "right";
  eyebrow: string;
  lines: string[];
  footer: string;
}

const ADS: Ad[] = [
  {
    side: 1,
    photo: "/videos/posters/women-dresses.webp",
    align: "left",
    eyebrow: "THE FASHION MALL",
    lines: ["Women  ·  Men  ·  24 boutiques under one roof"],
    footer: "Walk in. Look around. Step into any store.",
  },
  {
    side: -1,
    photo: "/videos/posters/men-blazers.webp",
    align: "right",
    eyebrow: "THE NEW SEASON",
    lines: ["Tailoring  ·  Denim  ·  Watches  ·  Shoes"],
    footer: "Women's boutiques first, men's beyond the plaza.",
  },
];

function draw(g: CanvasRenderingContext2D, ad: Ad, img: HTMLImageElement | null) {
  g.fillStyle = "#14110e";
  g.fillRect(0, 0, W, HPX);
  if (img && img.naturalWidth) {
    const k = Math.max(W / img.naturalWidth, HPX / img.naturalHeight);
    const sw = W / k;
    const sh = HPX / k;
    g.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) * 0.35, sw, sh, 0, 0, W, HPX);
  }
  const left = ad.align === "left";
  const grad = g.createLinearGradient(left ? 0 : W, 0, left ? W * 0.75 : W * 0.25, 0);
  grad.addColorStop(0, "rgba(12,10,8,0.92)");
  grad.addColorStop(0.55, "rgba(12,10,8,0.55)");
  grad.addColorStop(1, "rgba(12,10,8,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, W, HPX);

  const x = left ? 140 : W - 140;
  g.textAlign = left ? "left" : "right";
  g.textBaseline = "alphabetic";
  g.fillStyle = "#e3c38a";
  g.font = `600 34px ${SANS}`;
  g.letterSpacing = "12px";
  g.fillText(ad.eyebrow, x, 300);
  const leaf = g.createLinearGradient(0, 330, 0, 520);
  leaf.addColorStop(0, "#fff3d2");
  leaf.addColorStop(0.45, "#e9c47e");
  leaf.addColorStop(0.55, "#c99a4e");
  leaf.addColorStop(1, "#f6dca0");
  g.fillStyle = leaf;
  g.shadowColor = "rgba(255,200,120,0.45)";
  g.shadowBlur = 30;
  g.font = `400 200px ${SERIF}`;
  g.letterSpacing = "34px";
  g.fillText("SHOPNET", x + (left ? 0 : 34), 500);
  g.shadowBlur = 0;
  g.letterSpacing = "0px";
  g.fillStyle = "rgba(227,195,138,0.9)";
  g.fillRect(left ? x : x - 520, 560, 520, 3);
  g.fillStyle = "#f6efe3";
  g.font = `400 44px ${SANS}`;
  ad.lines.forEach((l, i) => g.fillText(l, x, 650 + i * 60));
  g.fillStyle = "rgba(246,239,227,0.75)";
  g.font = `italic 400 38px ${SERIF}`;
  g.fillText(ad.footer, x, HPX - 110);
  g.textAlign = "left";
}

function Panel({ ad, frame, glow }: { ad: Ad; frame: THREE.Material; glow: THREE.Material }) {
  const { tex, mat } = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = W;
    c.height = HPX;
    const g = c.getContext("2d")!;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    draw(g, ad, null);
    const img = new Image();
    img.onload = () => {
      draw(g, ad, img);
      tex.needsUpdate = true;
    };
    img.src = ad.photo;
    const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, color: new THREE.Color(0.93, 0.93, 0.93) });
    return { tex, mat };
  }, [ad]);
  useEffect(() => () => (tex.dispose(), mat.dispose()), [tex, mat]);

  // a straight run of wall in the foyer: build a frame facing the walkway
  const sMid = (S0 + S1) / 2;
  const d = ad.side * (FRONT_D - 0.07);
  const o = offsetAt(sMid, d);
  const toWalk = offsetAt(sMid, 0);
  const z = new THREE.Vector3(toWalk.x - o.x, 0, toWalk.z - o.z).normalize();
  const yaw = Math.atan2(z.x, z.z);
  const w = S1 - S0;
  const h = Y1 - Y0;
  const yc = (Y0 + Y1) / 2;
  const bar = 0.05;
  return (
    <group position={[o.x, 0, o.z]} rotation-y={yaw}>
      {/* back-lit halo around the light box */}
      <mesh position={[0, yc, -0.03]} material={glow}>
        <planeGeometry args={[w + 0.16, h + 0.16]} />
      </mesh>
      <mesh position={[0, yc, 0.012]} material={mat}>
        <planeGeometry args={[w, h]} />
      </mesh>
      {[
        [0, Y1 + bar / 2, w + bar * 2, bar],
        [0, Y0 - bar / 2, w + bar * 2, bar],
        [-(w / 2 + bar / 2), yc, bar, h],
        [w / 2 + bar / 2, yc, bar, h],
      ].map(([x, y, bw, bh], i) => (
        <mesh key={i} position={[x, y, 0.02]} material={frame}>
          <boxGeometry args={[bw, bh, 0.06]} />
        </mesh>
      ))}
    </group>
  );
}

export function EntranceAds() {
  const { frame, glow } = useMemo(
    () => ({
      frame: new THREE.MeshStandardMaterial({ color: "#c9a56a", metalness: 0.9, roughness: 0.2, envMapIntensity: 1.2 }),
      glow: new THREE.MeshBasicMaterial({ color: "#ffdca6", toneMapped: false }),
    }),
    [],
  );
  useEffect(() => () => (frame.dispose(), glow.dispose()), [frame, glow]);
  return (
    <group>
      {ADS.map((ad) => (
        <Panel key={ad.side} ad={ad} frame={frame} glow={glow} />
      ))}
    </group>
  );
}
