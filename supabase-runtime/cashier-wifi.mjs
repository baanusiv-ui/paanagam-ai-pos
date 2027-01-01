import {createPublicKey,verify} from 'node:crypto';
function ec(raw){
 if(typeof raw!=='string'||!/^[-_A-Za-z0-9]{122}$/.test(raw))throw Error('Bad key');
 const pub=createPublicKey({key:Buffer.from(raw,'base64url'),type:'spki',format:'der'});
 if(pub.asymmetricKeyDetails?.namedCurve!=='prime256v1'||pub.export({type:'spki',format:'der'}).toString('base64url')!==raw)throw Error('Bad key');
 return pub;
}
function valid(key,msg,sig){
 return typeof sig==='string'&&/^[-_A-Za-z0-9]{80,110}$/.test(sig)&&verify('sha256',Buffer.from(msg),ec(key),Buffer.from(sig,'base64url'));
}
// Android checks the active Wi-Fi connection locally. Only an approved phone's
// original fingerprint key can authorize its dedicated unlocked-device key.
export function verifyCafe(b,nonce){
 try{
  if(b.location!==undefined||b.wifiKey===b.key||typeof b.router!=='string'||!/^[-_A-Za-z0-9]{43}$/.test(b.router)||
    typeof b.action!=='string'||!b.action.length||b.action.length>5500||
    !['menu','cash','upi','open','close','check'].includes(JSON.parse(b.action).op))return false;
  const binding='Paanagam Cafe:'+b.router+':'+b.wifiKey;
  return valid(b.key,'cashier-wifi-enroll-v1:'+binding,b.grant)&&
    valid(b.wifiKey,'cashier-wifi-bill-v1:'+nonce+':'+binding+':'+b.action,b.signature);
 }catch{return false}
}

export function verifyHint(b,nonce){
 try{
  if(typeof b.action!=='string'||b.action.length>512||JSON.parse(b.action)?.op!=='gpayHint'||b.wifiKey===b.key||
   typeof b.router!=='string'||!/^[-_A-Za-z0-9]{43}$/.test(b.router))return false;
  const binding='Paanagam Cafe:'+b.router+':'+b.wifiKey;
  return valid(b.key,'cashier-wifi-enroll-v1:'+binding,b.grant)&&
   valid(b.wifiKey,'cashier-gpay-hint-v1:'+nonce+':'+binding+':'+b.action,b.signature);
 }catch{return false}
}
