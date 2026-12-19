import {scryptSync,randomBytes,timingSafeEqual} from 'node:crypto';
import {check,scope} from './protocol.mjs';

export function offline(t,vault){
 const derive=(pin,salt)=>scryptSync(pin,salt,32);
 const seal=obj=>vault.encryptString(JSON.stringify(obj)).toString('base64');
 const read=()=>JSON.parse(vault.decryptString(Buffer.from(t.get('grant'),'base64')));
 return {
  issue(grant,pin,pairing){
   scope(grant);check(vault.isEncryptionAvailable()&&/^\d{8,16}$/.test(pin));
   const salt=randomBytes(16).toString('hex');
   t.set('grant',seal({grant,salt,device:t.get('device'),pairing,proof:derive(pin,salt).toString('hex')}));
   t.set('attempts',0);
  },
  unlock(pin,now=Date.now()){
   check(Number(t.get('attempts'))<5&&/^\d{8,16}$/.test(pin),'Online renewal required');
   const g=read();t.set('attempts',1+Number(t.get('attempts')));
   check(timingSafeEqual(derive(pin,g.salt),Buffer.from(g.proof,'hex'))&&g.device===t.get('device'));
   scope(g.grant);
   check(g.grant.issued<=now&&now<g.grant.until&&now>=Number(t.get('last')||0)&&g.grant.until-g.grant.issued<=28800000,'Online renewal required');
   t.set('attempts',0);return g;
  }
 };
}

