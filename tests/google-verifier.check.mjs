import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {generateKeyPairSync,sign} from 'node:crypto';
import {clientId} from '../supabase-runtime/google-proof-exchange.mjs';
import {googleOwnerPolicy} from '../supabase-runtime/server.mjs';
const {OAuth2Client}=createRequire(new URL('../supabase-runtime/package.json',import.meta.url))('google-auth-library');
test('pinned OAuth2Client verifies local signed ID tokens with a synthetic Google certificate response',async()=>{
 const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const client=new OAuth2Client(clientId);
 client.getFederatedSignonCertsAsync=async()=>({certs:{fixture:publicKey.export({format:'pem',type:'spki'})}});
 const now=Math.floor(Date.now()/1000);
 const encode=data=>Buffer.from(JSON.stringify(data)).toString('base64url');
 function issue(overrides={}){
  const header=encode({alg:'RS256',kid:'fixture'});
  const data=encode({aud:clientId,iss:'https://accounts.google.com',iat:now,exp:now+600,sub:'123',...overrides});
  const body=header+'.'+data;
  return body+'.'+sign('RSA-SHA256',Buffer.from(body),privateKey).toString('base64url');
 }
 const verify=idToken=>client.verifyIdToken({idToken,audience:clientId});
 assert.equal((await verify(issue())).getPayload().sub,'123');
 for(const bad of [issue({aud:'foreign'}),issue({iss:'foreign'}),issue({iat:now-1000,exp:now-500}),issue().slice(0,-6)+'AAAAAA']){
  await assert.rejects(verify(bad));
 }
});
test('required rollback retains the normal MFA path and invalid configuration fails closed',()=>{
 const env={RENDER:'true',POS_EXPRESS_CANDIDATE:'1',POS_GOOGLE_OWNER_ORIGIN:'https://paanagam-pos-supabase-candidate.onrender.com'};
 assert.equal(googleOwnerPolicy(env),false);
 env.POS_OWNER_AUTH_POLICY='google_only';
 assert.equal(googleOwnerPolicy(env),true);
 for(const patch of [{RENDER:'false'},{POS_OWNER_AUTH_POLICY:'optional'},{POS_GOOGLE_OWNER_ORIGIN:'https://other.invalid'}])
  assert.throws(()=>googleOwnerPolicy({...env,...patch}));
 assert.equal(googleOwnerPolicy({...env,POS_OWNER_AUTH_POLICY:'required'}),false);
});
