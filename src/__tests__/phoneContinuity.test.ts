import {it,expect} from 'vitest';
import {generateKeyPairSync,sign} from 'node:crypto';
import {verifyCafe} from '../../supabase-runtime/cashier-wifi.mjs';
it('binds cafe billing to the paired key, registered access point, nonce and cash command',()=>{
 const pair=()=>generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const phone=pair(),wifi=pair(),other=pair();
 const pub=(k:typeof phone)=>k.publicKey.export({type:'spki',format:'der'}).toString('base64url');
 const proof=(k:typeof phone,m:string)=>sign('sha256',Buffer.from(m),k.privateKey).toString('base64url');
 const router='r'.repeat(43),action='{"op":"menu"}',binding='Paanagam Cafe:'+router+':'+pub(wifi);
 const b={key:pub(phone),wifiKey:pub(wifi),router,action,grant:proof(phone,'cashier-wifi-enroll-v1:'+binding),signature:proof(wifi,'cashier-wifi-bill-v1:n:'+binding+':'+action)};
 expect(verifyCafe(b,'n')).toBe(true);
 expect(verifyCafe(b,'other')).toBe(false);
 for(const change of [{key:pub(other)},{wifiKey:pub(other)},{router:'x'.repeat(43)},{action:'{"op":"cash"}'},{action:'{"op":"admin"}'},{grant:''},{location:'0,0,1'}])
  expect(verifyCafe({...b,...change},'n')).toBe(false);
});
