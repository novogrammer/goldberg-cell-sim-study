// 単位面積あたりの総栄養量は geology。植生が保持していない分が土壌に残る。
const NUTRIENTS_PER_VEGETATION = 0.5;

export function limitVegetation(geology: number, vegetation: number): number {
  return Math.min(vegetation, geology / NUTRIENTS_PER_VEGETATION);
}

export function soilFertility(geology: number, vegetation: number): number {
  return geology - NUTRIENTS_PER_VEGETATION * vegetation;
}
