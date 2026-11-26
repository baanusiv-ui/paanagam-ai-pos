import { Ingredient, Product, PurchaseBatch, Recipe, Sale } from '../types/domain';
import { calculateRecipeCostBreakdown } from './fifoEngine';
import { calculateMultiLevelRecipeCosting } from './bomEngine';

export type MenuQuadrant = 'STAR' | 'PLOUGH_HORSE' | 'PUZZLE' | 'DOG';

export interface MenuEngineeringItem {
  productId: string;
  name: string;
  tamilName: string;
  category: string;
  qtySold: number;
  popularityPercent: number;
  netPricePaise: number;
  unitCostPaise: number;
  contributionMarginPaise: number;
  totalContributionPaise: number;
  quadrant: MenuQuadrant;
  recommendation: string;
}

const QUADRANT_ADVICE: Record<MenuQuadrant, string> = {
  STAR: 'Maintain recipe standards, feature prominently on QR & storefront menus, protect key ingredient stock.',
  PLOUGH_HORSE:
    'High volume, thinner margin: negotiate supplier rates, trim packaging waste, or pair with high-margin add-ons.',
  PUZZLE:
    'High margin, lower volume: improve menu placement, add staff upsell prompts, and run targeted offers.',
  DOG: 'Low volume & low margin: review recipe cost, bundle as a combo, or evaluate menu replacement.',
};

export function computeMenuEngineeringMatrix(params: {
  products: Product[];
  recipes: Recipe[];
  batches: PurchaseBatch[];
  sales: Sale[];
  branchId: string;
  ingredients?: Ingredient[];
  popularityThresholdRatio?: number;
}): {
  items: MenuEngineeringItem[];
  avgContributionMarginPaise: number;
  popularityBenchmarkPercent: number;
} {
  const {
    products,
    recipes,
    batches,
    sales,
    branchId,
    ingredients = [],
    popularityThresholdRatio = 0.7,
  } = params;

  const qtyMap = new Map<string, number>();
  for (const s of sales) {
    if ((branchId === 'ALL' || s.branchId === branchId) && s.paymentStatus !== 'REFUNDED') {
      for (const item of s.items) {
        qtyMap.set(item.productId, (qtyMap.get(item.productId) ?? 0) + item.qty);
      }
    }
  }

  const totalUnitsSold = Array.from(qtyMap.values()).reduce((a, b) => a + b, 0);
  const itemCount = Math.max(1, products.length);
  const popularityBenchmarkPercent = Number(
    ((100 / itemCount) * popularityThresholdRatio).toFixed(2)
  );

  const prelim = products.map((product) => {
    const qtySold = qtyMap.get(product.id) ?? 0;
    const netPricePaise = product.taxInclusive
      ? Math.round((product.pricePaise * 100) / (100 + product.taxRatePercent))
      : product.pricePaise;

    const recipe = recipes.find((r) => r.productId === product.id);
    let unitCostPaise = product.packagingCostPaise;
    if (recipe) {
      if (ingredients.length > 0) {
        const ml = calculateMultiLevelRecipeCosting({
          recipe,
          recipes,
          ingredients,
          batches,
          branchId: branchId === 'ALL' ? 'branch_valayapatty' : branchId,
          netSellingPricePaise: netPricePaise,
        });
        unitCostPaise = ml.ingredientCostPerServingPaise + ml.packagingCostPerServingPaise;
      } else {
        const breakdown = calculateRecipeCostBreakdown(
          recipe,
          batches,
          branchId === 'ALL' ? 'branch_valayapatty' : branchId,
          netPricePaise
        );
        unitCostPaise = breakdown.directCostPerPortionPaise;
      }
    } else {
      unitCostPaise = Math.round(netPricePaise * 0.34);
    }

    const contributionMarginPaise = netPricePaise - unitCostPaise;
    const totalContributionPaise = contributionMarginPaise * qtySold;
    const popularityPercent =
      totalUnitsSold > 0
        ? Number(((qtySold / totalUnitsSold) * 100).toFixed(2))
        : 0;

    return {
      productId: product.id,
      name: product.name,
      tamilName: product.tamilName,
      category: product.category,
      qtySold,
      popularityPercent,
      netPricePaise,
      unitCostPaise,
      contributionMarginPaise,
      totalContributionPaise,
    };
  });

  const sumTotalContribution = prelim.reduce(
    (s, x) => s + x.totalContributionPaise,
    0
  );
  const avgContributionMarginPaise =
    totalUnitsSold > 0
      ? Math.round(sumTotalContribution / totalUnitsSold)
      : Math.round(
          prelim.reduce((s, x) => s + x.contributionMarginPaise, 0) / itemCount
        );

  const items: MenuEngineeringItem[] = prelim.map((p) => {
    const highPopularity = p.popularityPercent >= popularityBenchmarkPercent;
    const highMargin = p.contributionMarginPaise >= avgContributionMarginPaise;

    const quadrant: MenuQuadrant =
      highPopularity && highMargin
        ? 'STAR'
        : highPopularity && !highMargin
        ? 'PLOUGH_HORSE'
        : !highPopularity && highMargin
        ? 'PUZZLE'
        : 'DOG';

    return {
      ...p,
      quadrant,
      recommendation: QUADRANT_ADVICE[quadrant],
    };
  });

  return {
    items,
    avgContributionMarginPaise,
    popularityBenchmarkPercent,
  };
}
