import {test,expect} from 'vitest';
import {generateKeyPairSync,sign} from 'node:crypto';
import {verifyPhone} from './cashier-phone.mjs';
test('signed fresh phone challenge and conservative outlet radius',()=>{
 const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const key=publicKey.export({format:'der',type:'spki'}).toString('base64url');
 function request(location){return {location,key,signature:sign('sha256',Buffer.from('cashier-phone-v1:abc:'+location),privateKey).toString('base64url')}}
 const b=request('11.1246168,78.2321723,6');
 expect(verifyPhone(b,'abc')).toBe(true);
 expect(verifyPhone(b,'other')).toBe(false);
 for(const l of ['11.1246168,78.2321723,21','11.125,78.2321723,15','11.126,78.2321723,1','NaN,0,1'])expect(verifyPhone(request(l),'abc')).toBe(false);
});