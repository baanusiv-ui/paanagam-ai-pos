import {describe,it,expect} from 'vitest';
import {approvedDigest,updateBook,openingProducts,type Book} from './openingBook';
const owner={ok:true,userId:'owner',role:'OWNER',aal:'aal2',organizationId:'paanagam',outletId:'branch_valayapatty'};
const existing:Book={version:1,digest:approvedDigest,updatedAt:'',updatedBy:'owner',gst:'UNREGISTERED',openingInventoryPaise:0,openingBalancePaise:0,sugarNote:'',recipes:Array.from({length:10},(_,i)=>({id:'row'+i,name:'row'+i,lines:[],category:'',pricePaise:null,tracking:'FIFO'}))};
const edit={expectedVersion:1,id:'row0',tracking:'BILLING_ONLY',pricePaise:100};
describe('opening catalogue access',()=>{
 it('denies cross-outlet, staff, unverified and stale policy changes',()=>{
  for(const bad of [{ok:false},{aal:'aal1'},{role:'CASHIER'},{outletId:'other'},{organizationId:'other'}])
   expect(()=>updateBook({...owner,...bad},existing,edit,[],'')).toThrow();
  expect(()=>updateBook(owner,existing,edit,[],'')).toThrow('Invalid or stale change');
  expect(()=>updateBook(owner,existing,{...edit,tracking:'FIFO',expectedVersion:2},[],'')).toThrow('Invalid or stale change');
 });
 it('rejects modified recipes even if the stored digest was copied',()=>{
  expect(()=>openingProducts([],existing)).toThrow('Catalogue source');
  expect(()=>updateBook(owner,existing,{...edit,tracking:'FIFO'},[],'')).toThrow('Catalogue source');
 });
 it('rejects duplicate imports and altered sources',()=>{
  expect(()=>updateBook(owner,existing,{source:'{}'},[],'')).toThrow('Already imported');
  expect(()=>updateBook(owner,undefined,{source:'{}'},[],'')).toThrow('Unexpected source');
 });
});
