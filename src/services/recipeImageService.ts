import {
  Product,
  Recipe,
  RecipeImageAsset,
  RecipeImageProposal,
  RecipeImageTier,
  RemoteSopRecipe,
} from '../types/domain';

const CATEGORY_FALLBACK_ASSETS: Record<string, string> = {
  'Heritage Beverages': '/src/assets/images/drink_signature_paanagam_1795600410136.jpg',
  'Filter Coffee': '/src/assets/images/drink_filter_kaapi_1795600410759.jpg',
  'Tea/Beverages': '/src/assets/images/drink_filter_kaapi_1795600410759.jpg',
  Beverages: '/src/assets/images/drink_signature_paanagam_1795600410136.jpg',
};

const BRAND_DEFAULT_THUMBNAIL = '/src/assets/images/hero_paanagam_cafe_1795600410583.jpg';

export function computeImageHashKey(input: string): string {
  const norm = (input || '').trim().toLowerCase();
  let hash = 5381;
  for (let i = 0; i < norm.length; i++) {
    hash = (hash * 33) ^ norm.charCodeAt(i);
  }
  return `img_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export interface ResolvedRecipeImage {
  url: string;
  tier: RecipeImageTier;
  tierLabel: string;
  isPlaceholder: boolean;
}

/**
 * 5-Tier Recipe Image Priority Chain:
 * 1. Approved POS recipe image (or approved asset in image manager)
 * 2. Approved SOP project imageUrl
 * 3. Valid cached / generated WebP app asset
 * 4. Category fallback visual
 * 5. Clean neutral placeholder (brand SVG / empty reference)
 */
export function resolveRecipeImagePriority(params: {
  recipe?: Recipe;
  product?: Product;
  approvedAssets?: RecipeImageAsset[];
}): ResolvedRecipeImage {
  const { recipe, product, approvedAssets = [] } = params;

  const approvedAsset = approvedAssets.find(
    (a) =>
      a.status === 'APPROVED' &&
      ((recipe && a.recipeId === recipe.id) ||
        (product && a.productId === product.id) ||
        (product && a.sku.toLowerCase() === product.sku.toLowerCase()))
  );

  // Tier 1: Approved POS product/asset image
  if (approvedAsset && approvedAsset.tier === 1 && approvedAsset.url) {
    return {
      url: approvedAsset.url,
      tier: 1,
      tierLabel: 'Approved POS Image',
      isPlaceholder: false,
    };
  }
  if (product?.imageUrl && product.imageUrl.trim().length > 0) {
    return {
      url: product.imageUrl.trim(),
      tier: 1,
      tierLabel: 'Approved POS Image',
      isPlaceholder: false,
    };
  }

  // Tier 2: Approved SOP imageUrl
  if (approvedAsset && approvedAsset.tier === 2 && approvedAsset.url) {
    return {
      url: approvedAsset.url,
      tier: 2,
      tierLabel: 'Approved SOP Image',
      isPlaceholder: false,
    };
  }
  if (recipe?.sopDetails?.imageUrl && recipe.sopDetails.imageUrl.trim().length > 0) {
    return {
      url: recipe.sopDetails.imageUrl.trim(),
      tier: 2,
      tierLabel: 'Approved SOP Image',
      isPlaceholder: false,
    };
  }

  // Tier 3: Valid cached / generated asset
  if (approvedAsset && approvedAsset.tier === 3 && approvedAsset.url) {
    return {
      url: approvedAsset.url,
      tier: 3,
      tierLabel: 'Cached / Generated Asset',
      isPlaceholder: false,
    };
  }

  // Tier 4: Category fallback
  const category = product?.category || recipe?.sopDetails?.category || '';
  if (category && CATEGORY_FALLBACK_ASSETS[category]) {
    return {
      url: CATEGORY_FALLBACK_ASSETS[category],
      tier: 4,
      tierLabel: 'Category Visual',
      isPlaceholder: false,
    };
  }

  // Tier 5: Clean neutral placeholder
  return {
    url: BRAND_DEFAULT_THUMBNAIL,
    tier: 5,
    tierLabel: 'Neutral Cafe Placeholder',
    isPlaceholder: true,
  };
}

export function buildInitialRecipeImageAssets(params: {
  recipes: Recipe[];
  products: Product[];
}): RecipeImageAsset[] {
  const now = new Date().toISOString();
  const seenHashes = new Set<string>();
  const assets: RecipeImageAsset[] = [];

  for (const rec of params.recipes) {
    const prod = params.products.find((p) => p.id === rec.productId || p.recipeId === rec.id);
    const sku = prod?.sku || rec.sopDetails?.sku || rec.id.toUpperCase();
    const resolved = resolveRecipeImagePriority({ recipe: rec, product: prod });
    const promptKey = `${sku}:${rec.name || prod?.name || rec.id}`;
    const promptHash = computeImageHashKey(promptKey);
    const contentHash = computeImageHashKey(resolved.url || promptKey);

    if (seenHashes.has(promptHash)) continue;
    seenHashes.add(promptHash);

    const status: RecipeImageAsset['status'] = resolved.isPlaceholder
      ? 'MISSING'
      : 'APPROVED';

    assets.push({
      id: `rimg_${rec.id}`,
      recipeId: rec.id,
      productId: prod?.id,
      sku,
      recipeName: rec.name || prod?.name || rec.productId,
      category: prod?.category || rec.sopDetails?.category || 'General',
      tier: resolved.tier,
      url: resolved.isPlaceholder ? '' : resolved.url,
      format: resolved.url.endsWith('.webp') ? 'webp' : 'jpeg',
      contentHash,
      promptHash,
      sourceProjectId:
        resolved.tier === 2 ? 'paanagam-intelligence' : 'paanagam-pos',
      status,
      updatedAt: now,
    });
  }

  return assets;
}

export function buildSopImageProposalsFromRemote(params: {
  sops: RemoteSopRecipe[];
  recipes: Recipe[];
  existingProposals: RecipeImageProposal[];
}): RecipeImageProposal[] {
  const now = new Date().toISOString();
  const additions: RecipeImageProposal[] = [];

  for (const sop of params.sops) {
    if (!sop.imageUrl || !sop.imageUrl.trim()) continue;
    const sku = (sop.sku || sop.id).trim();
    const contentHash = computeImageHashKey(sop.imageUrl.trim());
    const alreadyExists = params.existingProposals.some(
      (p) =>
        p.sku.toLowerCase() === sku.toLowerCase() &&
        p.contentHash === contentHash
    );
    if (alreadyExists) continue;

    const localRec = params.recipes.find(
      (r) =>
        r.sopDetails?.sku?.toLowerCase() === sku.toLowerCase() ||
        r.sopDetails?.sourceId === sop.id ||
        r.id === `rec_sop_${sku.toLowerCase()}`
    );

    if (localRec?.sopDetails?.imageUrl === sop.imageUrl.trim()) {
      continue;
    }

    additions.push({
      id: `imgprop_${sku}_${Date.now().toString(36)}`,
      recipeId: localRec?.id || `rec_sop_${sku.toLowerCase()}`,
      sku,
      recipeName: sop.titleEn || sku,
      sourceProjectId: 'paanagam-intelligence',
      proposedUrl: sop.imageUrl.trim(),
      contentHash,
      caption: `Remote SOP image update for ${sop.titleEn} (${sku})`,
      status: 'PENDING',
      createdAt: now,
    });
  }

  return additions;
}
