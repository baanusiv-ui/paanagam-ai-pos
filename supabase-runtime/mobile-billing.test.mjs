import {expect,test} from 'vitest';
import {phoneOrder} from './mobile-billing.mjs';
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