import { describe, expect, it } from 'vitest';
import {
  buildRemoteSopFromDoc,
  computeSopContentHash,
  deduplicateRemoteSops,
  mapRemoteUnitToOsUnit,
  normalizeStepList,
  upsertSyncedSopsIntoLocalState,
  validateSopRequiredFields,
} from '../services/sopSyncService';
import { Ingredient, Product, Recipe, RemoteSopRecipe } from '../types/domain';

describe('SOP Sync Service & Auto-Apply Engine', () => {
  it('flags all missing recipe, bilingual SOP, costing, and ingredient fields before fallback defaults', () => {
    const missing = validateSopRequiredFields(
      {
        titleEn: 'Rose Milk',
        ingredients: [{ nameEn: 'Milk', qty: 200, unit: '', ratePerUnit: 0 }],
      },
      'doc_rose_milk'
    );

    expect(missing).toEqual(
      expect.arrayContaining([
        'sku',
        'category',
        'titleTa',
        'imageUrl',
        'createdAt',
        'sellingPrice',
        'yieldValue',
        'yieldUnit',
        'wastagePercent',
        'packagingCost',
        'targetFoodCostPercent',
        'prepStepsEn',
        'prepStepsTa',
        'cookingStepsEn',
        'cookingStepsTa',
        'ccpNotesEn',
        'ccpNotesTa',
        'ingredients[Milk].nameTa',
        'ingredients[Milk].unit',
        'ingredients[Milk].ratePerUnit',
      ])
    );
  });

  it('passes validation with zero missing fields for a complete source record', () => {
    const missing = validateSopRequiredFields(
      {
        id: 'sop_1',
        sku: 'SKU-KAAPI-01',
        category: 'Filter Coffee',
        titleEn: 'Madurai Filter Kaapi',
        titleTa: 'மதுரை பில்டர் காபி',
        imageUrl: 'https://example.com/kaapi.jpg',
        createdAt: '2026-11-26T00:00:00Z',
        sellingPrice: 40,
        yieldValue: 1,
        yieldUnit: 'cup',
        wastagePercent: 2,
        packagingCost: 3,
        targetFoodCostPercent: 28,
        prepStepsEn: ['Boil milk'],
        prepStepsTa: ['பாலை காய்ச்சவும்'],
        cookingStepsEn: ['Pour decoction'],
        cookingStepsTa: ['டிகாக்‌ஷன் ஊற்றவும்'],
        ccpNotesEn: ['Serve at 75C'],
        ccpNotesTa: ['75C வெப்பநிலையில் பரிமாறவும்'],
        ingredients: [
          {
            nameEn: 'Cow Milk',
            nameTa: 'பசும்பால்',
            qty: 120,
            unit: 'ml',
            ratePerUnit: 0.06,
          },
        ],
      },
      'sop_1'
    );

    expect(missing).toEqual([]);
  });

  it('normalizes step strings/arrays and unit aliases cleanly', () => {
    expect(normalizeStepList('Step 1\n\n Step 2 ')).toEqual(['Step 1', 'Step 2']);
    expect(normalizeStepList([' One ', '', 'Two'])).toEqual(['One', 'Two']);
    expect(mapRemoteUnitToOsUnit('Litres')).toBe('l');
    expect(mapRemoteUnitToOsUnit('grams')).toBe('g');
    expect(mapRemoteUnitToOsUnit('cup')).toBe('nos');
  });

  it('produces deterministic hashes including imageUrl changes', () => {
    const base: Partial<RemoteSopRecipe> = {
      id: 'r1',
      sku: 'SKU-1',
      titleEn: 'Paanagam',
      imageUrl: 'https://a.com/1.png',
    };
    const h1 = computeSopContentHash(base);
    const h2 = computeSopContentHash({ ...base, imageUrl: 'https://a.com/2.png' });
    expect(h1).not.toBe(h2);
  });

  it('auto-upserts 16 recipes and ingredients cleanly while deduplicating by sku/id and respecting locallyModified', () => {
    const products: Product[] = [
      {
        id: 'prod_paanagam',
        sku: 'SKU-01',
        barcode: '8901234567890',
        name: 'Recipe 1',
        tamilName: 'செய்முறை 1',
        category: 'Beverages',
        pricePaise: 4000,
        taxRatePercent: 5,
        taxInclusive: true,
        packagingCostPaise: 200,
        description: '',
        allergens: [],
        isVeg: true,
        available: true,
        department: 'BEVERAGE',
        modifiers: [],
      },
    ];

    const sops16: RemoteSopRecipe[] = Array.from({ length: 16 }, (_, idx) => {
      const n = idx + 1;
      return buildRemoteSopFromDoc(`doc_${n}`, {
        id: `doc_${n}`,
        sku: `SKU-${String(n).padStart(2, '0')}`,
        category: n <= 8 ? 'Beverages' : 'Snacks',
        titleEn: `Recipe ${n}`,
        titleTa: `செய்முறை ${n}`,
        imageUrl: `https://example.com/${n}.jpg`,
        createdAt: '2026-11-26T00:00:00Z',
        sellingPrice: 30 + n,
        yieldValue: 4,
        yieldUnit: 'cup',
        wastagePercent: 2,
        packagingCost: 2,
        targetFoodCostPercent: 28,
        ingredients: [
          {
            nameEn: `Ingredient ${n}`,
            nameTa: `பொருள் ${n}`,
            qty: 50 + n,
            unit: 'g',
            ratePerUnit: 0.2,
          },
          {
            nameEn: 'Palm Jaggery',
            nameTa: 'பனை வெல்லம்',
            qty: 25,
            unit: 'g',
            ratePerUnit: 0.25,
          },
        ],
        prepStepsEn: [`Prep ${n}`],
        prepStepsTa: [`தயாரிப்பு ${n}`],
        cookingStepsEn: [`Cook ${n}`],
        cookingStepsTa: [`சமையல் ${n}`],
        ccpNotesEn: [`CCP ${n}`],
        ccpNotesTa: [`கட்டுப்பாடு ${n}`],
      });
    });

    // Inject duplicate by sku and duplicate by id to verify batch deduplication
    const batchWithDupes: RemoteSopRecipe[] = [
      ...sops16,
      { ...sops16[0], id: 'doc_1_alias', titleEn: 'Recipe 1 Updated Alias' },
      { ...sops16[1], sku: 'SKU-02-ALIAS', titleEn: 'Recipe 2 Updated Alias' },
    ];
    expect(deduplicateRemoteSops(batchWithDupes)).toHaveLength(16);

    const firstPass = upsertSyncedSopsIntoLocalState({
      sops: batchWithDupes,
      currentIngredients: [],
      currentRecipes: [],
      products,
    });

    expect(firstPass.recipesAppliedCount).toBe(16);
    expect(firstPass.nextRecipes).toHaveLength(16);
    // 16 unique numbered ingredients + 1 shared 'Palm Jaggery' = 17
    expect(firstPass.ingredientsUpsertedCount).toBe(17);
    expect(firstPass.nextIngredients).toHaveLength(17);

    // Second pass with identical batch should not duplicate rows or bump version
    const secondPass = upsertSyncedSopsIntoLocalState({
      sops: sops16,
      currentIngredients: firstPass.nextIngredients,
      currentRecipes: firstPass.nextRecipes,
      products,
    });
    expect(secondPass.nextRecipes).toHaveLength(16);
    expect(secondPass.nextIngredients).toHaveLength(17);
    expect(secondPass.nextRecipes.every((r) => r.version === 1)).toBe(true);

    // Protect locallyModified recipe AND locallyModified ingredient unless forceReapply is true
    const isJaggery = (ing: Ingredient) =>
      ing.name === 'Palm Jaggery' ||
      ing.name === 'Pure Palm Jaggery (Karupatti)' ||
      (ing.aliases || []).some((a) => a.toLowerCase() === 'palm jaggery');

    const editedRecipes: Recipe[] = secondPass.nextRecipes.map((r, i) =>
      i === 0 ? { ...r, yieldPortions: 99, locallyModified: true } : r
    );
    const editedIngredients: Ingredient[] = secondPass.nextIngredients.map((ing) =>
      isJaggery(ing)
        ? { ...ing, purchasePricePaise: 999, pricePerStorageUnitPaise: 999, locallyModified: true }
        : ing
    );
    const updatedSops = sops16.map((s, i) =>
      i === 0 ? { ...s, yieldValue: 10 } : s
    );

    const protectedPass = upsertSyncedSopsIntoLocalState({
      sops: updatedSops,
      currentIngredients: editedIngredients,
      currentRecipes: editedRecipes,
      products,
      forceReapply: false,
    });
    expect(protectedPass.skippedLocallyModifiedCount).toBe(1);
    expect(protectedPass.skippedIngredientsCount).toBe(1);
    expect(protectedPass.nextRecipes[0].yieldPortions).toBe(99);
    expect(
      protectedPass.nextIngredients.find(isJaggery)?.purchasePricePaise
    ).toBe(999);

    const forcedPass = upsertSyncedSopsIntoLocalState({
      sops: updatedSops,
      currentIngredients: editedIngredients,
      currentRecipes: editedRecipes,
      products,
      forceReapply: true,
    });
    expect(forcedPass.skippedLocallyModifiedCount).toBe(0);
    expect(forcedPass.skippedIngredientsCount).toBe(0);
    expect(forcedPass.nextRecipes[0].yieldPortions).toBe(10);
    const forcedJaggery = forcedPass.nextIngredients.find(isJaggery);
    expect(forcedJaggery?.pricePerStorageUnitPaise).toBe(25);
    expect(forcedJaggery?.purchasePricePaise).toBe(25000);
  });
});

