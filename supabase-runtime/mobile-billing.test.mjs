import {expect,test} from 'vitest';
import {phoneOrder,matchesOriginalTender} from './mobile-billing.mjs';
import {verifyPhone} from './cashier-phone.mjs';
import {generateKeyPairSync,sign} from 'node:crypto';
test('signed command cannot be replaced, reused as pairing, or relocated',()=>{
 const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const location='11.1246168,78.2321723,5',action='{"op":"menu"}';
 const b={action,location,key:publicKey.export({format:'der',type:'spki'}).toString('base64url'),signature:sign('sha256',Buffer.from('cashier-bill-v1:n:'+location+':'+action),privateKey).toString('base64url')};
 expect(verifyPhone(b,'n')).toBe(true);
 for(const patch of [{action:undefined},{action:'{}'},{location:'11,78,5'}])expect(verifyPhone({...b,...patch},'n')).toBe(false);
});
test('mobile cash uses authoritative prices and shift',()=>{
 const state={activeShift:{id:'s'},revision:'r1',products:[{id:'g',pricePaise:1700,available:true},{id:'c',pricePaise:2000,available:true}]};
 const a={shift:'s',tx:'fcae8e20-193a-404d-acca-3bae725431a0',total:3700,lines:[{id:'g',price:1700,qty:1},{id:'c',price:2000,qty:1}]};
 expect(phoneOrder(a,state).payments).toEqual([{method:'CASH',amountPaise:3700}]);
 for(const patch of [{total:1},{shift:'x'},{lines:[]},{lines:[{id:'g',qty:1,price:3700}]}])expect(()=>phoneOrder({...a,...patch},state)).toThrow();
});
test('only an identical cash cart can recover an original receipt even after catalogue change',()=>{
 const a={tx:'fcae8e20-193a-404d-acca-3bae725431a0',shift:'s',total:3700,lines:[{id:'g',qty:1,price:1700},{id:'c',qty:1,price:2000}]};
 const sale={id:a.tx,shiftId:a.shift,orderType:'TAKEAWAY',totalPaise:3700,discountPaise:0,taxPaise:0,
  paymentSplits:[{method:'CASH',amountPaise:3700}],
  items:a.lines.map(l=>({productId:l.id,qty:l.qty,unitPricePaise:l.price,lineTotalPaise:l.qty*l.price,modifierTotalPaise:0,sizeVariant:'REGULAR'}))};
 expect(matchesOriginalTender(a,sale)).toBe(true);
 expect(matchesOriginalTender({...a,lines:[...a.lines].reverse()},sale)).toBe(true);
 for(const patch of [{shift:'other'},{total:1},{lines:[{id:'other',qty:1,price:3700}]},
  {lines:[{id:'g',qty:1,price:2000},{id:'c',qty:1,price:1700}]},{lines:[a.lines[0],a.lines[0]]},{lines:[null,a.lines[1]]}])
  expect(matchesOriginalTender({...a,...patch},sale)).toBe(false);
 for(const patch of [{paymentSplits:[{method:'UPI',amountPaise:3700}]},{taxPaise:1},{discountPaise:1},{items:[sale.items[0]]},
  {items:[{...sale.items[0],modifierTotalPaise:50},sale.items[1]]}])
  expect(matchesOriginalTender(a,{...sale,...patch})).toBe(false);
});
