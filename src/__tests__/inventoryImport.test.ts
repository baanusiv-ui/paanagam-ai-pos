import { it, expect } from 'vitest';
import {projectBomReadiness} from '../services/pos-economics-projection';
import {verifiedPurchaseIds} from '../services/masterReview';
import { planImport } from '../services/inventoryImport';
import { consumeIngredientFIFO } from '../engines/fifoEngine';
import { parseInventory, template } from '../engines/inventoryWorkbook';
import { readWorkbookParts } from '../engines/recipeXlsx';
import { permitsCommand } from '../services/expressCandidate';
const now = '2026-12-17T10:00:00Z';
const ingredient = ['ing_coffee_powder', 'Coffee Powder', 'g', 'NEW', '', ''];
const line = [
  'INV-1',
  '2026-12-17',
  'Test',
  '',
  'ing_coffee_powder',
  'Coffee Powder',
  '5',
  'kg',
  '800',
  '4000',
  'CREDIT',
  '',
];
const plan = (purchases = [line], ingredients = [ingredient], prior: any[] = []) =>
  planImport({ ingredients: purchases.length ? [] : ingredients, purchases },
    purchases.length ? [{id: ingredient[0], name: ingredient[1], unit: 'g'}] : [], [], prior, 'b', 'u', now);
it('converts fractional purchase units and verifies receipt evidence without repricing FIFO',()=>{
  const row=[...line];row[6]='1.001';row[9]='800.8';
  const [receipt]=plan([row]).receipts;
  const [lot]=receipt.batches;
  expect(lot.initialQty).toBe(1001);
  expect(lot.unitCostPaise).toBe(80);
  const verified=verifiedPurchaseIds('b',[lot],[receipt]);
  expect([...verified]).toEqual([ingredient[0]]);
  const readiness=projectBomReadiness([{id:'r',productId:'coffee',approved:true,targetType:'FINISHED_PRODUCT',
    yieldPortions:1,ingredients:[{ingredientId:ingredient[0]}]}],[{id:ingredient[0],active:true}],verified);
  expect(readiness).toEqual([{productId:'coffee',approvedRecipeCount:1,recipeYieldPortions:1,unverifiedIngredientCount:0}]);
  expect(verifiedPurchaseIds('b',[{...lot,unitCostPaise:81,originalInvoiceTotalPaise:81081}],[receipt]).size).toBe(0);
  expect(verifiedPurchaseIds('b',[lot],[receipt,receipt]).size).toBe(0);
});
it('requires a separate registered master before creating a purchase lot', () => {
  const buy = (master: any[], ingredients: string[][] = []) =>
    planImport({ ingredients, purchases: [line] }, master, [], [], 'b', 'u', now);
  expect(() => buy([], [ingredient])).toThrow(/separately/);
  expect(() => buy([])).toThrow(/unknown ingredient/);
  const registration = plan([], [ingredient]);
  expect(registration.receipts).toHaveLength(0);
  expect(registration.suppliers).toHaveLength(0);
  const purchase = buy(registration.added);
  expect(purchase.added).toHaveLength(0);
  expect(purchase.receipts[0].batches[0].remainingQty).toBe(5000);
});
it('creates an uncosted master with no stock and ignores SOP notes', () => {
  const p = plan([], [[...ingredient.slice(0, 5), 'SOP ₹100']]);
  expect(p.receipts).toEqual([]);
  expect(p.added[0].costStatus).toBe('UNCOSTED');
});
it('reconciles credit, conserved FIFO value, zero GST and duplicate invoice', () => {
  const [r] = plan().receipts;
  expect(r.taxPaise).toBe(0);
  expect(r.journal.totalDebitPaise).toBe(400000);
  expect(r.journal.totalCreditPaise).toBe(400000);
  expect(r.journal.lines[1].accountCode).toBe('2200');
  expect(r.batches[0].remainingQty).toBe(5000);
  const used = consumeIngredientFIFO(r.batches, 'b', ingredient[0], 100, 'test', false, now);
  expect(used.totalCostPaise).toBe(8000);
  expect(used.updatedBatches[0].remainingInvoiceValuePaise).toBe(392000);
  expect(() => plan([line], [ingredient], [r])).toThrow(/already received/);
});
it('keeps BOM identities and requires real expiry and payment data', () => {
  const master = [{ id: 'milk', name: 'Milk', storageUnit: 'ml', perishable: true }];
  const milk = ['REF', '2026-12-17', 'Supplier', '', 'milk', 'MILK', '2', 'L', '65', '130', 'BANK', ''];
  const run = () => planImport({ ingredients: [], purchases: [milk] }, master, [], [], 'b', 'u', now);
  expect(run).toThrow(/expiry/);
  milk[11] = '2026-12-20';
  expect(run().receipts[0].batches[0]).toMatchObject({ ingredientId: 'milk', remainingQty: 2000 });
  expect(master[0].id).toBe('milk');
  milk[10] = '';
  expect(run).toThrow(/payment/);
});
it('rejects unsafe files, mismatches, duplicates and unauthorized roles', () => {
  expect(() => parseInventory(new Uint8Array(5))).toThrow();
  expect(readWorkbookParts(template()).get('xl/workbook.xml')).toContain('Purchases');
  expect(() => plan([line, line])).toThrow(/duplicate/);
  expect(() => plan([], [ingredient, ['', 'coffee-powder', 'g', 'NEW', '', '']])).toThrow(/duplicate/);
  for (const [i, v] of [
    [7, 'packet'],
    [9, '1'],
    [6, '-1'],
  ] as const) {
    const bad = [...line];
    bad[i] = v;
    expect(() => plan([bad])).toThrow();
  }
  for (const role of ['CASHIER', 'INVENTORY_MANAGER', 'BRANCH_MANAGER'])
    expect(permitsCommand(role, 'inventoryImport')).toBe(false);
});

it('groups purchases without invoices by supplier, day and sequence and rejects replays', () => {
  const row = ['', ...line.slice(1)];
  const [first] = plan([row]).receipts;
  expect(first).toMatchObject({withoutInvoice:true, invoiceNumber:'NO INVOICE 2026-12-17 #1',
    journal:{totalDebitPaise:400000,totalCreditPaise:400000}});
  expect(first.batches[0].remainingQty).toBe(5000);
  for (const ref of ['', ' #1 '])
    expect(() => plan([[ref,...row.slice(1)]], [ingredient], [first])).toThrow(/already received/);
  expect(() => plan([row,row])).toThrow(/duplicate/);
  expect(() => plan([['#02',...row.slice(1)]])).toThrow(/reference/);
  const other = plan([['#2',...row.slice(1)], ['', '2026-12-16', ...row.slice(2)], line],
    [ingredient], [first]).receipts;
  expect(new Set([first,...other].map(r=>r.id)).size).toBe(4);
});

it('records one water can as 20,000 ml at ₹25 without changing the payment or FIFO value', () => {
  const master = [{id:'ing_water',name:'Water',storageUnit:'ml'}];
  const row = ['WATER-20L','2026-12-17','Supplier','','ing_water','Water','1','Can (20 L)','25','25','CASH',''];
  const run = (purchase: string[], ingredients = master) =>
    planImport({ingredients:[],purchases:[purchase]},ingredients,[],[],'b','u',now);
  const [receipt] = run(row).receipts;
  expect(receipt.totalPaise).toBe(2500);
  expect(receipt.batches[0]).toMatchObject({initialQty:20000,remainingQty:20000,
    unitCostPaise:0.125,originalInvoiceTotalPaise:2500,remainingInvoiceValuePaise:2500});
  expect(receipt.journal.lines[1].accountCode).toBe('1010');
  expect(receipt.journal.totalDebitPaise).toBe(2500);
  expect(receipt.journal.totalCreditPaise).toBe(2500);
  const used = consumeIngredientFIFO(receipt.batches,'b','ing_water',100,'test',false,now);
  expect(used.totalCostPaise + (used.updatedBatches[0].remainingInvoiceValuePaise ?? Number.NaN)).toBe(2500);
  const wrong = [...row]; wrong[9]='500';
  expect(() => run(wrong)).toThrow(/quantity, rate and amount/);
  const milk = [...row]; milk[4]='ing_milk'; milk[5]='Milk';
  expect(() => run(milk,[{id:'ing_milk',name:'Milk',storageUnit:'ml'}])).toThrow(/incompatible unit/);
});
