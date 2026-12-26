import {validateFilterCoffee} from './bom-draft-save.mjs';
import {getReferenceDateDay} from '../src/engines/fifoEngine.ts';
import {verifySemiFinishedStock,validateStockedRecipeLine} from '../src/engines/sharedSemiFinishedStock.ts';
import {explodeAndConsumeBomForOrder} from '../src/engines/bomEngine.ts';

// Use the checkout allocation path on an in-memory copy. No recursive production
// or purchase-price fallback when a stocked intermediate is missing.
export function fifoServingCost({recipe,recipes,ingredients,batches,production,journals,outletId,asOfDate}){
 if(recipe.targetType==='SEMI_FINISHED'||!recipe.ingredients.length||!Number.isSafeInteger(recipe.yieldPortions)||recipe.yieldPortions<1)return null;
 validateFilterCoffee(recipe,ingredients);
 const seen=new Set();
 for(const line of recipe.ingredients){
  validateStockedRecipeLine(line,ingredients,recipes);
  if(seen.has(line.ingredientId)||line.isOptional||line.sizeVariant||line.orderTypes?.length||ingredients.find(m=>m.id===line.ingredientId)?.active!==true)return null;
  seen.add(line.ingredientId);
 }
 const eligible=batches.filter(l=>seen.has(l.ingredientId)&&l.receivedAt&&(!ingredients.find(m=>m.id===l.ingredientId)?.perishable||l.expiryDate)&&(l.sourceType==='PURCHASE'||l.sourceType==='PRODUCTION'));
 verifySemiFinishedStock(eligible,ingredients,recipes,production,journals,outletId);
 const allocation=explodeAndConsumeBomForOrder({recipe,recipes,ingredients,batches:eligible,branchId:outletId,portionCount:1,stockedSemiFinishedOnly:true,
  referenceDateIso:asOfDate,referenceId:'costing',idempotencyPrefix:'costing',actorUid:'costing',sizeVariant:'REGULAR',orderType:'DINE_IN'});
 if(allocation.shortfalls.length||!allocation.allocations.length||new Set(allocation.allocations.map(a=>a.ingredientId)).size!==seen.size)return null;
 let total=allocation.ingredientCostPaise;
 for(const a of allocation.allocations){
  const lot=eligible.find(l=>l.id===a.batchId);
  if(!lot||!Number.isSafeInteger(lot.originalInvoiceTotalPaise)||lot.originalInvoiceTotalPaise<=0||!Number.isSafeInteger(lot.remainingInvoiceValuePaise)||lot.remainingInvoiceValuePaise<=0||a.totalCostPaise<=0)return null;
  if(lot.sourceType==='PRODUCTION'){
   const record=production.find(r=>r.id===lot.productionBatchId);
   if(!record||!Number.isSafeInteger(record.actualTotalCostPaise)||record.actualTotalCostPaise<=0)return null;
   total+=a.qtyUsed*record.actualTotalCostPaise/record.actualYieldQtyBase-a.totalCostPaise;
  }
 }
 const result=Math.round(total);
 return result>0&&Number.isSafeInteger(result*3)?result:null;
}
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
  production=/** @type {import('../src/types/domain').ProductionBatch[] | undefined} */ (undefined),
  journals=/** @type {import('../src/types/domain').JournalEntry[] | undefined} */ (undefined),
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
    let serving=cost.ingredientCostPerServingPaise;
    if(recipe.productId==='prod_filter_kaapi'&&production===undefined)serving=null;
    if(production!==undefined){
      try{serving=fifoServingCost({recipe,recipes,ingredients,batches,production,journals,outletId,asOfDate});}
      catch{serving=null;}
    }
    const isFullyCosted = bomLinked && recipe.targetType!=='SEMI_FINISHED' && cost.isFullyCosted && Number.isSafeInteger(serving*3) && serving>0;
    const suggestedSellingPricePaise = isFullyCosted ? serving*3 : null;
    return {
      recipeId: recipe.id,
      productId: recipe.productId,
      name: recipe.name || product?.name || recipe.id,
      targetType: cost.targetType,
      inventoryTracking: product?.inventoryTracking ?? null,
      bomLinked,
      currentSellingPricePaise,
      ingredientCostPerServingPaise: production===undefined?serving:isFullyCosted?serving:null,
      totalProductionCostPerServingPaise: production===undefined?cost.totalProductionCostPerServingPaise:isFullyCosted?cost.totalProductionCostPerServingPaise-cost.ingredientCostPerServingPaise+serving:null,
      foodCostPercent: production===undefined?cost.foodCostPercent:isFullyCosted&&currentSellingPricePaise>0?Number((100*serving/currentSellingPricePaise).toFixed(1)):null,
      isFullyCosted,
      uncostedIngredientIds: cost.uncostedIngredientIds,
      validationIssues: production!==undefined&&serving===null?[...cost.validationIssues,'FIFO_RECONCILIATION_REQUIRED']:bomLinked ? cost.validationIssues : [...cost.validationIssues, 'BOM_NOT_LINKED_TO_CATALOGUE'],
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
    asOfDate:getReferenceDateDay(asOfDate),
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
  const today = new Date().toISOString();

  return db.runTransaction(async (tx) => {
    const branch = (await tx.get(db.collection('branches').doc(owner.outletId))).data();
    if (branch?.active !== true) throw Error('Inactive outlet');

    const read = async (ref, limit) => {
      const snap = await tx.get(ref.limit(limit + 1));
      if (snap.size > limit) throw Error('Recipe costing capacity exceeded');
      return snap.docs.map((d) => ({ ...d.data(), id: d.id }));
    };

    const root = db.collection('posInventory').doc(owner.outletId);
    const [ingredients, rawProducts, recipes, batches, bookSnap, production, journals] = await Promise.all([
      read(db.collection('ingredients'), 500),
      read(db.collection('products'), 500),
      read(db.collection('bomRecipes'), 500),
      read(root.collection('lots'), 1000),
      tx.get(root.collection('settings').doc('opening_catalog')),
      read(db.collection('productionBatches'),1000),
      read(root.collection('journals'),1000),
    ]);

    return buildRecipeCostingSnapshot({
      outletId: owner.outletId,
      book: bookSnap.data(),
      rawProducts,
      production,journals,
      recipes,
      ingredients,
      batches,
      filterProductId,
      filterRecipeId,
      asOfDate: today,
    });
  });
}
