import * as THREE from 'three';
import { WorldRect } from './ViewportHelper';

/**
 * Converts a BufferGeometry to non-indexed form and attaches a `barycentric` attribute.
 * By default disposes `bufferGeometry` because callers pass temporary geometries that are replaced.
 */
export const addBarycentricCoordinates = (
  bufferGeometry: THREE.BufferGeometry,
  disposeSource = true
) => {
  const geometry = bufferGeometry.index ? bufferGeometry.toNonIndexed() : bufferGeometry.clone();
  if (disposeSource) {
    bufferGeometry.dispose();
  }

  const count = geometry.attributes.position.count;
  const centers = new Float32Array(count * 3);

  for (let i = 0; i < count; i += 3) {
    centers[i * 3] = 1;
    centers[i * 3 + 1] = 0;
    centers[i * 3 + 2] = 0;

    centers[i * 3 + 3] = 0;
    centers[i * 3 + 4] = 1;
    centers[i * 3 + 5] = 0;

    centers[i * 3 + 6] = 0;
    centers[i * 3 + 7] = 0;
    centers[i * 3 + 8] = 1;
  }

  geometry.setAttribute('barycentric', new THREE.BufferAttribute(centers, 3));
  return geometry;
};

export const createHunterSpear = () => {
  const positions: number[] = [];
  const numWings = 3;
  const length = 1.4; 
  const wingWidth = 0.45;
  const wingThickness = 0.05;

  // PIVOT REFACTOR: Tip is at 0, Body extends backward along negative Y
  const tipY = 0;
  const baseY = -length;

  const rotateY = (x: number, y: number, z: number, rad: number) => {
    return [
      x * Math.cos(rad) - z * Math.sin(rad),
      y,
      x * Math.sin(rad) + z * Math.cos(rad)
    ];
  };

  for(let i=0; i<numWings; i++) {
      const angle = (i / numWings) * Math.PI * 2;
      
      const pTip = [0, tipY, 0];
      const pBaseOut = [wingWidth, baseY, 0];
      const pBaseInBack = [0, baseY, -wingThickness];
      const pBaseInFront = [0, baseY, wingThickness];

      // Front Face
      positions.push(...rotateY(pTip[0], pTip[1], pTip[2], angle));
      positions.push(...rotateY(pBaseOut[0], pBaseOut[1], pBaseOut[2], angle));
      positions.push(...rotateY(pBaseInFront[0], pBaseInFront[1], pBaseInFront[2], angle));
      
      // Back Face
      positions.push(...rotateY(pTip[0], pTip[1], pTip[2], angle));
      positions.push(...rotateY(pBaseInBack[0], pBaseInBack[1], pBaseInBack[2], angle));
      positions.push(...rotateY(pBaseOut[0], pBaseOut[1], pBaseOut[2], angle));
  }
  
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return addBarycentricCoordinates(geometry);
};

/**
 * Merges temporary BufferGeometries into a single non-indexed BufferGeometry
 * with guaranteed position, flat/vertex normals, UVs, and barycentric coordinates.
 * Disposes all input geometries.
 */
const mergeGeometries = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
  const nonIndexed: THREE.BufferGeometry[] = [];
  let totalVertices = 0;

  for (const part of parts) {
    const g = part.index ? part.toNonIndexed() : part.clone();
    part.dispose();
    if (!g.attributes.normal) {
      g.computeVertexNormals();
    }
    totalVertices += g.attributes.position.count;
    nonIndexed.push(g);
  }

  const positions = new Float32Array(totalVertices * 3);
  const normals = new Float32Array(totalVertices * 3);
  const uvs = new Float32Array(totalVertices * 2);

  let posOffset = 0;
  let uvOffset = 0;

  for (const g of nonIndexed) {
    const pos = g.attributes.position as THREE.BufferAttribute;
    const norm = g.attributes.normal as THREE.BufferAttribute;
    const uv = g.attributes.uv as THREE.BufferAttribute | undefined;
    const count = pos.count;

    for (let i = 0; i < count; i++) {
      positions[posOffset] = pos.getX(i);
      positions[posOffset + 1] = pos.getY(i);
      positions[posOffset + 2] = pos.getZ(i);

      normals[posOffset] = norm.getX(i);
      normals[posOffset + 1] = norm.getY(i);
      normals[posOffset + 2] = norm.getZ(i);
      posOffset += 3;

      if (uv) {
        uvs[uvOffset] = uv.getX(i);
        uvs[uvOffset + 1] = uv.getY(i);
      } else {
        uvs[uvOffset] = 0;
        uvs[uvOffset + 1] = 0;
      }
      uvOffset += 2;
    }
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return addBarycentricCoordinates(merged);
};

/**
 * Aegis Prism: Hexagonal crystalline bulwark core flanked by 3 cantilevered shield vanes and collar ring.
 */
export const createAegisPrism = () => {
  const parts: THREE.BufferGeometry[] = [];

  // Central hexagonal prism body
  const core = new THREE.CylinderGeometry(0.56, 0.56, 0.96, 6);
  parts.push(core);

  // Top and bottom tapered crystal caps
  const topCap = new THREE.ConeGeometry(0.56, 0.48, 6);
  topCap.translate(0, 0.72, 0);
  parts.push(topCap);

  const botCap = new THREE.ConeGeometry(0.56, 0.48, 6);
  botCap.rotateX(Math.PI);
  botCap.translate(0, -0.72, 0);
  parts.push(botCap);

  // Equatorial hexagonal shield collar ring
  const collar = new THREE.TorusGeometry(0.76, 0.09, 4, 6);
  collar.rotateX(Math.PI / 2);
  parts.push(collar);

  // 3 floating cantilevered orbital shield plates
  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * Math.PI * 2;
    const plate = new THREE.BoxGeometry(0.2, 0.96, 0.74);
    plate.translate(0.92, 0, 0);
    plate.rotateY(angle);
    parts.push(plate);
  }

  return mergeGeometries(parts);
};

/**
 * Mitosis Cell: Twin-lobed dividing bio-geometric cell with pinched bridge, seam collar, and 6 division spikes.
 */
export const createMitosisCell = () => {
  const parts: THREE.BufferGeometry[] = [];

  const leftLobe = new THREE.IcosahedronGeometry(0.58, 0);
  leftLobe.scale(0.98, 1.14, 0.98);
  leftLobe.translate(-0.4, 0, 0);
  parts.push(leftLobe);

  const rightLobe = new THREE.IcosahedronGeometry(0.58, 0);
  rightLobe.scale(0.98, 1.14, 0.98);
  rightLobe.translate(0.4, 0, 0);
  parts.push(rightLobe);

  // Pinched nucleus bridge + central cleavage ring
  const bridge = new THREE.CylinderGeometry(0.26, 0.26, 0.72, 6);
  bridge.rotateZ(Math.PI / 2);
  parts.push(bridge);

  const seam = new THREE.TorusGeometry(0.36, 0.08, 4, 6);
  seam.rotateY(Math.PI / 2);
  parts.push(seam);

  // 6 outward division spikes
  const spikeDirs: [number, number, number][] = [
    [-0.84, 0.42, 0],
    [0.84, 0.42, 0],
    [-0.84, -0.42, 0],
    [0.84, -0.42, 0],
    [0, 0.72, 0],
    [0, -0.72, 0],
  ];
  for (const [sx, sy, sz] of spikeDirs) {
    const spike = new THREE.ConeGeometry(0.18, 0.48, 4);
    const angle = Math.atan2(sy, sx) - Math.PI / 2;
    spike.rotateZ(angle);
    spike.translate(sx, sy, sz);
    parts.push(spike);
  }

  return mergeGeometries(parts);
};

/**
 * Mitosis Shard: Razor-fast split-cell dart spawned when a Mitosis Cell ruptures.
 */
export const createMitosisShard = () => {
  const parts: THREE.BufferGeometry[] = [];

  const nose = new THREE.ConeGeometry(0.46, 1.25, 4);
  nose.translate(0, 0.28, 0);
  parts.push(nose);

  const tail = new THREE.ConeGeometry(0.46, 0.56, 4);
  tail.rotateX(Math.PI);
  tail.translate(0, -0.62, 0);
  parts.push(tail);

  return mergeGeometries(parts);
};

/**
 * Splicer Lance: Twin-rail sniper needle pointing along +Y with capacitor core and wide delta tail fins.
 */
export const createSplicerLance = () => {
  const parts: THREE.BufferGeometry[] = [];

  // Forward sniper needle spire
  const spire = new THREE.ConeGeometry(0.2, 1.26, 4);
  spire.translate(0, 0.78, 0);
  parts.push(spire);

  // Parallel twin accelerator rails
  const leftRail = new THREE.BoxGeometry(0.16, 1.85, 0.2);
  leftRail.translate(-0.34, 0.08, 0);
  parts.push(leftRail);

  const rightRail = new THREE.BoxGeometry(0.16, 1.85, 0.2);
  rightRail.translate(0.34, 0.08, 0);
  parts.push(rightRail);

  // Central capacitor octahedron
  const core = new THREE.OctahedronGeometry(0.42, 0);
  core.translate(0, -0.14, 0);
  parts.push(core);

  // Swept-back delta stabilizer tail fins
  const finL = new THREE.BoxGeometry(0.58, 0.18, 0.12);
  finL.rotateZ(0.48);
  finL.translate(-0.5, -0.68, 0);
  parts.push(finL);

  const finR = new THREE.BoxGeometry(0.58, 0.18, 0.12);
  finR.rotateZ(-0.48);
  finR.translate(0.5, -0.68, 0);
  parts.push(finR);

  return mergeGeometries(parts);
};

/**
 * Leech Parasite: Armored siphon carapace ring with pulsing central reactor and 6 bold radial mandibles.
 */
export const createLeechParasite = () => {
  const parts: THREE.BufferGeometry[] = [];

  // Segmented carapace ring lying in XY plane
  const ring = new THREE.TorusGeometry(0.58, 0.21, 5, 8);
  parts.push(ring);

  // Central pulsing siphon core
  const core = new THREE.OctahedronGeometry(0.38, 0);
  parts.push(core);

  // 6 hooked radial mandibles
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2;
    const fang = new THREE.ConeGeometry(0.16, 0.62, 4);
    fang.rotateZ(angle - Math.PI / 2);
    fang.translate(Math.cos(angle) * 0.9, Math.sin(angle) * 0.9, 0);
    parts.push(fang);
  }

  return mergeGeometries(parts);
};

/**
 * Boss Overlord: Monumental multi-part 3D warlord citadel with distinct dual-zone geometry:
 * - Inner molten reactor core strictly within radius <= 0.68 (r = 0.62)
 * - Clear visual gap (0.62..0.87) separating core from outer dark-obsidian armor rings
 * - Outer octagonal bastion ring, dual counter-canted halos, 4 cardinal turret spires, and 4 diagonal wings strictly at radius >= 0.80
 */
export const createBossOverlord = () => {
  const parts: THREE.BufferGeometry[] = [];

  // Inner faceted reactor core (all vertices at radius 0.62 <= 0.68)
  const core = new THREE.IcosahedronGeometry(0.62, 1);
  parts.push(core);

  // Hollow octagonal citadel bastion armor ring facing the arena camera (inner edge radius >= 0.804)
  const bastion = new THREE.TorusGeometry(0.98, 0.11, 5, 8);
  parts.push(bastion);

  // Wide counter-canted geometric halo ring A (inner radius >= 0.98)
  const haloA = new THREE.TorusGeometry(1.18, 0.11, 5, 8);
  haloA.rotateX(0.46);
  haloA.rotateY(0.24);
  parts.push(haloA);

  // Wide counter-canted geometric halo ring B (inner radius >= 1.22)
  const haloB = new THREE.TorusGeometry(1.42, 0.10, 5, 8);
  haloB.rotateX(-0.54);
  haloB.rotateY(-0.32);
  parts.push(haloB);

  // 4 sharp protruding cardinal turret spires with armored gun mounts (inner face at r >= 0.90)
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);

    const mount = new THREE.BoxGeometry(0.32, 0.34, 0.30);
    mount.rotateZ(angle);
    mount.translate(cos * 1.06, sin * 1.06, 0);
    parts.push(mount);

    // Stubby armoured horn (Round 3): long thin spires read as aim indicators; these read as hull
    const spire = new THREE.ConeGeometry(0.3, 0.6, 4);
    spire.rotateZ(angle - Math.PI / 2);
    spire.translate(cos * 1.4, sin * 1.4, 0);
    parts.push(spire);
  }

  // 4 diagonal armored bastion wings (inner face at r >= 0.88)
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const fin = new THREE.BoxGeometry(0.44, 0.20, 0.24);
    fin.rotateZ(angle);
    fin.translate(Math.cos(angle) * 1.10, Math.sin(angle) * 1.10, 0);
    parts.push(fin);
  }

  return addShardPlates(mergeGeometries(parts));
};

/**
 * Tags every triangle with the centroid + seed of the armour "plate" it belongs to
 * (`aShard` = vec4(plateCenter.xyz, seed)). Triangles are clustered by polar sector
 * and radial band so whole plates move together when the boss shader fractures the
 * shell in phase 3 (cracks open between plates, the reactor core shows through).
 */
const addShardPlates = (geometry: THREE.BufferGeometry, sectors = 14, bandSize = 0.26) => {
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  const triCount = Math.floor(pos.count / 3);
  const triCluster = new Int32Array(triCount);
  const clusterIds = new Map<number, number>();
  const sums: number[] = [];

  for (let t = 0; t < triCount; t++) {
    const i = t * 3;
    const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    const cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    const r = Math.hypot(cx, cy, cz);
    const angle = Math.atan2(cy, cx) + Math.PI;
    const sector = Math.min(sectors - 1, Math.floor((angle / (Math.PI * 2)) * sectors));
    const band = Math.floor(r / bandSize);
    const side = cz >= 0 ? 1 : 0;
    const key = (band * sectors + sector) * 2 + side;
    let id = clusterIds.get(key);
    if (id === undefined) {
      id = clusterIds.size;
      clusterIds.set(key, id);
      sums.push(0, 0, 0, 0);
    }
    triCluster[t] = id;
    sums[id * 4] += cx;
    sums[id * 4 + 1] += cy;
    sums[id * 4 + 2] += cz;
    sums[id * 4 + 3] += 1;
  }

  const shard = new Float32Array(pos.count * 4);
  for (let t = 0; t < triCount; t++) {
    const id = triCluster[t];
    const n = Math.max(1, sums[id * 4 + 3]);
    const px = sums[id * 4] / n;
    const py = sums[id * 4 + 1] / n;
    const pz = sums[id * 4 + 2] / n;
    const h = Math.sin((id + 1) * 12.9898) * 43758.5453;
    const seed = h - Math.floor(h);
    for (let v = 0; v < 3; v++) {
      const o = (t * 3 + v) * 4;
      shard[o] = px;
      shard[o + 1] = py;
      shard[o + 2] = pz;
      shard[o + 3] = seed;
    }
  }

  geometry.setAttribute('aShard', new THREE.BufferAttribute(shard, 4));
  return geometry;
};

export const getNearestPointOnRect = (x: number, y: number, rect: WorldRect) => {
    const cx = Math.max(rect.left, Math.min(x, rect.right));
    const cy = Math.max(rect.bottom, Math.min(y, rect.top));

    const dl = Math.abs(cx - rect.left);
    const dr = Math.abs(cx - rect.right);
    const dt = Math.abs(cy - rect.top);
    const db = Math.abs(cy - rect.bottom);
    
    const min = Math.min(dl, dr, dt, db);
    
    let edgeX = cx;
    let edgeY = cy;
    let normalAngle = 0;

    if (min === dl) { 
        edgeX = rect.left; 
        normalAngle = Math.PI;
    } else if (min === dr) { 
        edgeX = rect.right; 
        normalAngle = 0;
    } else if (min === dt) { 
        edgeY = rect.top; 
        normalAngle = Math.PI / 2;
    } else { 
        edgeY = rect.bottom; 
        normalAngle = -Math.PI / 2;
    }

    return { x: edgeX, y: edgeY, angle: normalAngle };
};
