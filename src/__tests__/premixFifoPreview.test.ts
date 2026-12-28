import {describe,it,expect} from 'vitest';
import {previewPremixFifo} from '../services/premixFifoPreview';
import type {PurchaseBatch} from '../types/domain';
const at='2026-12-24T06:00:00Z',branch='branch_valayapatty',revision='a'.repeat(64);
const snapshot=()=>({status:'ok',revision,tabs:{Ingredients:[['salt','Salt','g','Raw materials'],['powder','Powder','g','Premix']], 'Premix BOM':[['PM002','salt','Salt','g','10','REVIEW'],['PM002','powder','Theoretical output','g','10','Trial'],['PM002','powder','Serving issue','g','1','Use'],['PM002','','Storage','','','Dry']]}});
const masters=[{id:'salt',name:'Salt',active:true,unit:'g',perishable:false}];
const lot=(id:string,remainingQty:number,unitCostPaise:number,receivedAt:string,extra:Partial<PurchaseBatch>={}):PurchaseBatch=>({id,branchId:branch,ingredientId:'salt',supplierId:'s',batchCode:id,initialQty:remainingQty,remainingQty,unitCostPaise,remainingInvoiceValuePaise:remainingQty*unitCostPaise,receivedAt,status:'ACTIVE',...extra});
const input={batchId:'PM002',actualYieldGrams:8,revision};
describe('premix FIFO preview',()=>{
 it('uses multiple eligible lots and actual yield, never mutates lots or consumes the output',()=>{
  const lots=[lot('first',6,2,'2026-12-20T00:00:00Z'),lot('second',10,3,'2026-12-21T00:00:00Z'),lot('expired',20,1,'2026-12-19T00:00:00Z',{expiryDate:'2026-12-20'})];
  const before=structuredClone(lots);
  const r=previewPremixFifo(snapshot(),input,masters,lots,branch,at);
  expect(r.batchCostPaise).toBe(24);expect(r.costPerGramPaise).toBe(3);expect(r.lines[0].lots.map(l=>l.batchId)).toEqual(['first','second']);expect(lots).toEqual(before);expect(r.diagnosticOnly).toBe(true);
 });
 it('blocks insufficient stock, unresolved identity, incompatible units and foreign stock',()=>{
  const short=previewPremixFifo(snapshot(),input,masters,[lot('first',6,2,'2026-12-20T00:00:00Z'),lot('foreign',100,2,'2026-12-20T00:00:00Z',{branchId:'other'})],branch,at);
  expect(short.batchCostPaise).toBeNull();expect(short.lines[0].shortfall).toBe(4);
  expect(previewPremixFifo(snapshot(),input,[{...masters[0],id:'another'}],[],branch,at).batchCostPaise).toBeNull();
  expect(previewPremixFifo(snapshot(),input,[{...masters[0],unit:'ml'}],[],branch,at).batchCostPaise).toBeNull();
 });
 it('requires measured output and a current revision; rejects circular raw inputs',()=>{
  expect(()=>previewPremixFifo(snapshot(),{...input,actualYieldGrams:0},masters,[],branch,at)).toThrow();
  expect(()=>previewPremixFifo(snapshot(),{...input,actualYieldGrams:11},masters,[],branch,at)).toThrow();
  expect(()=>previewPremixFifo(snapshot(),{...input,revision:'stale'},masters,[],branch,at)).toThrow();
  const s=snapshot();s.tabs['Premix BOM'].push(['PM002','powder','Powder','g','1','REVIEW']);
  expect(()=>previewPremixFifo(s,input,masters,[],branch,at)).toThrow();
 });
});

it('costs 800 ml of decoction from grams and litres without crossing dimensions',()=>{
 const s=snapshot();
 s.tabs.Ingredients=[['coffee','Coffee powder','g','Raw materials'],['water','Water','ml','Raw materials'],['out','Coffee Decoction','ml','Premix']];
 s.tabs['Premix BOM']=[['PM002','coffee','Coffee powder','kg','0.25'],['PM002','water','Water','l','1.25'],['PM002','out','Theoretical output','ml','800']];
 const raw=s.tabs.Ingredients.slice(0,2).map(([id,name,unit])=>({id,name,unit,active:true}));
 const lots=raw.map(({id})=>({...lot(id,2000,2,'2026-12-20T00:00:00Z'),ingredientId:id,sourceType:'PURCHASE' as const}));
 const measured={batchId:'PM002',revision,actualYieldQty:800,yieldUnit:'ml' as const};
 const run=()=>previewPremixFifo(s,measured,raw,lots,branch,at);
 expect(run()).toMatchObject({batchCostPaise:3000,costPerUnitPaise:3.75,costPerGramPaise:null});
 lots[1].expiryDate='2026-12-21';
 expect(run().batchCostPaise).toBeNull();
 s.tabs['Premix BOM'][1][3]='kg';
 expect(run).toThrow();
});
