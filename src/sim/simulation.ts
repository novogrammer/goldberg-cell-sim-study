import { SEA_LEVEL, updateSunlight } from "./goldberg";
import { SOIL_RETENTION, SurfaceWater } from "./surfaceWater";
import type { Cell, CellFaceGeometry, SimulationRuleConfig, SimulationStepContext } from "../types";

export const DEFAULT_RULE_CONFIG: SimulationRuleConfig = {
  windSpeed: 0.008, // rad / step
  vaporSaturation: 0.8,
  altitudeSaturationDrop: 0.18,
  nightEvaporationRatio: 0.2,
  nightTranspirationRatio: 0.1,
  condensationRate: 0.25,
  cloudEvaporationRate: 0.02,
  rainThreshold: 0.025,
  rainRate: 0.12,
  moistureSpread: 0.028,
  moistureDecay: 0.1,
  moistureRetentionFromGeology: 0.12,
  vegetationMoistureConsumption: 0.12,
  vegetationGrowthFromMoisture: 0.26,
  idealMoistureForGrowth: 0.45,
  moistureGrowthTolerance: 0.32,
  fertilityThresholdRelief: 0.14,
  neighborVegetationInfluence: 0.5,
  fertilityInfluence: 0.2,
  geologyMoistureSupport: 0.16,
  soilGrowthSupport: 0.18,
  fertilityRecoveryFromVegetation: 0.009,
  fertilityErosionFromDryness: 0.008,
  fertilityLeachingFromWetness: 0.03,
  fertilityBaseRecovery: 0.0015,
  baselineVegetationDecay: 0.05,
  waterStressDecay: 0.08,
  growthCap: 0.22,
  selfLimitingFactor: 0.9
};

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

export function getNeighborMoistureAverage(cell: Cell, cells: Cell[]): number {
  if (cell.neighborCount === 0) {
    return 0;
  }

  const sum = cell.neighbors.reduce((total, neighborId) => total + cells[neighborId].moisture, 0);
  return sum / cell.neighborCount;
}

export function getAdjacentWaterInfluence(cell: Cell, cells: Cell[]): number {
  if (cell.neighborCount === 0) {
    return 0;
  }

  const waterNeighbors = cell.neighbors.reduce((total, neighborId) => (
    cells[neighborId].terrainKind === "water" ? total + 1 : total
  ), 0);

  return waterNeighbors / cell.neighborCount;
}

export function getNeighborVegetationInfluence(cell: Cell, cells: Cell[]): number {
  if (cell.neighborCount === 0) {
    return 0;
  }

  const sum = cell.neighbors.reduce((total, neighborId) => total + cells[neighborId].vegetation, 0);
  return sum / cell.neighborCount;
}

// 水蒸気量・雲量 1 に相当する水深。
const ATMOSPHERE_DEPTH_UNIT = 0.01;
const FULL_UPTAKE_MOISTURE = 0.45;

function evapotranspire(cell: Cell, water: SurfaceWater, config: SimulationRuleConfig) {
  const { id, area, waterVapor } = cell;
  const moisture = water.moisture(id);
  const retention = water.waterDepth(id) > 0
    ? 1
    : Math.max(0.12, 1 - cell.geology * config.moistureRetentionFromGeology);
  const sunlightFactor = config.nightEvaporationRatio + (1 - config.nightEvaporationRatio) * cell.sunlight;
  const evaporation = moisture * config.moistureDecay * retention * sunlightFactor * (1 - waterVapor) * (1 - cell.cloudCover);
  // 吸水量は適湿の基準で頭打ちになる。生育適性や肥沃度には連動させない。
  const availability = clamp01(moisture / FULL_UPTAKE_MOISTURE);
  const transpirationLight = config.nightTranspirationRatio + (1 - config.nightTranspirationRatio) * cell.sunlight;
  const transpiration = cell.vegetation * config.vegetationMoistureConsumption * availability * transpirationLight;
  const unit = area * ATMOSPHERE_DEPTH_UNIT;
  const volume = Math.min(water.waterVolume[id], unit * Math.min(evaporation + transpiration, 1 - waterVapor));
  water.waterVolume[id] -= volume;
  return Math.min(1, waterVapor + volume / unit);
}

export function updateVegetation(
  cell: Cell,
  nextMoistureCells: Cell[],
  context: SimulationStepContext
): number {
  const {
    vegetationGrowthFromMoisture,
    idealMoistureForGrowth,
    moistureGrowthTolerance,
    fertilityThresholdRelief,
    neighborVegetationInfluence,
    fertilityInfluence,
    geologyMoistureSupport,
    soilGrowthSupport,
    baselineVegetationDecay,
    waterStressDecay,
    growthCap,
    selfLimitingFactor
  } = context.config;
  const { nextMoisture: moisture, waterVolume } = nextMoistureCells[cell.id];
  const neighboringVegetation = getNeighborVegetationInfluence(cell, nextMoistureCells);
  const effectiveIdealMoisture = clamp01(
    idealMoistureForGrowth - cell.fertility * fertilityThresholdRelief
  );
  // 完全な乾燥・飽和では土壌の成長補助も止まる。
  const span = moisture < effectiveIdealMoisture ? effectiveIdealMoisture : 1 - effectiveIdealMoisture;
  const effectiveTolerance = Math.max(0.001, Math.min(span, moistureGrowthTolerance));
  const normalizedDistance = (moisture - effectiveIdealMoisture) / effectiveTolerance;
  const moistureSuitability = clamp01(1 - normalizedDistance * normalizedDistance);
  const soilMoistureAccess = clamp01(moisture + cell.geology * 0.2);
  const soilSupport =
    (cell.fertility * fertilityInfluence + cell.geology * geologyMoistureSupport) *
    soilGrowthSupport *
    soilMoistureAccess;
  const moistureDrivenGrowth =
    moistureSuitability *
    (vegetationGrowthFromMoisture + neighboringVegetation * neighborVegetationInfluence);
  const growthPotential = clamp01(
    moistureDrivenGrowth +
    moistureSuitability * soilSupport
  );
  const selfLimiting = Math.max(0, 1 - cell.vegetation * selfLimitingFactor);
  const growthDelta = growthPotential * growthCap * selfLimiting;
  const drought = clamp01(1 - moisture / Math.max(0.001, effectiveIdealMoisture));
  // 水深 / (水深 + 保水容量の深さ) は、全水量に占める地表水の割合に等しい。
  const capacity = cell.area * SOIL_RETENTION;
  const submergence = waterVolume > capacity ? 1 - capacity / waterVolume : 0;
  const decayDelta =
    baselineVegetationDecay *
    (1 - moistureSuitability) *
    (1 - cell.fertility * 0.4) *
    (1 - neighboringVegetation * 0.35) *
    cell.vegetation;
  const activated =
    cell.vegetation +
    growthDelta -
    decayDelta -
    (drought + submergence) * waterStressDecay * cell.vegetation;

  return clamp01(activated);
}

export function updateFertility(
  cell: Cell,
  nextCells: Cell[],
  context: SimulationStepContext
): number {
  const {
    fertilityRecoveryFromVegetation,
    fertilityErosionFromDryness,
    fertilityLeachingFromWetness,
    fertilityBaseRecovery
  } = context.config;
  const moisture = nextCells[cell.id].nextMoisture;
  const vegetation = nextCells[cell.id].nextVegetation;
  const recovery = vegetation * (1 - cell.fertility) * fertilityRecoveryFromVegetation;
  const erosion = (1 - vegetation) * (1 - moisture) * fertilityErosionFromDryness;
  const leaching = Math.max(0, moisture - 0.8) * fertilityLeachingFromWetness;
  const baseRecovery = (cell.baseFertility - cell.fertility) * fertilityBaseRecovery;

  return clamp01(cell.fertility + recovery - erosion - leaching + baseRecovery);
}

function advect(cells: Cell[], field: Float64Array, windSpeed: number) {
  if (windSpeed <= 0) return;
  // 勾配補正で境界濃度が最大 2 倍になるため、通過面積をセルの半分以下にする。
  let steps = 1;
  for (const cell of cells) {
    const flux = cell.windInflows.reduce((sum, edge) => sum + edge.flux, 0);
    steps = Math.max(steps, Math.ceil(2 * windSpeed * flux / cell.area));
  }
  const angle = windSpeed / steps;
  const change = new Float64Array(cells.length);
  for (let i = 0; i < steps; i++) {
    change.fill(0);
    for (const { id, windInflows } of cells) {
      for (const { from, upstream, flux } of windInflows) {
        // 単調に変化する区間だけ風上側の勾配で境界濃度を補正し、数値拡散を抑える。
        const source = field[from];
        const back = source - field[upstream];
        const forward = field[id] - source;
        const slope = back * forward > 0
          ? Math.sign(forward) * Math.min(2 * Math.abs(back), Math.abs(forward), source, 1 - source)
          : 0;
        const amount = (source + slope) * flux * angle;
        change[from] -= amount;
        change[id] += amount;
      }
    }
    for (const { id, area } of cells) field[id] = clamp01(field[id] + change[id] / area);
  }
}

export function stepSimulation(
  cells: Cell[],
  config: SimulationRuleConfig = DEFAULT_RULE_CONFIG,
  rotation?: { faces: readonly CellFaceGeometry[]; rotationAngle: number }
): Cell[] {
  const context: SimulationStepContext = { config };

  const next = cells.map(cell => ({ ...cell }));
  if (rotation) updateSunlight(next, rotation.faces, rotation.rotationAngle);

  const water = new SurfaceWater(cells);
  const vapor = Float64Array.from(next, cell => evapotranspire(cell, water, config));
  water.diffuse(config.moistureSpread);
  const clouds = Float64Array.from(cells, c => c.cloudCover);
  advect(cells, vapor, config.windSpeed);
  advect(cells, clouds, config.windSpeed);

  for (const cell of next) {
    const { id } = cell;
    const altitude = clamp01((cell.elevation - SEA_LEVEL) / (1 - SEA_LEVEL));
    const saturation = clamp01(config.vaporSaturation - config.altitudeSaturationDrop * altitude);
    // 正なら凝結、負なら雲の再蒸発。移動先の空き容量を超えない。
    const excess = vapor[id] - saturation;
    const condensed = excess > 0
      ? Math.min(excess * config.condensationRate, 1 - clouds[id])
      : -Math.min(-excess * config.cloudEvaporationRate, clouds[id]);
    const cloud = clouds[id] + condensed;
    const rain = Math.max(0, cloud - config.rainThreshold) * config.rainRate;
    water.waterVolume[id] += rain * cell.area * ATMOSPHERE_DEPTH_UNIT;
    cell.nextWaterVapor = vapor[id] - condensed;
    cell.nextCloudCover = cloud - rain;
    cell.rainfall = rain;
  }

  water.routeSurfaceWater();
  for (const cell of next) {
    cell.waterVolume = water.waterVolume[cell.id];
    cell.nextMoisture = water.moisture(cell.id);
  }
  for (const cell of next) cell.nextVegetation = updateVegetation(cell, next, context);
  for (const cell of next) {
    cell.fertility = updateFertility(cell, next, context);
    cell.waterVapor = cell.nextWaterVapor;
    cell.cloudCover = cell.nextCloudCover;
    cell.moisture = cell.nextMoisture;
    cell.vegetation = cell.nextVegetation;
  }
  return next;
}
