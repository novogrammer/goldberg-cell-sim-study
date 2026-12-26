export type CameraFrame = "planet" | "space";
export type ElevationBrush = "raise" | "lower";

export interface Cell {
  id: number;
  neighbors: number[];
  neighborCount: number;
  isPentagon: boolean;
  elevation: number;
  sunlight: number;
  baseFertility: number;
  fertility: number;
  geology: number;
  area: number;
  windInflows: { from: number; upstream: number; flux: number }[];
  waterVapor: number;
  nextWaterVapor: number;
  cloudCover: number;
  nextCloudCover: number;
  rainfall: number;
  // 直近の1ステップで隣接セルへ移動した地表水の体積。土壌内の拡散は含まない。
  surfaceOutflow: { targetId: number; volume: number } | null;
  waterVolume: number;
  moisture: number;
  nextMoisture: number;
  vegetation: number;
  nextVegetation: number;
}

export interface SimulationRuleConfig {
  windSpeed: number;
  vaporSaturation: number;
  altitudeSaturationDrop: number;
  nightEvaporationRatio: number;
  nightTranspirationRatio: number;
  condensationRate: number;
  cloudEvaporationRate: number;
  rainThreshold: number;
  rainRate: number;
  moistureSpread: number;
  moistureDecay: number;
  moistureRetentionFromGeology: number;
  vegetationMoistureConsumption: number;
  dailyVegetationGrowth: number;
  idealMoistureForGrowth: number;
  moistureGrowthTolerance: number;
  fertilityThresholdRelief: number;
  neighborSeedSupply: number;
  fertilityInfluence: number;
  geologyMoistureSupport: number;
  soilGrowthSupport: number;
  dailyBaselineMortality: number;
  dailyWaterStressMortality: number;
}

export interface SimulationStepContext {
  config: SimulationRuleConfig;
}

type Vec3 = [number, number, number];

export interface CellFaceGeometry {
  cellId: number;
  vertexIndices: number[];
  center: Vec3;
  normal: Vec3;
  tangent: Vec3;
  bitangent: Vec3;
  inradius: number;
  circumradius: number;
}

export interface GoldbergPolyhedronGeometry {
  vertices: Vec3[];
  faces: CellFaceGeometry[];
}

export interface GoldbergMeshData {
  frequency: number;
  cells: Cell[];
  geometry: GoldbergPolyhedronGeometry;
  pentagonCount: number;
  hexagonCount: number;
}
