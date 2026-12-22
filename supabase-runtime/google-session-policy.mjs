// Policy building block ONLY. Not wired to any production authorization.
// All inputs except mode/app must come from trusted server verifiers or database
// lookups, never browser claims. No AAL inflation and no membership grants.
const apps=new Set(['pos','pbos']);
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const noncePattern=/^[a-f0-9]{64}$/;
const subjectPattern=/^[0-9]{1,64}$/;
const validTime=x=>Number.isSafeInteger(x)&&x>0;
const issuer='https://dmazzhiyljwxwthkzsuv.supabase.co/auth/v1';
const clientId='493884122884-qct9k9017v9oo6nc728bl7bivinpepoh.apps.googleusercontent.com';
export function buildGoogleSessionBinding({app,session,google,identity,challenge,now}={}){
 // google MUST be the output of a Google signature-verifying library, never a decoded JWT.
 // session MUST be independently verified online and database session lookup.
 // challenge MUST be server-issued, browser-bound, unconsumed and atomically consumed
 // in the same transaction as saving the returned binding. No caller-supplied challenge.
 if(!apps.has(app)||!validTime(now)||!session||!google||!identity||!challenge)return null;
 if(session.iss!==issuer||session.role!=='authenticated'||session.is_anonymous!==false||
    !uuid.test(session.sub??'')||!uuid.test(session.session_id??'')||
    !['aal1','aal2'].includes(session.aal)||!validTime(session.exp)||session.exp<=now||
    !validTime(session.createdAt)||session.createdAt>now||session.revoked!==false)return null;
 if(challenge.app!==app||challenge.consumed!==false||!noncePattern.test(challenge.nonce??'')||
    !validTime(challenge.issuedAt)||!validTime(challenge.expiresAt)||
    challenge.issuedAt>now||challenge.expiresAt<=now||challenge.expiresAt-challenge.issuedAt>300||
    session.createdAt<challenge.issuedAt)return null;
 if(!['https://accounts.google.com','accounts.google.com'].includes(google.iss)||
    google.aud!==clientId||(google.azp!==undefined&&google.azp!==clientId)||
    google.email_verified!==true||!subjectPattern.test(google.sub??'')||
    google.nonce!==challenge.nonce||!validTime(google.iat)||!validTime(google.exp)||
    google.iat<challenge.issuedAt||google.iat>now+30||google.exp<=now)return null;
 if(identity.provider!=='google'||identity.userId!==session.sub||identity.subject!==google.sub)return null;
 return Object.freeze({app,userId:session.sub,sessionId:session.session_id,googleSubject:google.sub,
   verifiedAt:now,expiresAt:Math.min(google.exp,now+3600)});
}
export function permitsDormantOwnerMfa({app,mode,session,membership,binding,now}={}){
 // Only the existing owner role is covered by this first policy component.
 // Current staff/manager rules remain unchanged until individually reviewed.
 if(mode!=='google_optional'||!apps.has(app)||!validTime(now)||!session||!membership||!binding)return false;
 return session.iss===issuer&&session.role==='authenticated'&&session.is_anonymous===false&&
   session.revoked===false&&['aal1','aal2'].includes(session.aal)&&
   uuid.test(session.sub??'')&&uuid.test(session.session_id??'')&&validTime(session.exp)&&session.exp>now&&
   membership.status==='active'&&membership.role==='OWNER'&&membership.userId===session.sub&&
   membership.organizationId==='paanagam'&&membership.outletId==='branch_valayapatty'&&
   binding.app===app&&binding.userId===session.sub&&binding.sessionId===session.session_id&&
   subjectPattern.test(binding.googleSubject??'')&&validTime(binding.verifiedAt)&&binding.verifiedAt<=now&&
   validTime(binding.expiresAt)&&binding.expiresAt>now&&binding.expiresAt-binding.verifiedAt<=3600;
}
