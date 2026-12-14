export function sharedRehearsalEnabled(env:{NODE_ENV?:string;FIRESTORE_EMULATOR_HOST?:string;POS_SHARED_REHEARSAL_ENABLED?:string}){
 return env.NODE_ENV!=='production'&&/^(127\.0\.0\.1|localhost):[1-9]\d{0,4}$/.test(env.FIRESTORE_EMULATOR_HOST??'')&&env.POS_SHARED_REHEARSAL_ENABLED==='true';
}
export function assertRehearsalSession(claims:{kind:string;scopes:string[];sub:string;branchId:string;role:string}|undefined,branchId:string){
 if(!claims||claims.kind!=='SCOPED_SESSION'||!claims.scopes.includes('pos:human')||!claims.sub||!branchId||branchId==='ALL'||claims.branchId!==branchId)throw Error('Verified human staff session and assigned outlet required.');
 return claims;
}

// Posting targets already have a durable server identity. A refresh must not invent a new command ID.
export function approvedPostingKey(kind:'receipt'|'audit',recordId:unknown){
 if(typeof recordId!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(recordId))throw Error('Invalid approved posting record.');
 return 'post-'+kind+'-'+recordId;
}
