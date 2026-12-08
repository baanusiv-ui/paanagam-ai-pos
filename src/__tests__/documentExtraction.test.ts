import { describe, expect, it } from 'vitest';
import {
  matchExtractedItemsToIngredients,
  normalizeExpenseCategory,
  normalizeIndianDateToIso,
  parseBankStatementCsvLocally,
} from '../services/documentExtractionService';
import { SEED_INGREDIENTS } from '../data/seedData';
import { Ingredient } from '../types/domain';

describe('Document Extraction Service', () => {
  it('parses Indian bank CSV statements with Debit/Credit columns, ₹ symbols, commas, and DD/MM/YYYY dates', () => {
    const csv = [
      'Transaction Date,Narration,Reference / UTR,Debit,Credit',
      '05/12/2026,"UPI-SETTLEMENT-PAYTM-VALAYAPATTY",UTR9988776655,,"₹14,250.50"',
      '06/12/2026,"NEFT-TNEB VALAYAPATTY EB BILL",NEFT1122334455,"3,480.00",',
      '06/12/2026,"IMPS-MILK SUPPLIER A1 DAIRY",,"₹2,100",',
    ].join('\n');

    const result = parseBankStatementCsvLocally(csv, 'hdfc_dec2026.csv');
    expect(result.detectedType).toBe('BANK_STATEMENT');
    expect(result.extractionMode).toBe('LOCAL_CSV');
    expect(result.bankStatement?.transactions).toHaveLength(3);

    const [tx1, tx2, tx3] = result.bankStatement!.transactions;
    expect(tx1).toMatchObject({
      date: '2026-12-05',
      utr: 'UTR9988776655',
      amountInr: 14250.5,
      direction: 'CREDIT',
    });
    expect(tx2).toMatchObject({
      date: '2026-12-06',
      utr: 'NEFT1122334455',
      amountInr: 3480,
      direction: 'DEBIT',
    });
    expect(tx3.direction).toBe('DEBIT');
    expect(tx3.amountInr).toBe(2100);
    expect(tx3.utr).toBeTruthy();
  });

  it('parses single Amount column bank CSVs using signed numbers and DR/CR type column', () => {
    const csv = [
      'Date,Particulars,Ref No,Amount,Dr/Cr',
      '01-04-26,UPI Settlement Batch,UPI4455667788,8950.00,CR',
      '02-04-26,HP Gas Cylinder Refill,IMPS88776655,-1950.00,DR',
    ].join('\n');

    const result = parseBankStatementCsvLocally(csv, 'sbi_apr.csv');
    expect(result.bankStatement?.transactions).toHaveLength(2);
    expect(result.bankStatement?.transactions[0]).toMatchObject({
      date: '2026-04-01',
      amountInr: 8950,
      direction: 'CREDIT',
    });
    expect(result.bankStatement?.transactions[1]).toMatchObject({
      date: '2026-04-02',
      amountInr: 1950,
      direction: 'DEBIT',
    });
  });

  it('throws clear error when CSV has fewer than 2 non-empty rows', () => {
    expect(() => parseBankStatementCsvLocally('Date,Amount', 'empty.csv')).toThrow(/empty/i);
  });

  it('normalizes Indian DD/MM/YYYY, DD-MM-YY, and ISO dates accurately', () => {
    expect(normalizeIndianDateToIso('15/08/2026')).toBe('2026-08-15');
    expect(normalizeIndianDateToIso('01-04-26')).toBe('2026-04-01');
    expect(normalizeIndianDateToIso('2026-12-06')).toBe('2026-12-06');
  });

  it('normalizes utility and vendor expense bill categories reliably', () => {
    expect(normalizeExpenseCategory('TNEB Power Tariff')).toBe('ELECTRICITY');
    expect(normalizeExpenseCategory('HP Commercial LPG Refill')).toBe('GAS');
    expect(normalizeExpenseCategory('Shop Lease Rent')).toBe('RENT');
    expect(normalizeExpenseCategory('FSSAI Renewal Fee')).toBe('LICENCES');
    expect(normalizeExpenseCategory('Espresso Boiler Maintenance')).toBe('REPAIRS');
    expect(normalizeExpenseCategory('ELECTRICITY')).toBe('ELECTRICITY');
  });

  it('fuzzy-matches extracted supplier invoice line items to active Inventory Master SKUs and normalizes units', () => {
    const fixtureIngredients: Ingredient[] = [
      ...SEED_INGREDIENTS,
      {
        id: 'ing_test_jaggery',
        code: 'ING-JAG-TEST',
        name: 'Karupatti Palm Jaggery Test',
        tamilName: 'கருப்பட்டி',
        aliases: ['Karupatti Block', 'Nattu Karupatti'],
        unit: 'kg',
        storageUnit: 'kg',
        purchaseUnit: 'kg',
        consumptionUnit: 'g',
        reorderLevel: 5,
        purchasePricePaise: 24000,
        supplierId: 'sup_1',
        defaultClassification: 'PRIMARY',
        purchaseToStorageFactor: 1,
        storageToConsumptionFactor: 1000,
        safetyStock: 2,
        category: 'Sweeteners',
        perishable: false,
        active: true,
      },
    ];

    const matched = matchExtractedItemsToIngredients(
      [
        {
          itemName: 'Full Cream Cow Milk',
          qty: 20,
          unit: 'litres',
          rateInr: 68,
          lineTotalInr: 1360,
        },
        {
          itemName: 'Nattu Karupatti',
          qty: 10,
          unit: 'kilogram',
          rateInr: 235,
          lineTotalInr: 2350,
        },
        {
          itemName: 'Unmatched Promo Standee',
          qty: 2,
          unit: 'nos',
          rateInr: 500,
          lineTotalInr: 1000,
        },
      ],
      fixtureIngredients
    );

    const milkIng = fixtureIngredients.find((i) => i.id === 'ing_milk');
    expect(matched[0].matchedIngredientId).toBe(milkIng?.id);
    expect(matched[0].normalizedUnit).toBe('l');

    expect(matched[1].matchedIngredientId).toBe('ing_test_jaggery');
    expect(matched[1].matchedIngredientName).toBe('Karupatti Palm Jaggery Test');
    expect(matched[1].normalizedUnit).toBe('kg');

    expect(matched[2].matchedIngredientId).toBeUndefined();
    expect(matched[2].normalizedUnit).toBe('nos');
  });
});
