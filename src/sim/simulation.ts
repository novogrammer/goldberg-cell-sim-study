import { SEA_LEVEL } from "./goldberg";
import type { Cell, SimulationRuleConfig, SimulationStepContext } from "../types";

export const DEFAULT_RULE_CONFIG: SimulationRuleConfig = {
  windSpeed: 0.008, // rad / step
  vaporSaturation: 0.8,
  altitudeSaturationDrop: 0.18,
  nightEvaporationRatio: 0.2,
  condensationRate: 0.25,
  cloudEvaporationRate: 0.02,
  rainThreshold: 0.025,
  rainRate: 0.12,
  waterSourceStrength: 0.85,
  moistureSpread: 0.28,
  moistureDecay: 0.1,
  moistureRetentionFromGeology: 0.12,
  vegetationMoistureConsumption: 0.09,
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
  fertilityWaterloggingFromAdjacency: 0.012,
  fertilityBaseRecovery: 0.0015,
  baselineVegetationDecay: 0.05,
  dryVegetationDecay: 0.08,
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

function evaporate(cell: Cell, config: SimulationRuleConfig) {
  const retention = cell.terrainKind === "water"
    ? 1
    : Math.max(0.12, 1 - cell.geology * config.moistureRetentionFromGeology);
  const available = cell.moisture * config.moistureDecay * retention;
  const sunlightFactor = config.nightEvaporationRatio + (1 - config.nightEvaporationRatio) * cell.sunlight;
  return available * sunlightFactor * (1 - cell.waterVapor) * (1 - cell.cloudCover);
}

export function updateMoisture(
  cell: Cell,
  cells: Cell[],
  context: SimulationStepContext,
  evaporation = evaporate(cell, context.config)
): number {
  if (cell.terrainKind === "water") return 1;
  const { waterSourceStrength, moistureSpread, vegetationMoistureConsumption } = context.config;
  const sourceGain = getAdjacentWaterInfluence(cell, cells) * waterSourceStrength * (1 - cell.moisture);
  // 両側で同じ面積を使い、五角形と六角形の間でも水の移動量を一致させる。
  let diffusion = 0;
  for (const id of cell.neighbors) {
    const other = cells[id];
    const area = Math.min(cell.area / cell.neighborCount, other.area / other.neighborCount);
    diffusion += (other.moisture - cell.moisture) * area / cell.area;
  }
  const consumption = cell.vegetation * vegetationMoistureConsumption * cell.moisture;
  return clamp01(cell.moisture + sourceGain + diffusion * moistureSpread - evaporation - consumption);
}

export function updateVegetation(
  cell: Cell,
  nextMoistureCells: Cell[],
  context: SimulationStepContext
): number {
  if (cell.terrainKind === "water") {
    return 0;
  }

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
    dryVegetationDecay,
    growthCap,
    selfLimitingFactor
  } = context.config;
  const moisture = nextMoistureCells[cell.id].nextMoisture;
  const neighboringVegetation = getNeighborVegetationInfluence(cell, nextMoistureCells);
  const effectiveIdealMoisture = clamp01(
    idealMoistureForGrowth - cell.fertility * fertilityThresholdRelief
  );
  const effectiveTolerance = Math.max(0.001, moistureGrowthTolerance);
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
    soilSupport
  );
  const selfLimiting = Math.max(0, 1 - cell.vegetation * selfLimitingFactor);
  const growthDelta = growthPotential * growthCap * selfLimiting;
  const dryness = 1 - moisture;
  const decayDelta =
    baselineVegetationDecay *
    dryness *
    (1 - cell.fertility * 0.4) *
    (1 - neighboringVegetation * 0.35) *
    cell.vegetation;
  const activated =
    cell.vegetation +
    growthDelta -
    decayDelta -
    dryness * dryVegetationDecay * cell.vegetation;

  return clamp01(activated);
}

export function updateFertility(
  cell: Cell,
  nextCells: Cell[],
  context: SimulationStepContext
): number {
  if (cell.terrainKind === "water") {
    return cell.fertility;
  }

  const {
    fertilityRecoveryFromVegetation,
    fertilityErosionFromDryness,
    fertilityLeachingFromWetness,
    fertilityWaterloggingFromAdjacency,
    fertilityBaseRecovery
  } = context.config;
  const moisture = nextCells[cell.id].nextMoisture;
  const vegetation = nextCells[cell.id].nextVegetation;
  const adjacentWaterInfluence = getAdjacentWaterInfluence(cell, nextCells);
  const recovery = vegetation * (1 - cell.fertility) * fertilityRecoveryFromVegetation;
  const erosion = (1 - vegetation) * (1 - moisture) * fertilityErosionFromDryness;
  const leaching = Math.max(0, moisture - 0.8) * fertilityLeachingFromWetness;
  const waterlogging = adjacentWaterInfluence * moisture * fertilityWaterloggingFromAdjacency;
  const baseRecovery = (cell.baseFertility - cell.fertility) * fertilityBaseRecovery;

  return clamp01(cell.fertility + recovery - erosion - leaching - waterlogging + baseRecovery);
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
  config: SimulationRuleConfig = DEFAULT_RULE_CONFIG
): Cell[] {
  const context: SimulationStepContext = { config };

  const evaporation = Float64Array.from(cells, c => evaporate(c, config));
  const vapor = Float64Array.from(cells, c => c.waterVapor + evaporation[c.id]);
  const clouds = Float64Array.from(cells, c => c.cloudCover);
  advect(cells, vapor, config.windSpeed);
  advect(cells, clouds, config.windSpeed);

  const moistureStaged = cells.map(cell => {
    const { id } = cell;
    const ground = updateMoisture(cell, cells, context, evaporation[id]);
    // 水場は水面を基準にし、陸では標高が高いほど飽和水蒸気量を下げる。
    const altitude = cell.terrainKind === "water" ? 0 : clamp01((cell.elevation - SEA_LEVEL) / (1 - SEA_LEVEL));
    const saturation = clamp01(config.vaporSaturation - config.altitudeSaturationDrop * altitude);
    // 正なら凝結、負なら雲の再蒸発。移動先の空き容量を超えない。
    const excess = vapor[id] - saturation;
    const condensed = excess > 0
      ? Math.min(excess * config.condensationRate, 1 - clouds[id])
      : -Math.min(-excess * config.cloudEvaporationRate, clouds[id]);
    const cloud = clouds[id] + condensed;
    const rain = Math.min(
      Math.max(0, cloud - config.rainThreshold) * config.rainRate,
      cell.terrainKind === "water" ? 1 : 1 - ground
    );
    return {
      ...cell,
      nextWaterVapor: vapor[id] - condensed,
      nextCloudCover: cloud - rain,
      rainfall: rain,
      nextMoisture: cell.terrainKind === "water" ? 1 : ground + rain
    };
  });

  const vegetationStaged = moistureStaged.map((cell) => {
    const nextVegetation = updateVegetation(cell, moistureStaged, context);
    return {
      ...cell,
      nextVegetation
    };
  });

  return vegetationStaged.map((cell) => ({
    ...cell,
    fertility: updateFertility(cell, vegetationStaged, context),
    waterVapor: cell.nextWaterVapor,
    cloudCover: cell.nextCloudCover,
    moisture: cell.nextMoisture,
    vegetation: cell.nextVegetation
  }));
}
