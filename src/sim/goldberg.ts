import { limitVegetation, soilFertility } from "./nutrients";
import { ATMOSPHERE_DEPTH_UNIT, SOIL_RETENTION } from "./surfaceWater";
import { ImprovedNoise } from "three/addons/math/ImprovedNoise.js";
import { Vector3 } from "three/webgpu";

import type { Cell, CellFaceGeometry, GoldbergMeshData, GoldbergPolyhedronGeometry } from "../types";

const PHI = (1 + Math.sqrt(5)) / 2;
const ICO_RADIUS = 1;
const DEFAULT_GOLDBERG_FREQUENCY = 2;

const ICOSAHEDRON_VERTICES: [number, number, number][] = [
  [-1, PHI, 0],
  [1, PHI, 0],
  [-1, -PHI, 0],
  [1, -PHI, 0],
  [0, -1, PHI],
  [0, 1, PHI],
  [0, -1, -PHI],
  [0, 1, -PHI],
  [PHI, 0, -1],
  [PHI, 0, 1],
  [-PHI, 0, -1],
  [-PHI, 0, 1]
];

const ICOSAHEDRON_FACES: [number, number, number][] = [
  [0, 11, 5],
  [0, 5, 1],
  [0, 1, 7],
  [0, 7, 10],
  [0, 10, 11],
  [1, 5, 9],
  [5, 11, 4],
  [11, 10, 2],
  [10, 7, 6],
  [7, 1, 8],
  [3, 9, 4],
  [3, 4, 2],
  [3, 2, 6],
  [3, 6, 8],
  [3, 8, 9],
  [4, 9, 5],
  [2, 4, 11],
  [6, 2, 10],
  [8, 6, 7],
  [9, 8, 1]
];

interface TriangleFace {
  id: number;
  vertices: [number, number, number];
}

interface TriangulationData {
  vertices: Vector3[];
  faces: TriangleFace[];
}

interface GoldbergTopology {
  cells: Cell[];
  triangulation: TriangulationData;
  incidentFaces: Map<number, number[]>;
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const FACE_PLANE_DISTANCE = 1.12;

function createNormalizedVertex(raw: [number, number, number]): Vector3 {
  return new Vector3(...raw).normalize().multiplyScalar(ICO_RADIUS);
}

function toKey(vector: Vector3): string {
  return `${vector.x.toFixed(8)}:${vector.y.toFixed(8)}:${vector.z.toFixed(8)}`;
}

function createTriangulation(frequency = DEFAULT_GOLDBERG_FREQUENCY): TriangulationData {
  const baseVertices = ICOSAHEDRON_VERTICES.map(createNormalizedVertex);
  const vertexIndexByKey = new Map<string, number>();
  const vertices: Vector3[] = [];
  const faces: TriangleFace[] = [];

  const ensureVertex = (position: Vector3): number => {
    const normalized = position.clone().normalize().multiplyScalar(ICO_RADIUS);
    const key = toKey(normalized);
    const existing = vertexIndexByKey.get(key);
    if (existing !== undefined) {
      return existing;
    }

    const id = vertices.length;
    vertices.push(normalized);
    vertexIndexByKey.set(key, id);
    return id;
  };

  const baryVertexId = (
    a: Vector3,
    b: Vector3,
    c: Vector3,
    i: number,
    j: number,
    k: number
  ): number => {
    const weight = 1 / frequency;
    const point = a
      .clone()
      .multiplyScalar(i * weight)
      .add(b.clone().multiplyScalar(j * weight))
      .add(c.clone().multiplyScalar(k * weight));
    return ensureVertex(point);
  };

  for (const [aIndex, bIndex, cIndex] of ICOSAHEDRON_FACES) {
    const a = baseVertices[aIndex];
    const b = baseVertices[bIndex];
    const c = baseVertices[cIndex];
    const grid: number[][] = [];

    for (let row = 0; row <= frequency; row += 1) {
      grid[row] = [];
      for (let col = 0; col <= frequency - row; col += 1) {
        const i = frequency - row - col;
        const j = col;
        const k = row;
        grid[row][col] = baryVertexId(a, b, c, i, j, k);
      }
    }

    for (let row = 0; row < frequency; row += 1) {
      for (let col = 0; col < frequency - row; col += 1) {
        const top = grid[row][col];
        const left = grid[row + 1][col];
        const right = grid[row][col + 1];
        faces.push({
          id: faces.length,
          vertices: [top, right, left]
        });

        if (col < frequency - row - 1) {
          const bottomRight = grid[row + 1][col + 1];
          faces.push({
            id: faces.length,
            vertices: [right, bottomRight, left]
          });
        }
      }
    }
  }

  return { vertices, faces };
}

function buildAdjacency(
  vertexCount: number,
  faces: TriangleFace[]
): Map<number, Set<number>> {
  const adjacency = new Map<number, Set<number>>();

  const ensureSet = (vertexId: number): Set<number> => {
    const existing = adjacency.get(vertexId);
    if (existing) {
      return existing;
    }
    const next = new Set<number>();
    adjacency.set(vertexId, next);
    return next;
  };

  for (const face of faces) {
    const [a, b, c] = face.vertices;
    ensureSet(a).add(b);
    ensureSet(a).add(c);
    ensureSet(b).add(a);
    ensureSet(b).add(c);
    ensureSet(c).add(a);
    ensureSet(c).add(b);
  }

  for (let vertexId = 0; vertexId < vertexCount; vertexId += 1) {
    ensureSet(vertexId);
  }

  return adjacency;
}

function buildIncidentFaces(
  vertexCount: number,
  faces: TriangleFace[]
): Map<number, number[]> {
  const incidentFaces = new Map<number, number[]>();

  for (let vertexId = 0; vertexId < vertexCount; vertexId += 1) {
    incidentFaces.set(vertexId, []);
  }

  for (const face of faces) {
    for (const vertexId of face.vertices) {
      incidentFaces.get(vertexId)?.push(face.id);
    }
  }

  return incidentFaces;
}

function orderedIndicesAroundNormal(
  cellCenter: Vector3,
  points: Vector3[],
  pointIndices: number[]
): number[] {
  const normal = cellCenter.clone().normalize();
  const referenceAxis = Math.abs(normal.y) > 0.9
    ? new Vector3(1, 0, 0)
    : new Vector3(0, 1, 0);
  const tangentX = new Vector3().crossVectors(referenceAxis, normal).normalize();
  const tangentY = new Vector3().crossVectors(normal, tangentX).normalize();

  return points
    .map((point, index) => {
      const projected = point
        .clone()
        .sub(normal.clone().multiplyScalar(point.dot(normal)))
        .normalize();
      const angle = Math.atan2(projected.dot(tangentY), projected.dot(tangentX));
      return { angle, pointIndex: pointIndices[index] };
    })
    .sort((left, right) => left.angle - right.angle)
    .map((entry) => entry.pointIndex);
}

function intersectFacePlanes(a: Vector3, b: Vector3, c: Vector3, distance: number): Vector3 {
  const bc = new Vector3().crossVectors(b, c);
  const ca = new Vector3().crossVectors(c, a);
  const ab = new Vector3().crossVectors(a, b);
  const denominator = a.dot(bc);

  if (Math.abs(denominator) < 1e-8) {
    throw new Error("Failed to intersect Goldberg多面体のface planes.");
  }

  return bc.add(ca).add(ab).multiplyScalar(distance / denominator);
}

function createLocalFrame(normal: Vector3, center: Vector3, firstVertex: Vector3) {
  const fallbackAxis = Math.abs(normal.y) > 0.9
    ? new Vector3(1, 0, 0)
    : new Vector3(0, 1, 0);
  const tangentSeed = firstVertex.clone().sub(center);
  const tangent = tangentSeed.lengthSq() > 1e-10
    ? tangentSeed.clone().normalize()
    : new Vector3().crossVectors(fallbackAxis, normal).normalize();
  const bitangent = new Vector3().crossVectors(normal, tangent).normalize();

  return {
    tangent,
    bitangent
  };
}

function createGoldbergTopology(frequency = DEFAULT_GOLDBERG_FREQUENCY): GoldbergTopology {
  const triangulation = createTriangulation(frequency);
  const adjacency = buildAdjacency(triangulation.vertices.length, triangulation.faces);
  const incidentFaces = buildIncidentFaces(
    triangulation.vertices.length,
    triangulation.faces
  );

  const cells: Cell[] = triangulation.vertices.map((_, cellId) => {
    const neighbors = Array.from(adjacency.get(cellId) ?? []).sort((a, b) => a - b);
    const neighborCount = neighbors.length;

    return {
      id: cellId,
      neighbors,
      neighborCount,
      isPentagon: neighborCount === 5,
      elevation: 0,
      sunlight: 0,
      baseFertility: 0,
      fertility: 0,
      geology: 0,
      area: 0,
      windInflows: [],
      cloudCover: 0,
      nextCloudCover: 0,
      rainfall: 0,
      surfaceOutflow: null,
      waterVapor: 0,
      nextWaterVapor: 0,
      waterVolume: 0,
      moisture: 0,
      nextMoisture: 0,
      vegetation: 0,
      nextVegetation: 0
    };
  });

  return {
    cells,
    triangulation,
    incidentFaces
  };
}

function createGoldbergPolyhedronGeometry(
  topology: GoldbergTopology
): GoldbergPolyhedronGeometry {
  const vertices = topology.triangulation.faces.map((face) => {
    const [a, b, c] = face.vertices.map((id) => topology.triangulation.vertices[id].clone().normalize());
    const vertex = intersectFacePlanes(a, b, c, FACE_PLANE_DISTANCE);
    return [vertex.x, vertex.y, vertex.z] as [number, number, number];
  });

  const faceVectors = vertices.map((vertex) => new Vector3(...vertex));
  const faces: CellFaceGeometry[] = topology.cells.map((cell) => {
    const centerNormal = topology.triangulation.vertices[cell.id].clone().normalize();
    const incidentFaceIds = topology.incidentFaces.get(cell.id) ?? [];
    const orderedVertexIndices = orderedIndicesAroundNormal(
      centerNormal,
      incidentFaceIds.map((vertexId) => faceVectors[vertexId]),
      incidentFaceIds
    );
    const polygonPoints = orderedVertexIndices.map((vertexId) => faceVectors[vertexId]);
    const faceCenter = polygonPoints
      .reduce((sum, point) => sum.add(point.clone()), new Vector3())
      .divideScalar(polygonPoints.length);
    const projectedCenter = centerNormal
      .clone()
      .multiplyScalar(FACE_PLANE_DISTANCE / centerNormal.dot(faceCenter.clone().normalize()));
    const { tangent, bitangent } = createLocalFrame(
      centerNormal,
      faceCenter,
      polygonPoints[0]
    );

    let inradius = Number.POSITIVE_INFINITY;
    let circumradius = 0;

    for (let index = 0; index < polygonPoints.length; index += 1) {
      const point = polygonPoints[index];
      circumradius = Math.max(circumradius, point.distanceTo(faceCenter));

      const next = polygonPoints[(index + 1) % polygonPoints.length];
      const edge = next.clone().sub(point);
      const toCenter = faceCenter.clone().sub(point);
      const edgeLength = edge.length();
      const distanceToEdge = edge.clone().cross(toCenter).length() / edgeLength;
      inradius = Math.min(inradius, distanceToEdge);
    }

    return {
      cellId: cell.id,
      vertexIndices: orderedVertexIndices,
      center: [projectedCenter.x, projectedCenter.y, projectedCenter.z],
      normal: [centerNormal.x, centerNormal.y, centerNormal.z],
      tangent: [tangent.x, tangent.y, tangent.z],
      bitangent: [bitangent.x, bitangent.y, bitangent.z],
      inradius,
      circumradius
    };
  });

  return {
    vertices,
    faces
  };
}

function normalizedNoise(seed: number): number {
  return clamp01(Math.sin(seed * 12.9898) * 43758.5453 % 1 + 0.5);
}

export const SEA_LEVEL = 0.3;

export function initialWaterVolume(area: number, elevation: number, moisture: number) {
  return area * (SOIL_RETENTION * moisture + Math.max(0, SEA_LEVEL - elevation));
}
export const SUN_POSITION = [-4, 0, 4.5] as const;
const SUN_DISTANCE = Math.hypot(...SUN_POSITION);
const AXIAL_TILT = 23.4 * Math.PI / 180;
// 春分の太陽方向と直交し、夏至に北へ傾く黄道上の方向。
const SUMMER_SUN = new Vector3(
  SUN_POSITION[2] * Math.cos(AXIAL_TILT),
  SUN_DISTANCE * Math.sin(AXIAL_TILT),
  -SUN_POSITION[0] * Math.cos(AXIAL_TILT)
);
const sunDirection = new Vector3();

// 光源距離を保ち、星空に対して +Y 軸まわりの自転と同じ向きに黄道を一周する。
export function setSunPosition(target: Vector3, orbitAngle: number) {
  target.set(...SUN_POSITION).multiplyScalar(Math.cos(orbitAngle))
    .addScaledVector(SUMMER_SUN, Math.sin(orbitAngle));
}

export function updateSunlight(cells: Cell[], faces: readonly CellFaceGeometry[], rotationAngle: number, orbitAngle = 0) {
  setSunPosition(sunDirection, orbitAngle);
  sunDirection.normalize();
  // 惑星の +Y 自転の逆回転を太陽方向に一度だけ適用する。
  const cos = Math.cos(rotationAngle);
  const sin = Math.sin(rotationAngle);
  const x = sunDirection.x * cos - sunDirection.z * sin;
  const z = sunDirection.x * sin + sunDirection.z * cos;
  for (const cell of cells) {
    const normal = faces[cell.id].normal;
    cell.sunlight = clamp01(normal[0] * x + normal[1] * sunDirection.y + normal[2] * z);
  }
}

// 球面上の広い起伏と小さな起伏を重ね、セル ID や経度の継ぎ目に依存させない。
function elevationAt({ x, y, z }: Vector3) {
  return clamp01(
    0.47 +
    0.22 * Math.cos(4.8 * x - 1.7 * y) +
    0.21 * Math.sin(5.1 * y + 1.9 * x - 1.4 * z) +
    0.12 * Math.cos(8 * z + 3 * x + 4 * y) +
    0.07 * Math.sin(13 * x - 8 * z) * Math.cos(12 * y)
  );
}

// 球面上の二つのスケールのノイズから、密度の高い領域だけを雲にする。
const planetNoise = new ImprovedNoise();

function cloudCoverAt({ x, y, z }: Vector3) {
  const broad = planetNoise.noise(x * 2.6 + 66, y * 4.6 + 35, z * 2.7);
  const detail = planetNoise.noise(x * 8, y * 8, z * 8);
  return clamp01((broad + detail * 0.18 - 0.51) * 3.7);
}

// 単位球上で面積と、Y 軸まわりの回転 1 rad あたりの流入面積を求める。
function windGeometry(cell: Cell, cells: Cell[], faces: CellFaceGeometry[], corners: Vector3[]) {
  const { normal, vertexIndices } = faces[cell.id];
  const center = new Vector3(...normal);
  let area = 0;
  const windInflows: Cell["windInflows"] = [];
  for (let i = 0; i < vertexIndices.length; i++) {
    const start = vertexIndices[i];
    const end = vertexIndices[(i + 1) % vertexIndices.length];
    const a = corners[start], b = corners[end];
    // 中心と辺の両端を結んだ球面三角形の立体角。
    area += 2 * Math.atan2(center.dot(new Vector3().crossVectors(a, b)),
      1 + center.dot(a) + a.dot(b) + b.dot(center));

    // 外から見て反時計回りの輪郭では、Y が下がる辺から東向きの流れが入る。
    const flux = a.y - b.y;
    if (flux <= 0) continue;
    const from = cell.neighbors.find(id => {
      const indices = faces[id].vertexIndices;
      return indices.includes(start) && indices.includes(end);
    });
    if (from === undefined) throw new Error("Cloud transport requires a shared edge.");
    // 流出元から見て、流入先の反対方向に最も近い近傍を勾配の計算に使う。
    const opposite = new Vector3(...faces[from].normal).multiplyScalar(2).sub(center);
    const alignment = (id: number) => opposite.dot(new Vector3(...faces[id].normal));
    const upstream = cells[from].neighbors.reduce((best, id) =>
      alignment(id) > alignment(best) ? id : best
    );
    windInflows.push({ from, upstream, flux });
  }
  return { area, windInflows };
}

function createInitialPlanetEnvironment(
  cells: Cell[],
  geometry: GoldbergPolyhedronGeometry
): Cell[] {
  const corners = geometry.vertices.map(v => new Vector3(...v).normalize());
  return cells.map((cell) => {
    const face = geometry.faces[cell.id];
    const center = new Vector3(...face.center).normalize();
    const cloudCover = cloudCoverAt(center);
    const elevation = elevationAt(center);
    const belowSeaLevel = elevation < SEA_LEVEL;
    const noiseSeed = center.x * 31.7 + center.y * 19.3 + center.z * 13.1 + cell.id * 0.37;
    const geology = clamp01(
      0.5 + center.y * 0.18 + Math.sin(noiseSeed * 1.9) * 0.24 + normalizedNoise(noiseSeed) * 0.1
    );
    const vegetationNoise = clamp01(
      0.46 + center.x * 0.12 - center.z * 0.08 + Math.cos(noiseSeed * 1.4) * 0.21
    );
    const waterVapor = Math.max(belowSeaLevel ? 0.55 : 0.15, 0.75 * cloudCover);
    const moisture = belowSeaLevel
      ? 1
      : clamp01(0.08 + Math.max(0, SEA_LEVEL + 0.26 - elevation) * 1.6 + geology * 0.08);
    const initialVegetation = belowSeaLevel
      ? 0
      : clamp01(Math.max(0, moisture - 0.18) * 0.72 + vegetationNoise * 0.12 + geology * 0.06);
    const vegetation = limitVegetation(geology, initialVegetation);
    const fertility = soilFertility(geology, vegetation);

    const wind = windGeometry(cell, cells, geometry.faces, corners);
    return {
      ...cell,
      elevation,
      baseFertility: fertility,
      fertility,
      geology,
      ...wind,
      waterVolume: initialWaterVolume(wind.area, elevation, moisture),
      cloudCover,
      nextCloudCover: cloudCover,
      waterVapor,
      nextWaterVapor: waterVapor,
      moisture,
      nextMoisture: moisture,
      vegetation,
      nextVegetation: vegetation
    };
  });
}

function expectedCellCountForFrequency(frequency: number): number {
  return 10 * frequency * frequency + 2;
}

export function createGoldbergMesh(frequency = DEFAULT_GOLDBERG_FREQUENCY): GoldbergMeshData {
  if (!Number.isInteger(frequency) || frequency < 1) {
    throw new Error(`Goldberg mesh frequency must be a positive integer, got ${frequency}.`);
  }

  const topology = createGoldbergTopology(frequency);
  const geometry = createGoldbergPolyhedronGeometry(topology);
  const cells = createInitialPlanetEnvironment(topology.cells, geometry);
  updateSunlight(cells, geometry.faces, 0);

  const pentagonCount = cells.filter((cell) => cell.isPentagon).length;
  const hexagonCount = cells.length - pentagonCount;
  const expectedCellCount = expectedCellCountForFrequency(frequency);

  if (cells.length !== expectedCellCount) {
    throw new Error(
      `Expected ${expectedCellCount} cells for frequency-${frequency} Goldberg mesh, got ${cells.length}.`
    );
  }

  if (pentagonCount !== 12) {
    throw new Error(`Expected 12 pentagons, got ${pentagonCount}.`);
  }

  if (!cells.every((cell) => cell.isPentagon || cell.neighborCount === 6)) {
    throw new Error("Non-pentagon cells must remain 6-neighbor cells.");
  }

  return {
    frequency,
    cells,
    geometry,
    pentagonCount,
    hexagonCount
  };
}

// 従来と同じシードの総水量を、地表・土壌・大気に再配分する。
function initialWaterBudget(cells: Cell[], seed: number) {
  return cells.reduce((total, cell) => {
    const phase = Math.sin((cell.id + 1) * 12.9898 + seed * 78.233) * 43758.5453;
    const sample = phase - Math.floor(phase);
    const moisture = cell.elevation < SEA_LEVEL ? 1 : 0.1 + sample * 0.35 + cell.geology * 0.08;
    return total + (initialWaterVolume(cell.area, cell.elevation, moisture)
      + ATMOSPHERE_DEPTH_UNIT * cell.area * (cell.cloudCover + cell.waterVapor));
  }, 0);
}

function initialVegetation(wetness: number) {
  // 0.4 で最大、乾燥側と過湿側の両方で滑らかに減らす。
  const t = wetness < 0.4 ? wetness / 0.4 : (1 - Math.min(1, wetness)) / 0.6;
  return 0.15 + 0.65 * (t * t * (3 - 2 * t));
}

export function randomizeCellState(mesh: GoldbergMeshData, seed = 0.5): Cell[] {
  const { faces } = mesh.geometry;
  const cells = mesh.cells.map(cell => ({ ...cell, surfaceOutflow: null, rainfall: 0 }));
  const sea = cells.filter(c => c.elevation < SEA_LEVEL);
  const land = cells.filter(c => c.elevation >= SEA_LEVEL).map(cell => {
    const [x, y, z] = faces[cell.id].normal;
    const broad = planetNoise.noise(2 * x + seed, 2 * y + 17, 2 * z + 13.5);
    const detail = planetNoise.noise(7 * x, 7 * y + seed, 7 * z);
    return { cell, noise: broad + 0.24 * detail };
  }).sort((a, b) => a.noise - b.noise);

  // 直前の日照による乾燥を初期水分にだけ反映し、開始時の日照は角度 0 に戻す。
  updateSunlight(cells, faces, -Math.PI / 12);
  for (const [i, { cell }] of land.entries()) {
    const rank = (i + 0.5) / land.length;
    const base = 0.1 + 0.97 * rank;
    cell.vegetation = cell.nextVegetation = limitVegetation(cell.geology, initialVegetation(base));
    cell.fertility = cell.baseFertility = soilFertility(cell.geology, cell.vegetation);
    const wetness = base * (1 - 0.5 * cell.vegetation * cell.sunlight);
    cell.moisture = cell.nextMoisture = Math.min(1, wetness);
    const depth = 0.0001 * Math.max(0, (wetness - 1) / 0.07);
    cell.waterVolume = cell.area * (SOIL_RETENTION * cell.moisture + depth);
    cell.waterVapor = cell.nextWaterVapor = 0.76 + 0.07 * rank;
    cell.cloudCover = cell.nextCloudCover = 0.09 + 0.22 * rank * rank;
  }
  updateSunlight(cells, faces, 0);
  for (const cell of sea) {
    cell.waterVapor = cell.nextWaterVapor = 0.82;
    cell.cloudCover = cell.nextCloudCover = 0.08;
  }

  // 陸と大気に配った残りを、海面の高さが揃うように配分する。
  const total = cells.reduce((sum, cell) => sum + (cell.waterVolume
    + ATMOSPHERE_DEPTH_UNIT * cell.area * (cell.cloudCover + cell.waterVapor)), 0);
  const available = initialWaterBudget(mesh.cells, seed) - total + sea.reduce((sum, c) => sum + c.waterVolume, 0);
  let low = 0, high = SEA_LEVEL;
  for (let i = 0; i < 50; i++) {
    const level = (low + high) / 2;
    const volume = sea.reduce((sum, c) => sum + c.area * (SOIL_RETENTION + Math.max(0, level - c.elevation)), 0);
    if (volume > available) high = level;
    else low = level;
  }
  for (const cell of sea) {
    cell.waterVolume = cell.area * (SOIL_RETENTION + Math.max(0, low - cell.elevation));
  }
  return cells;
}
