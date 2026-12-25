import { calculateMultiLevelRecipeCosting } from '../src/engines/bomEngine.ts';
import { openingProducts, outletPrices } from '../src/services/openingBook.ts';
import { googleDashboardStore } from '../src/services/posSqlCheckoutStore.ts';

const id = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);

export function validRecipeCostingRequest(input) {
  if (input == null) return true;
  if (typeof input !== 'object' || Array.isArray(input)) return false;
  const keys = Object.keys(input);
  if (keys.some((k) => k !== 'productId' && k !== 'recipeId')) return false;
  if (input.productId !== undefined && !id(input.productId)) return false;
  if (input.recipeId !== undefined && !id(input.recipeId)) return false;
  return true;
}

/**
 * Pure helper to join approved recipes with the authoritative opening catalogue
 * (preserving Ginger Tea ₹17 / Filter Coffee ₹20) and live FIFO lots.
 * Catalogue products without an approved BOM are returned explicitly as
 * unlinked and incomplete with null suggestedSellingPricePaise.
 */
export function buildRecipeCostingSnapshot({
  outletId,
  book,
  rawProducts,
  recipes,
  ingredients,
  batches,
  filterProductId,
  filterRecipeId,
  asOfDate,
}) {
  const pricedBook = outletPrices(book);
  const catalogueProducts = openingProducts(rawProducts, book, recipes);
  const productById = new Map(catalogueProducts.map((p) => [p.id, p]));
  const bookRowById = new Map((pricedBook?.recipes ?? []).map((r) => [r.id, r]));

  const approvedRecipes = recipes.filter((r) => r.approved === true);
  const selectedRecipes = approvedRecipes.filter((r) => {
    if (filterRecipeId && r.id !== filterRecipeId) return false;
    if (filterProductId && r.productId !== filterProductId) return false;
    return true;
  });

  const coveredProductIds = new Set();
  const items = selectedRecipes.map((recipe) => {
    const product = productById.get(recipe.productId);
    const bookRow = bookRowById.get(recipe.productId);
    if (product) coveredProductIds.add(product.id);
    const currentSellingPricePaise =
      product && Number.isSafeInteger(product.pricePaise) && product.pricePaise > 0
        ? product.pricePaise
        : 0;
    const cost = calculateMultiLevelRecipeCosting({
      recipe,
      recipes,
      ingredients,
      batches,
      branchId: outletId,
      netSellingPricePaise: currentSellingPricePaise,
      referenceDateIso: asOfDate,
    });
    const bomLinked = Boolean(
      product &&
      recipe.productId === product.id &&
      (bookRow
        ? bookRow.bom?.id === recipe.id && bookRow.bom?.version === recipe.version
        : product.recipeId === recipe.id),
    );
    const isFullyCosted = bomLinked && cost.isFullyCosted;
    const suggestedSellingPricePaise = isFullyCosted ? cost.suggestedSellingPricePaise : null;
    return {
      recipeId: recipe.id,
      productId: recipe.productId,
      name: recipe.name || product?.name || recipe.id,
      targetType: cost.targetType,
      inventoryTracking: product?.inventoryTracking ?? null,
      bomLinked,
      currentSellingPricePaise,
      ingredientCostPerServingPaise: cost.ingredientCostPerServingPaise,
      totalProductionCostPerServingPaise: cost.totalProductionCostPerServingPaise,
      foodCostPercent: cost.foodCostPercent,
      isFullyCosted,
      uncostedIngredientIds: cost.uncostedIngredientIds,
      validationIssues: bomLinked ? cost.validationIssues : [...cost.validationIssues, 'BOM_NOT_LINKED_TO_CATALOGUE'],
      suggestedSellingPricePaise,
      suggestedSellingPriceMultiplier: cost.suggestedSellingPriceMultiplier,
      suggestedSellingPriceRequiresOwnerApproval: cost.suggestedSellingPriceRequiresOwnerApproval,
    };
  });

  // Include catalogue products without an approved BOM as explicitly unlinked and incomplete.
  // Never invent recipes, ingredient costs, or suggested selling prices.
  if (!filterRecipeId) {
    for (const product of catalogueProducts) {
      if (coveredProductIds.has(product.id)) continue;
      if (filterProductId && product.id !== filterProductId) continue;
      const currentSellingPricePaise =
        Number.isSafeInteger(product.pricePaise) && product.pricePaise > 0
          ? product.pricePaise
          : 0;
      items.push({
        recipeId: null,
        productId: product.id,
        name: product.name,
        targetType: 'FINISHED_PRODUCT',
        inventoryTracking: product.inventoryTracking ?? null,
        bomLinked: false,
        currentSellingPricePaise,
        ingredientCostPerServingPaise: null,
        totalProductionCostPerServingPaise: null,
        foodCostPercent: null,
        isFullyCosted: false,
        uncostedIngredientIds: [],
        validationIssues: [
          product.inventoryTracking === 'BILLING_ONLY' ? 'BILLING_ONLY_NO_BOM' : 'APPROVED_BOM_MISSING',
        ],
        suggestedSellingPricePaise: null,
        suggestedSellingPriceMultiplier: 3,
        suggestedSellingPriceRequiresOwnerApproval: true,
      });
    }
  }

  return {
    status: 'review_only',
    outletId,
    openingCatalogueVersion: pricedBook?.version ?? null,
    pricingRule: 'INGREDIENT_COST_X3_OWNER_APPROVAL_REQUIRED',
    asOfDate,
    items,
  };
}

/**
 * Read-only authoritative recipe costing endpoint.
 * Computes suggestedSellingPricePaise = actual per-serving ingredient cost × 3
 * using live FIFO lots and opening catalogue selling prices. Never mutates prices.
 */
export async function recipeCostingReview(runtime, owner, input) {
  if (
    !owner ||
    owner.role !== 'OWNER' ||
    owner.organizationId !== 'paanagam' ||
    owner.outletId !== 'branch_valayapatty' ||
    !validRecipeCostingRequest(input)
  ) {
    throw Error('Authorized owner and valid recipe costing filter required');
  }
  const db = googleDashboardStore(runtime.pool, owner); // strictly read-only
  const filterProductId = input?.productId;
  const filterRecipeId = input?.recipeId;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

  return db.runTransaction(async (tx) => {
    const branch = (await tx.get(db.collection('branches').doc(owner.outletId))).data();
    if (branch?.active !== true) throw Error('Inactive outlet');

    const read = async (ref, limit) => {
      const snap = await tx.get(ref.limit(limit + 1));
      if (snap.size > limit) throw Error('Recipe costing capacity exceeded');
      return snap.docs.map((d) => ({ ...d.data(), id: d.id }));
    };

    const root = db.collection('posInventory').doc(owner.outletId);
    const [ingredients, rawProducts, recipes, batches, bookSnap] = await Promise.all([
      read(db.collection('ingredients'), 500),
      read(db.collection('products'), 500),
      read(db.collection('bomRecipes'), 500),
      read(root.collection('lots'), 1000),
      tx.get(root.collection('settings').doc('opening_catalog')),
    ]);

    return buildRecipeCostingSnapshot({
      outletId: owner.outletId,
      book: bookSnap.data(),
      rawProducts,
      recipes,
      ingredients,
      batches,
      filterProductId,
      filterRecipeId,
      asOfDate: today,
    });
  });
}
