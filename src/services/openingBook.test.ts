import {describe,it,expect} from 'vitest';
import {approvedDigest,updateBook,openingProducts,type Book} from './openingBook';
const owner={ok:true,userId:'owner',role:'OWNER',aal:'aal2',organizationId:'paanagam',outletId:'branch_valayapatty'};
const existing:Book={version:1,digest:approvedDigest,updatedAt:'',updatedBy:'owner',gst:'UNREGISTERED',openingInventoryPaise:0,openingBalancePaise:0,sugarNote:'',recipes:Array.from({length:10},(_,i)=>({id:'row'+i,name:'row'+i,lines:[],category:'',pricePaise:null,tracking:'FIFO'}))};
const edit={expectedVersion:1,id:'row0',tracking:'BILLING_ONLY',pricePaise:100};
describe('opening catalogue access',()=>{
 it('denies cross-outlet, staff, unverified and stale policy changes',()=>{
  for(const bad of [{ok:false},{aal:'aal1'},{role:'CASHIER'},{outletId:'other'},{organizationId:'other'}])
   expect(()=>updateBook({...owner,...bad},existing,edit,[],'')).toThrow();
  const result=updateBook(owner,existing,edit,[],'');
  expect(()=>updateBook(owner,result,edit,[],'')).toThrow();
  expect(openingProducts([],result).filter(p=>p.available)).toHaveLength(1);
  expect(openingProducts([],existing).every(p=>!p.available)).toBe(true);
 });
 it('rejects duplicate imports and altered sources',()=>{
  expect(()=>updateBook(owner,existing,{source:'{}'},[],'')).toThrow('Already imported');
  expect(()=>updateBook(owner,undefined,{source:'{}'},[],'')).toThrow('Unexpected source');
 });
});
