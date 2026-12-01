"use client";

import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { offsetAt } from "@/lib/config/path";

/**
 * Lounge seating along the atrium edge, between the columns: sofas, pairs of lounge chairs with a
 * marble side table, and upholstered benches, each on a low rug. Every piece sits with its back to
 * the core wall and faces the boutiques across the walkway. One merged mesh per material.
 */

type Part = "upholstery" | "cushion" | "wood" | "brass" | "marble" | "rug";
type Piece = { part: Part; geo: THREE.BufferGeometry };

const rbox = (w: number, h: number, d: number, r: number) => new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2, h / 2, d / 2) - 1e-4);
const cyl = (r0: number, r1: number, h: number) => new THREE.CylinderGeometry(r0, r1, h, 20);

function at(g: THREE.BufferGeometry, x: number, y: number, z: number, ry = 0, rx = 0) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, 0, "YXZ")),
    new THREE.Vector3(1, 1, 1),
  );
  g.applyMatrix4(m);
  return g;
}

function legs(out: Piece[], w: number, d: number, h: number, cx = 0, cz = 0, ry = 0) {
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const x = sx * (w / 2 - 0.08);
      const z = sz * (d / 2 - 0.08);
      const c = Math.cos(ry);
      const s = Math.sin(ry);
      out.push({ part: "brass", geo: at(cyl(0.018, 0.012, h), cx + x * c + z * s, h / 2, cz - x * s + z * c) });
    }
}

/** local frame: x along the walkway, +z toward the walkway (the front of the seat), y up */
function sofa(): Piece[] {
  const out: Piece[] = [];
  out.push({ part: "rug", geo: at(new THREE.BoxGeometry(2.8, 0.012, 1.25), 0, 0.006, 0.12) });
  out.push({ part: "upholstery", geo: at(rbox(2.2, 0.2, 0.84, 0.04), 0, 0.22, 0) });
  for (const x of [-0.72, 0, 0.72]) out.push({ part: "cushion", geo: at(rbox(0.7, 0.14, 0.66, 0.06), x, 0.39, 0.07) });
  out.push({ part: "upholstery", geo: at(rbox(2.2, 0.52, 0.2, 0.07), 0, 0.58, -0.32, 0, -0.08) });
  for (const x of [-1.04, 1.04]) out.push({ part: "upholstery", geo: at(rbox(0.16, 0.4, 0.84, 0.06), x, 0.4, 0) });
  for (const x of [-0.55, 0.55]) out.push({ part: "cushion", geo: at(rbox(0.46, 0.36, 0.13, 0.07), x, 0.62, -0.18, x > 0 ? -0.08 : 0.08, -0.15) });
  legs(out, 2.2, 0.84, 0.12);
  return out;
}

function chair(cx: number, ry: number): Piece[] {
  const out: Piece[] = [];
  const c = Math.cos(ry);
  const s = Math.sin(ry);
  const P = (x: number, z: number) => [cx + x * c + z * s, -x * s + z * c] as const;
  let [x, z] = P(0, 0.02);
  out.push({ part: "upholstery", geo: at(rbox(0.74, 0.16, 0.72, 0.06), x, 0.36, z, ry) });
  [x, z] = P(0, 0.04);
  out.push({ part: "cushion", geo: at(rbox(0.6, 0.09, 0.58, 0.04), x, 0.48, z, ry) });
  [x, z] = P(0, -0.3);
  out.push({ part: "upholstery", geo: at(rbox(0.74, 0.5, 0.14, 0.06), x, 0.64, z, ry, -0.16) });
  for (const k of [-1, 1]) {
    [x, z] = P(k * 0.37, 0);
    out.push({ part: "upholstery", geo: at(rbox(0.09, 0.26, 0.68, 0.04), x, 0.5, z, ry) });
  }
  legs(out, 0.74, 0.72, 0.28, cx, 0, ry);
  return out;
}

function lounge(): Piece[] {
  const out: Piece[] = [];
  out.push({ part: "rug", geo: at(new THREE.BoxGeometry(2.6, 0.012, 1.25), 0, 0.006, 0.12) });
  out.push(...chair(-0.68, 0.32), ...chair(0.68, -0.32));
  // marble side table on a brass stem
  out.push({ part: "marble", geo: at(cyl(0.26, 0.26, 0.035), 0, 0.53, -0.05) });
  out.push({ part: "brass", geo: at(cyl(0.025, 0.025, 0.5), 0, 0.27, -0.05) });
  out.push({ part: "brass", geo: at(cyl(0.18, 0.2, 0.025), 0, 0.02, -0.05) });
  return out;
}

function bench(): Piece[] {
  const out: Piece[] = [];
  out.push({ part: "rug", geo: at(new THREE.BoxGeometry(2.5, 0.012, 1.05), 0, 0.006, 0.05) });
  out.push({ part: "wood", geo: at(rbox(2.0, 0.07, 0.5, 0.02), 0, 0.42, 0) });
  out.push({ part: "cushion", geo: at(rbox(1.9, 0.09, 0.44, 0.045), 0, 0.5, 0) });
  for (const x of [-0.82, 0.82]) {
    // brass sled legs
    out.push({ part: "brass", geo: at(new THREE.BoxGeometry(0.03, 0.38, 0.03), x, 0.2, -0.2) });
    out.push({ part: "brass", geo: at(new THREE.BoxGeometry(0.03, 0.38, 0.03), x, 0.2, 0.2) });
    out.push({ part: "brass", geo: at(new THREE.BoxGeometry(0.03, 0.03, 0.46), x, 0.015, 0) });
  }
  return out;
}

const KINDS = [sofa, lounge, bench];

export interface SeatingRun {
  s0: number;
  s1: number;
  /** -1: the atrium edge is on the right of the walkway, +1: on the left */
  sign: number;
  palette: "rose" | "cognac";
}

const PALETTES = {
  rose: { upholstery: "#a9787a", cushion: "#d9bdb0", rug: "#e6dccd" },
  cognac: { upholstery: "#7a4b2d", cushion: "#2f3a50", rug: "#cfc4b3" },
};

export function Seating({ runs, pillarS }: { runs: SeatingRun[]; pillarS: number[][] }) {
  const meshes = useMemo(() => {
    const byPart = new Map<string, THREE.BufferGeometry[]>();
    runs.forEach((r, ri) => {
      const cols = pillarS[ri];
      for (let i = 0; i + 1 < cols.length; i++) {
        const s = (cols[i] + cols[i + 1]) / 2;
        const d = r.sign * 2.86; // back of the seat ~0.4 m off the core wall, front clear of the walkway
        const o = offsetAt(s, d);
        const toWalk = offsetAt(s, 0);
        const zAxis = new THREE.Vector3(toWalk.x - o.x, 0, toWalk.z - o.z).normalize();
        const yAxis = new THREE.Vector3(0, 1, 0);
        const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis);
        const m = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis).setPosition(o.x, 0, o.z);
        const kind = KINDS[(i + ri) % KINDS.length];
        for (const p of kind()) {
          const g = p.geo.index ? p.geo.toNonIndexed() : p.geo;
          g.applyMatrix4(m);
          const key = `${r.palette}:${p.part}`;
          (byPart.get(key) ?? byPart.set(key, []).get(key)!).push(g);
        }
      }
    });
    const out: { key: string; geo: THREE.BufferGeometry; mat: THREE.Material }[] = [];
    for (const [key, list] of byPart) {
      const [pal, part] = key.split(":") as [keyof typeof PALETTES, Part];
      const geo = mergeGeometries(list)!;
      list.forEach((g) => g.dispose());
      const P = PALETTES[pal];
      let mat: THREE.Material;
      if (part === "upholstery" || part === "cushion")
        mat =
          pal === "rose"
            ? new THREE.MeshPhysicalMaterial({ color: P[part], roughness: 0.85, sheen: 1, sheenRoughness: 0.5, sheenColor: new THREE.Color("#f3d9d2") })
            : new THREE.MeshPhysicalMaterial({ color: P[part], roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.4 });
      else if (part === "rug") mat = new THREE.MeshStandardMaterial({ color: P.rug, roughness: 0.95 });
      else if (part === "wood") mat = new THREE.MeshStandardMaterial({ color: "#5a3d28", roughness: 0.45 });
      else if (part === "marble") mat = new THREE.MeshStandardMaterial({ color: "#f2eee8", roughness: 0.12, envMapIntensity: 1 });
      else mat = new THREE.MeshStandardMaterial({ color: "#c9a56a", metalness: 0.9, roughness: 0.22, envMapIntensity: 1.2 });
      out.push({ key, geo, mat });
    }
    return out;
  }, [runs, pillarS]);
  useEffect(
    () => () => {
      for (const m of meshes) {
        m.geo.dispose();
        m.mat.dispose();
      }
    },
    [meshes],
  );
  return (
    <group>
      {meshes.map((m) => (
        <mesh key={m.key} geometry={m.geo} material={m.mat} />
      ))}
    </group>
  );
}
