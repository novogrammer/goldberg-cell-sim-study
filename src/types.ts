export interface Cell {
  id: number;
  neighbors: number[];
  neighborCount: number;
  isPentagon: boolean;
  terrainKind: "water" | "land";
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
  condensationRate: number;
  cloudEvaporationRate: number;
  rainThreshold: number;
  rainRate: number;
  waterSourceStrength: number;
  moistureSpread: number;
  moistureDecay: number;
  moistureRetentionFromGeology: number;
  vegetationMoistureConsumption: number;
  vegetationGrowthFromMoisture: number;
  idealMoistureForGrowth: number;
  moistureGrowthTolerance: number;
  fertilityThresholdRelief: number;
  neighborVegetationInfluence: number;
  fertilityInfluence: number;
  geologyMoistureSupport: number;
  soilGrowthSupport: number;
  fertilityRecoveryFromVegetation: number;
  fertilityErosionFromDryness: number;
  fertilityLeachingFromWetness: number;
  fertilityWaterloggingFromAdjacency: number;
  fertilityBaseRecovery: number;
  baselineVegetationDecay: number;
  dryVegetationDecay: number;
  growthCap: number;
  selfLimitingFactor: number;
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
