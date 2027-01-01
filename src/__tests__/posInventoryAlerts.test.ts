import {describe,it,expect} from 'vitest';
import {expiryCutoff,stockAlerts,inventoryAlertSettings} from '../services/posInventoryAlerts';
const branchId='branch_valayapatty',now=Date.parse('2027-01-01T03:00:00Z');
const ingredient={id:'milk',name:'Milk',unit:'ml',reorderLevel:500,safetyStock:0};
const lot={id:'l1',ingredientId:'milk',branchId,remainingQty:400,status:'ACTIVE',receivedAt:'2026-12-31T00:00:00Z',expiryDate:'2027-01-01'};
const calc=(lots:any[],prior=new Map(),time=now,items=[ingredient],required=new Set(['milk']))=>stockAlerts(items,lots,required,prior,time,()=> 'episode');
describe('POS native inventory alerts',()=>{
 it('uses the FIFO IST cutoff and warns before date-only expiry',()=>{
  expect(expiryCutoff(lot)).toBe(Date.parse('2027-01-02T00:00:00+05:30'));
  const result=calc([lot]);
  expect(result.alerts.map(a=>a.fields[1])).toContain('Expiring soon');
  expect(result.alerts.map(a=>a.fields[1])).toContain('Low stock');
 });
 it('never counts expired or quarantined stock as available',()=>{
  const result=calc([{...lot,expiryDate:'2026-12-31'},{...lot,id:'l2',status:'QUARANTINED',remainingQty:2000}]);
  expect(result.alerts.find(a=>a.fields[1]==='No usable stock')?.fields[2]).toBe('0 ml');
  expect(result.alerts.filter(a=>a.fields[1].startsWith('Expired'))).toHaveLength(1);
 });
 it('uses two-hour lead for prepared lots and exact timestamps',()=>{
  const p={...lot,sourceType:'PRODUCTION',expiresAt:'2027-01-01T05:01:00Z'};
  expect(calc([p]).alerts.some(a=>a.fields[1]==='Expiring soon')).toBe(false);
  expect(calc([p],new Map(),now+60000).alerts.some(a=>a.fields[1]==='Expiring soon')).toBe(true);
  expect(calc([p],new Map(),Date.parse(p.expiresAt)).alerts.some(a=>a.fields[1].startsWith('Expired'))).toBe(true);
 });
 it('keeps the same claim ID while stock stays low and starts a new episode after replenishment',()=>{
  let n=0;const run=(lots:any[],prior=new Map())=>stockAlerts([ingredient],lots,new Set(['milk']),prior,now,()=>String(++n));
  const first=run([lot]);
  const again=run([{...lot,remainingQty:350}],first.states);
  expect(again.alerts.find(a=>a.fields[1]==='Low stock')?.id).toBe(first.alerts.find(a=>a.fields[1]==='Low stock')?.id);
  const restored=run([{...lot,remainingQty:1000}],again.states);
  const later=run([lot],restored.states);
  expect(later.alerts.find(a=>a.fields[1]==='Low stock')?.id).not.toBe(first.alerts.find(a=>a.fields[1]==='Low stock')?.id);
 });
 it('reports missing thresholds without inventing a low-stock threshold or warning on unused ingredients',()=>{
  const i={...ingredient,reorderLevel:0};
  expect(calc([lot],new Map(),now,[i]).missingThresholds).toBe(1);
  expect(calc([lot],new Map(),now,[i]).alerts.some(a=>a.fields[1]==='Low stock')).toBe(false);
  expect(calc([],new Map(),now,[i],new Set()).alerts).toHaveLength(0);
 });
 it('fails closed by default and requires explicit opt-in',()=>{
  expect(inventoryAlertSettings({})).toBeNull();
  const env={POS_INVENTORY_ALERTS_ENABLED:'1',POS_INVENTORY_ALERT_RECIPIENT:'919000000000',POS_META_GRAPH_VERSION:'v23.0',POS_META_ACCESS_TOKEN:'synthetic',POS_META_PHONE_ID:'1538899789298059',POS_META_WABA_ID:'1153607770460877'};
  expect(inventoryAlertSettings(env)).toBeNull();
  expect(inventoryAlertSettings({...env,POS_INVENTORY_ALERT_OPT_IN:'1'})).not.toBeNull();
 });
});

it('does not label base-unit stock with a purchase unit or count unverified perishables as usable',()=>{
 const item={...ingredient,unit:'l',storageUnit:'ml',perishable:true};
 const missing={...lot,expiryDate:undefined};
 const result=stockAlerts([item],[missing],new Set(['milk']),new Map(),now,()=> 'episode');
 expect(result.alerts.find(a=>a.fields[1].startsWith('Expiry unverified'))?.fields[2]).toBe('400 ml');
 expect(result.alerts.find(a=>a.fields[1]==='No usable stock')?.fields[2]).toBe('0 ml');
 const malformed=stockAlerts([item],[{...lot,expiryDate:'2027-02-30'}],new Set(['milk']),new Map(),now);
 expect(malformed.alerts.some(a=>a.fields[1].startsWith('Expiry unverified'))).toBe(true);
 expect(malformed.alerts.some(a=>a.fields[1].startsWith('Expired stock'))).toBe(false);
});
