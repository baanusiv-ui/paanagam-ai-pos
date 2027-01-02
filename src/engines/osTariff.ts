export interface TariffSlab {
  upToKwh: number; // Infinity for final slab
  ratePaisePerKwh: number;
}

export const DEFAULT_TNEB_COMMERCIAL_SLABS: TariffSlab[] = [
  { upToKwh: 100, ratePaisePerKwh: 650 },
  { upToKwh: 500, ratePaisePerKwh: 850 },
  { upToKwh: Infinity, ratePaisePerKwh: 975 },
];

export function calculateElectricityBillPaise(
  totalKwh: number,
  slabs: TariffSlab[] = DEFAULT_TNEB_COMMERCIAL_SLABS
): number {
  let remaining = Math.max(0, totalKwh);
  let prevLimit = 0;
  let totalPaise = 0;
  for (const slab of slabs) {
    if (remaining <= 0) break;
    const span = slab.upToKwh === Infinity ? remaining : Math.max(0, slab.upToKwh - prevLimit);
    const unitsInSlab = Math.min(remaining, span);
    totalPaise += Math.round(unitsInSlab * slab.ratePaisePerKwh);
    remaining -= unitsInSlab;
    prevLimit = slab.upToKwh;
  }
  return totalPaise;
}
