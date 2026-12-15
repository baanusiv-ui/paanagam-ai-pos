// Read-only Firebase dependency inventory. Emits paths and line numbers, never source values.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
const root=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim();
const git=(args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:64*1024*1024});
const revision=git(['rev-parse','HEAD']).trim();
const files=git(['ls-tree','-r','--name-only','-z',revision]).split('\0').filter(Boolean);
const categories={
 sdk:/\b(?:firebase-admin|firebase-tools|@firebase\/|firebase\/(?:app|auth|firestore|storage|functions|messaging|analytics|app-check))\b/i,
 auth:/\b(?:GoogleAuthProvider|onAuthStateChanged|onIdTokenChanged|verifyIdToken|signInWithPopup|signInWithRedirect|getIdToken|createCustomToken|firebaseauth\.googleapis\.com|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com)\b/i,
 firestore:/\b(?:getFirestore|initializeFirestore|Firestore|firestore\.googleapis\.com|firebaserules\.googleapis\.com|runTransaction|onSnapshot|writeBatch|FieldValue|serverTimestamp)\b/i,
 services:/\b(?:FirebaseStorage|firebase\/storage|firebase\/messaging|firebase\/functions|firebase\/app-check|getStorage|getMessaging|getFunctions)\b/i,
 config:/\b(?:FIREBASE_[A-Z_]+|FIRESTORE_[A-Z_]+|VITE_FIREBASE_[A-Z_]+|GOOGLE_APPLICATION_CREDENTIALS|firebase-applet-config|firebase-blueprint|firebase\.json|firestore\.rules|firebaseapp\.com|firebaseio\.com)\b/i
};
const hits=[],unscanned=[];
for(const path of files){
 if(/(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/.test(path)){
  hits.push({path,scope:'lockfile',matches:{review:[]}});continue;
 }
 if(!/\.(?:[cm]?[jt]sx?|json|ya?ml|md|rules|sql|py|sh|ps1|toml|html|prisma|txt)$|(?:^|\/)(?:Dockerfile|\.firebaserc|\.env[^/]*)$/i.test(path))continue;
 const matches={};
 let content;
 try{content=git(['show',revision+':'+path]);}catch{unscanned.push(path);continue;}
 for(const [i,line] of content.split(/\r?\n/).entries()){
  for(const [kind,re] of Object.entries(categories)){
   if(re.test(line))(matches[kind]??=[]).push(i+1);
  }
 }
 if(Object.keys(matches).length)hits.push({path,scope: /(?:^|\/)(?:\.backups|tests|__tests__|docs|scripts|\.github)(?:\/|$)|\.(?:test|spec|check)\./.test(path)?'support-or-archive':'application-or-config',matches});
}
console.log(JSON.stringify({revision,trackedFiles:files.length,matchedFiles:hits.length,unscanned,hits},null,2));
if(unscanned.length)process.exitCode=1;
