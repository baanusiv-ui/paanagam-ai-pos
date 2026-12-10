export function sharedRehearsalEnabled(env:{NODE_ENV?:string;FIRESTORE_EMULATOR_HOST?:string;POS_SHARED_REHEARSAL_ENABLED?:string}){
 return env.NODE_ENV!=='production'&&!!env.FIRESTORE_EMULATOR_HOST&&env.POS_SHARED_REHEARSAL_ENABLED==='true';
}
export function assertRehearsalSession(claims:{kind:string;scopes:string[];sub:string;branchId:string;role:string}|undefined,branchId:string){
 if(!claims||claims.kind!=='SCOPED_SESSION'||!claims.scopes.includes('pos:human')||!claims.sub||!branchId||branchId==='ALL'||claims.branchId!==branchId)throw Error('Verified human staff session and assigned outlet required.');
 return claims;
}
