import {authorizeAdmin} from '../supabase-runtime/admin-grant.mjs';
import {handleAdmin} from '../supabase-runtime/owner-admin.mjs';
import {randomUUID} from 'node:crypto';
// Dedicated disposable PostgreSQL fixture. No hosted project credentials.
import {cashierCommand} from '../src/services/expressCandidate.ts';
import {handleFinanceRequest} from '../src/services/ownerFinance.ts';
import {reconcileInventoryBaseline} from '../src/services/posInventoryBaseline.ts';
import {createGoogleOwnerAuthorization} from '../supabase-runtime/google-owner-authorization.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomBytes,createHmac,createHash} from 'node:crypto';
import pg from '../supabase-runtime/node_modules/pg/lib/index.js';
import {createGoogleOwnerStore} from '../supabase-runtime/google-owner-store.mjs';
import {createGoogleChallenge} from '../supabase-runtime/google-proof-exchange.mjs';
const app='pos',other=app==='pos'?'pbos':'pos',role='paanagam_'+app+'_runtime';
const uid='11111111-1111-4111-8111-111111111111',sid='22222222-2222-4222-8222-222222222222',subject='123456789012345678901';
const stamp=()=>Math.floor(Date.now()/1000);
test('real PostgreSQL Google broker: scoped grants, atomic replay denial and current membership',{timeout:30000},async()=>{
 const local=process.env.GOOGLE_FIXTURE_PORT;
 if(!local)assert.equal(process.env.GITHUB_ACTIONS,'true');
 assert.equal(process.env.GOOGLE_BROKER_PG_FIXTURE,'1');
 const pool=new pg.Pool({host:'127.0.0.1',port:local?Number(local):54331,database:'google_broker_fixture',user:'postgres',password:local?process.env.GOOGLE_FIXTURE_PASSWORD:'google-broker-fixture-only',ssl:false,max:4});
 const c=await pool.connect(),a=await pool.connect(),b=await pool.connect();
 try{
  assert.equal((await c.query('select current_database() as db')).rows[0].db,'google_broker_fixture');
  await c.query('create role anon nologin; create role authenticated nologin; create role service_role nologin; create role paanagam_pos_runtime nologin; create role paanagam_pbos_runtime nologin; create schema auth; revoke all on schema auth from public; create schema extensions; create extension pgcrypto with schema extensions');
  await c.query("create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,is_anonymous boolean,banned_until timestamptz); create table auth.sessions(id uuid primary key,user_id uuid references auth.users(id),created_at timestamptz,not_after timestamptz,aal text); create table auth.identities(user_id uuid references auth.users(id),provider text,provider_id text,identity_data jsonb);");
  await c.query('create schema '+app+'; revoke all on schema '+app+' from public; grant usage on schema '+app+' to '+role+'; create table '+app+'.owner_broker_key(singleton boolean primary key default true,material bytea not null); create table '+app+'.auth_memberships(user_id uuid,organization_id text,outlet_id text,role text,status text)');
  const key=randomBytes(32);
  await c.query('insert into '+app+'.owner_broker_key(material) values ($1)',[key]);
  await c.query("insert into auth.users values($1,'paanagamvpt@gmail.com',now(),null,false,null)",[uid]);
  await c.query("insert into auth.sessions values($1,$2,now(),null,'aal1')",[sid,uid]);
  await c.query("insert into auth.identities values($1,'google',$2,jsonb_build_object('sub',$2::text,'email','paanagamvpt@gmail.com','email_verified',true))",[uid,subject]);
  await c.query("insert into "+app+".auth_memberships values($1,'paanagam','branch_valayapatty','OWNER','active')",[uid]);
  await c.query('create table pos.checkout_candidate_documents(organization_id text,outlet_id text,collection_path text,document_id text,body jsonb,updated_at timestamptz default now(),primary key(organization_id,outlet_id,collection_path,document_id)); grant select,insert,update on pos.checkout_candidate_documents to paanagam_pos_runtime');
  for(const file of ['finance','inventory_import'])
   await c.query(readFileSync(new URL('../supabase-runtime/'+file+'.sql',import.meta.url),'utf8'));
  await c.query(readFileSync(new URL('../supabase/operations-proposals/google-owner-broker.sql',import.meta.url),'utf8'));
  const digest=createHash('sha256').update('paanagamvpt@gmail.com').digest('hex');
  await c.query('insert into pos_google.approved_owner values($1,$2,$3)',[uid,subject,digest]);
  assert.equal((await c.query('select pos_google.ready() as ready')).rows[0].ready,false);
  await assert.rejects(c.query('insert into pos_google.approved_owner values(gen_random_uuid(),$1,$2)',['444','0'.repeat(64)]),{code:'23514'});
  const flags=(await c.query("select relrowsecurity,relforcerowsecurity from pg_class where oid in ($1::regclass,$2::regclass)",['pos_google.google_owner_challenges_v1','pos_google.google_owner_bindings_v1'])).rows;
  assert.equal(flags.length,2);assert.ok(flags.every(x=>x.relrowsecurity&&x.relforcerowsecurity));
  await a.query('set role '+role);await b.query('set role '+role);
  const claims={iss:'https://dmazzhiyljwxwthkzsuv.supabase.co/auth/v1',aud:'authenticated',role:'authenticated',is_anonymous:false,sub:uid,session_id:sid,aal:'aal1',exp:stamp()+600};
  const store=client=>createGoogleOwnerStore({query:(...args)=>client.query(...args),key:key.toString('hex'),verifyClaims:async()=>({data:{claims}})});
  const one=store(a),two=store(b);
  assert.equal(await one.approvedUid(subject,digest),uid);
  assert.equal(await one.approvedUid('999',digest),null);
  assert.equal(await one.approvedUid(subject,'0'.repeat(64)),null);
  await assert.rejects(a.query('select * from pos_google.approved_owner'),{code:'42501'});
  await c.query("insert into pos_google.budget values('challenge',floor(extract(epoch from clock_timestamp()))::bigint/60,29)");
  assert.equal(await one.budget('challenge'),true);
  if(await two.budget('challenge')){ // clock crossed a minute boundary
   for(let i=0;i<29;i++)assert.equal(await one.budget('challenge'),true);
   assert.equal(await two.budget('challenge'),false);
  }
  const ch=createGoogleChallenge(app,'a'.repeat(64),stamp());
  await one.issue(ch);
  // Simulate the managed Auth session created by the trusted Google token exchange.
  await c.query('update auth.sessions set created_at=now() where id=$1',[sid]);
  const args={app,id:ch.id,browserHash:ch.browserHash,now:stamp()};
  assert.equal(await one.claim({...args,browserHash:'b'.repeat(64)}),null);
  const reservations=await Promise.all([one.claim(args),two.claim(args)]);
  assert.equal(reservations.filter(Boolean).length,1);
  const reservation=reservations.find(Boolean).reservation;
  const ev=await one.loadVerifiedSession({app,accessToken:'fixture'});
  assert.equal(ev.identity.subject,subject);assert.equal(ev.session.aal,'aal1');
  assert.equal(await one.lookup(uid,sid,claims.exp),null);
  const binding={app,userId:uid,sessionId:sid,googleSubject:subject,expiresAt:stamp()+600};
  assert.equal(await one.finish({app,id:ch.id,reservation:'c'.repeat(64),binding}),false);
  assert.equal(await one.finish({app,id:ch.id,reservation,binding:{...binding,googleSubject:'999'}}),false);
  const finishes=await Promise.all([one.finish({app,id:ch.id,reservation,binding}),two.finish({app,id:ch.id,reservation,binding})]);
  assert.equal(finishes.filter(Boolean).length,1);
  assert.equal(await one.claim(args),null);assert.equal(await one.lookup(uid,sid,claims.exp),'OWNER');
  Object.assign(process.env,{RENDER:'true',POS_OWNER_AUTH_POLICY:'google_only',POS_EXPRESS_CANDIDATE:'1',PAANAGAM_SUPABASE_CANDIDATE:'1',POS_OWNER_BROKER_KEY_HEX:key.toString('hex')});
  const branch='branch_valayapatty',scope={organizationId:'paanagam',outletId:branch},authorization='Bearer a.b.c';
  const authorize=createGoogleOwnerAuthorization({mode:'google_only',requiredOwner:async()=>null,verifyClaims:async()=>({data:{claims}}),lookup:one.lookup});
  const access=await authorize({...scope,authorization});
  assert.equal(access.aal,'aal1');
  const query=(...args)=>a.query(...args);
  const run=(op,input)=>cashierCommand({connect:async()=>({query,release(){}})},access,{op,input});
  const report=op=>handleFinanceRequest({scope,authorize,query},authorization,{op});
  assert.equal((await report('list')).status,200);
  for(const op of ['create','reverse','audit','attachment'])assert.equal((await report(op)).status,403);
  const master={id:'ing_coffee_powder',name:'Coffee Powder',unit:'g',active:true};
  const manifest={state:'RECONCILED_READ_ONLY',branchId:branch,legacyWritesFrozen:true,sourceRevision:'fixture',preparedBy:'one',verifiedBy:'two',...reconcileInventoryBaseline(branch,[master],[])};
  for(const [path,id,body] of [['branches',branch,{active:true}],['ingredients',master.id,master],['posInventory',branch,manifest]])
   await c.query("insert into pos.checkout_candidate_documents values('paanagam',$1,$2,$3,$4)",[branch,path,id,body]);
  const row=['INV-1',new Date().toISOString().slice(0,10),'Test','',master.id,master.name,'5','kg','800','4000','CREDIT',''];
  const draft={ingredients:[],purchases:[row]};
  const preview=await run('inventoryImport',{draft});
  assert.ok(preview.token,preview.error);
  const confirm=preview.token;
  assert.ok((await run('inventoryImport',{draft:{...draft,purchases:[['INV-2',...row.slice(1)]]},confirm})).error);
  await c.query("update auth.sessions set created_at=now()-interval '6 minutes'");
  await assert.rejects(run('inventoryImport',{draft,confirm}),/Recent Google verification required/);
  // Install the exact atomic purchase candidate SQL, then prove the existing live owner session
  // can post after five minutes even when paanagam_pos_runtime has NO direct INSERT/UPDATE on the table.
  await c.query(readFileSync(new URL('../docs/sql/pos-purchase-atomic-backend-candidate.sql',import.meta.url),'utf8'));
  await c.query('revoke insert,update on pos.checkout_candidate_documents from paanagam_pos_runtime');
  const posted=await run('inventoryImport',{draft,confirm});
  await c.query('grant insert,update on pos.checkout_candidate_documents to paanagam_pos_runtime');
  await c.query("update auth.sessions set created_at=now()");
  assert.ok(posted.posted,posted.error);
  assert.ok((await run('inventoryImport',{draft,confirm})).error);
  assert.ok((await run('inventoryImport',{draft})).error);
  const stock=await run('stock');
  assert.equal(stock.receipts.length,1);
  assert.equal(stock.purchaseFinance.length,1);
  assert.equal((await run('movements')).length,1);
  assert.equal((await c.query('select * from pos_google.purchase_evidence')).rowCount,1);
  await assert.rejects(a.query('delete from pos_google.purchase_evidence'),{code:'42501'});
  await assert.rejects(c.query('update pos_google.purchase_evidence set audit=null'),/immutable/);

  // Exercise all three candidate SQL scripts in this disposable PostgreSQL fixture.
  for(const file of ['pos-disabled-product-create-candidate','pos-ingredient-registration-candidate','pos-bom-draft-save-candidate','pos-bom-version-review-candidate','pos-classified-ingredient-registration-candidate','pos-counted-ingredient-registration-candidate','pos-metric-ingredient-registration-candidate','pos-approved-semi-bom-candidate','pos-premix-config-candidate'])
   await c.query(readFileSync(new URL('../docs/sql/'+file+'.sql',import.meta.url),'utf8'));
  const masterRuntime={scope,googleHttp:{},authorize,query,pool:{connect:async()=>({query,release(){}})}};
  // Consolidated draft snapshot is read-only and uses the same verified owner grant.
  const draftSnapshot={status:'ok',revision:'fixture',tabs:{Products:[['fixture']]}};
  const draftCache={get:()=>draftSnapshot};
  const readDraft=await handleAdmin(masterRuntime,authorization,{op:'recipeDraftSnapshot'},draftCache);
  assert.equal(readDraft.status,200);
  assert.deepEqual(readDraft.result,draftSnapshot);
  assert.equal((await handleAdmin(masterRuntime,authorization,{op:'recipeDraftSnapshot'})).result.status,'disabled');
  assert.equal((await handleAdmin(masterRuntime,authorization,{op:'recipeDraftSnapshot',input:{fileId:'other'}},draftCache)).status,403);
  assert.equal((await handleAdmin({...masterRuntime,authorize:async()=>({ok:false})},authorization,{op:'recipeDraftSnapshot'},draftCache)).status,403);
  assert.equal((await handleAdmin({...masterRuntime,authorize:async()=>({ok:true,role:'OWNER',organizationId:'paanagam',outletId:branch})},authorization,{op:'recipeDraftSnapshot'},draftCache)).status,403);
  const masterCall=async(op,input)=>{
   const response=await handleAdmin(masterRuntime,authorization,{op,input});
   assert.equal(response.status,200,op);return response.result;
  };
  const product={id:'prod_fixture_draft',name:'Fixture draft drink',tamilName:'',category:'Coffee',pricePaise:2000,department:'BEVERAGE',taxRatePercent:0,taxInclusive:false,allergens:[],isVeg:true,packagingCostPaise:0};
  const ingredient={id:'ing_fixture_draft',name:'Fixture draft herb',unit:'g',category:'Raw materials',reorderLevel:10,perishable:true,shelfLifeDays:3};
  const draftBom={productId:product.id,version:1,yieldPortions:1,lines:[{ingredientId:ingredient.id,quantity:2,unit:'g'}]};
  const flagsForMasters=['POS_MASTER_PRODUCT_CREATE_APPROVED','POS_MASTER_INGREDIENT_CREATE_APPROVED','POS_MASTER_BOM_DRAFT_APPROVED','POS_MASTER_BOM_VERSION_REVIEW_APPROVED','POS_MASTER_CLASSIFIED_INGREDIENT_APPROVED','POS_MASTER_COUNTED_SEMI_FINISHED_APPROVED','POS_MASTER_METRIC_SEMI_FINISHED_APPROVED','POS_PREMIX_CONFIG_APPROVED','POS_PREMIX_FIFO_PREVIEW'];
  const oldFlags=flagsForMasters.map(k=>process.env[k]);
  const inventorySnapshot=async()=> (await c.query("select body from pos.checkout_candidate_documents where collection_path='posInventory' and document_id=$1",[branch])).rows[0].body;
  const transactionSnapshot=async()=> (await c.query("select collection_path,document_id,body from pos.checkout_candidate_documents where collection_path in ('bomRecipes','shifts','posProcurement','posInventory/branch_valayapatty/lots','posInventory/branch_valayapatty/movements','posInventory/branch_valayapatty/journals','posInventory/branch_valayapatty/purchaseReceipts','posInventory/branch_valayapatty/sales') order by collection_path,document_id")).rows;
  try{
   for(const k of flagsForMasters)delete process.env[k];
   assert.equal((await masterCall('reviewDisabledProducts',{items:[product]})).status,'not_configured');
   assert.equal((await masterCall('reviewIngredientRegistration',{items:[ingredient]})).status,'not_configured');
   assert.equal((await masterCall('reviewBomDrafts',{drafts:[draftBom]})).status,'not_configured');
   for(const k of flagsForMasters)process.env[k]='1';
   const beforeManifest=await inventorySnapshot(),beforeTransactions=await transactionSnapshot();
   const reviewProduct=await masterCall('reviewDisabledProducts',{items:[product]});
   assert.equal(reviewProduct.status,'review');
   const productCommit={items:reviewProduct.items,requestId:reviewProduct.requestId,token:reviewProduct.token};
   await assert.rejects(masterCall('saveDisabledProducts',{...productCommit,items:[{...product,pricePaise:2100}]}));
   assert.equal((await masterCall('saveDisabledProducts',productCommit)).status,'saved');
   assert.equal((await masterCall('saveDisabledProducts',productCommit)).status,'already_saved');
   await assert.rejects(masterCall('reviewDisabledProducts',{items:[{...product,id:'prod_other_fixture'}]}));
   const savedProduct=(await c.query("select body from pos.checkout_candidate_documents where collection_path='products' and document_id=$1",[product.id])).rows[0].body;
   assert.equal(savedProduct.available,false);assert.equal(savedProduct.pricePaise,2000);
   assert.equal(savedProduct.recipeId,undefined);
   const reviewIngredient=await masterCall('reviewIngredientRegistration',{items:[ingredient]});
   assert.equal(reviewIngredient.status,'review');
   await assert.rejects(masterCall('saveIngredientRegistration',{items:[{...ingredient,reorderLevel:11}],token:reviewIngredient.token}));
   assert.equal((await masterCall('saveIngredientRegistration',{items:reviewIngredient.items,token:reviewIngredient.token})).status,'saved');
   await assert.rejects(masterCall('reviewIngredientRegistration',{items:[ingredient]}));
   const afterManifest=await inventorySnapshot();
   assert.notEqual(afterManifest.digest,beforeManifest.digest);
   assert.deepEqual({...afterManifest,digest:beforeManifest.digest},beforeManifest);
   const actualMaster=(await c.query("select body from pos.checkout_candidate_documents where collection_path='ingredients' order by document_id")).rows.map(r=>r.body);
   const actualLots=(await c.query("select body from pos.checkout_candidate_documents where collection_path='posInventory/branch_valayapatty/lots'")).rows.map(r=>r.body);
   assert.equal(reconcileInventoryBaseline(branch,actualMaster,actualLots).digest,afterManifest.digest);
   const savedIngredient=actualMaster.find(i=>i.id===ingredient.id);
   assert.equal(savedIngredient.costStatus,'UNCOSTED');assert.equal(savedIngredient.shelfLifeDays,3);
   const reviewBom=await masterCall('reviewBomDrafts',{drafts:[draftBom]});
   assert.equal(reviewBom.status,'review');
   const bomCommit={drafts:reviewBom.drafts,requestId:reviewBom.requestId,token:reviewBom.token};
   await assert.rejects(masterCall('saveBomDrafts',{...bomCommit,drafts:[{...draftBom,yieldPortions:2}]}));
   assert.equal((await masterCall('saveBomDrafts',bomCommit)).status,'saved');
   assert.equal((await masterCall('saveBomDrafts',bomCommit)).status,'already_saved');
   const stored=(await c.query('select draft from pos_google.bom_draft_versions_v1')).rows;
   assert.deepEqual(stored,[{draft:draftBom}]);
   const readVersion={productId:product.id,version:1,decision:'READ'};
   const pending=await masterCall('bomVersionReview',readVersion);
   assert.equal(pending.decision,'PENDING');
   assert.deepEqual(pending.draft,draftBom);
   const approve={...readVersion,decision:'APPROVE',expectedReview:pending.reviewId,requestNonce:'a'.repeat(32)};
   assert.equal((await masterCall('bomVersionReview',approve)).status,'recorded');
   assert.equal((await masterCall('bomVersionReview',approve)).status,'already_recorded');
   const approved=await masterCall('bomVersionReview',readVersion);
   assert.equal(approved.decision,'APPROVE');
   await assert.rejects(masterCall('bomVersionReview',{...approve,requestNonce:'b'.repeat(32)}));
   assert.equal((await masterCall('bomVersionReview',{...readVersion,decision:'REVOKE',expectedReview:approved.reviewId,requestNonce:'c'.repeat(32)})).status,'recorded');
   assert.equal((await masterCall('bomVersionReview',readVersion)).decision,'REVOKE');
   await assert.rejects(a.query('select * from pos_google.bom_review_events_v1'),{code:'42501'});

   const packaging={...ingredient,id:'ing_fixture_cup',name:'Fixture cup',unit:'nos',category:'Packaging',perishable:false,shelfLifeDays:null};
   const premix={...ingredient,id:'ing_fixture_premix',name:'Fixture premix',category:'Premix',perishable:false,shelfLifeDays:null};
   delete process.env.POS_MASTER_CLASSIFIED_INGREDIENT_APPROVED;
   assert.equal((await masterCall('reviewIngredientRegistration',{items:[packaging,premix]})).status,'not_configured');
   process.env.POS_MASTER_CLASSIFIED_INGREDIENT_APPROVED='1';
   await assert.rejects(masterCall('reviewIngredientRegistration',{items:[{...packaging,unit:'g'}]}));
   const liquid={...premix,id:'ing_fixture_liquid',name:'Fixture decoction',unit:'ml'};
   delete process.env.POS_MASTER_METRIC_SEMI_FINISHED_APPROVED;
   assert.equal((await masterCall('reviewIngredientRegistration',{items:[liquid]})).status,'not_configured');
   process.env.POS_MASTER_METRIC_SEMI_FINISHED_APPROVED='1';
   const counted={...premix,id:'ing_fixture_counted',name:'Fixture counted output',unit:'nos'};
   assert.equal((await masterCall('reviewIngredientRegistration',{items:[counted]})).status,'review');
   await assert.rejects(masterCall('reviewIngredientRegistration',{items:[{...counted,reorderLevel:1.5}]}));
   const typed=await masterCall('reviewIngredientRegistration',{items:[packaging,premix,counted,liquid]});
   assert.equal(typed.added[0].defaultClassification,'PACKAGING');
   assert.equal(typed.added[1].defaultClassification,'SEMI_FINISHED');
   assert.equal(typed.added[1].active,false);
   assert.equal(typed.added[2].unit,'nos');assert.equal(typed.added[2].active,false);assert.equal(typed.added[2].defaultClassification,'SEMI_FINISHED');
   assert.equal((await masterCall('saveIngredientRegistration',{items:typed.items,token:typed.token})).status,'saved');
   const config={outputId:liquid.id,version:1,unit:'ml',batchSizeQty:800,expectedYieldQty:800,shelfLifeDays:1,lines:[{ingredientId:ingredient.id,quantity:250,unit:'g'}]};
   assert.equal((await masterCall('savePremixConfig',config)).status,'saved');
   await assert.rejects(masterCall('savePremixConfig',config));
   {
   const register=await masterCall('premixRegister',null);
   assert.equal(register.postingEnabled,false);
   assert.deepEqual(register.drafts.find(d=>d.outputId===liquid.id),config);
   const estimate=await masterCall('savedPremixPreview',{outputId:liquid.id,version:1,actualYieldQty:800,yieldUnit:'ml'});
   assert.equal(estimate.diagnosticOnly,true);
   assert.equal(estimate.batchCostPaise,null);
   const reviewKey={productId:liquid.id,version:1};
   const readVersion=()=>masterCall('bomVersionReview',{...reviewKey,decision:'READ'});
   const pending=await readVersion();
   assert.equal(pending.draft.expectedYieldQty,800);
   await masterCall('bomVersionReview',{...reviewKey,decision:'APPROVE',expectedReview:pending.reviewId,requestNonce:'a'.repeat(32)});
   assert.equal((await readVersion()).decision,'APPROVE');
   }
   const typedMaster=(await c.query("select body from pos.checkout_candidate_documents where collection_path='ingredients' order by document_id")).rows.map(r=>r.body);
   assert.equal(typedMaster.find(i=>i.id===packaging.id).defaultClassification,'PACKAGING');
   assert.equal(typedMaster.find(i=>i.id===premix.id).active,false);
   assert.equal(typedMaster.find(i=>i.id===counted.id).active,false);assert.equal(typedMaster.find(i=>i.id===counted.id).storageUnit,'nos');
   assert.equal(reconcileInventoryBaseline(branch,typedMaster,actualLots).digest,(await inventorySnapshot()).digest);
   assert.deepEqual({...await inventorySnapshot(),digest:beforeManifest.digest},beforeManifest);
   assert.deepEqual(await transactionSnapshot(),beforeTransactions);
   for(const table of ['product_create_evidence_v1','bom_draft_versions_v1'])
    await assert.rejects(a.query('select * from pos_google.'+table),{code:'42501'});
   const functions=['create_disabled_products_v1','register_ingredients_v1','register_classified_ingredients_v2','register_classified_ingredients_v4','save_premix_config_v1','save_bom_drafts_v1'];
   for(const fn of functions){
    const proofArgs=[uid,sid,stamp()+20,'{}',Buffer.alloc(32)];
    await assert.rejects(a.query('select pos_google.'+fn+'($1,$2,$3,$4,$5)',proofArgs),/Invalid .* proof/);
    for(const deniedRole of ['anon','authenticated','service_role','paanagam_pbos_runtime']){
     await c.query('set role '+deniedRole);
     try{await assert.rejects(c.query('select pos_google.'+fn+'($1,$2,$3,$4,$5)',proofArgs),{code:'42501'});}
     finally{await c.query('reset role');}
    }
   }
  }finally{
   flagsForMasters.forEach((k,i)=>{if(oldFlags[i]===undefined)delete process.env[k];else process.env[k]=oldFlags[i];});
  }


  await assert.rejects(a.query('select * from pos_google.google_owner_bindings_v1'),{code:'42501'});
  await assert.rejects(a.query('select * from auth.users'),{code:'42501'});
  await assert.rejects(a.query('select * from '+app+'.owner_broker_key'),{code:'42501'});
  const deadline=stamp()+20;
  const wrongAppProof=createHmac('sha256',key).update(['google-lookup-v1',other,uid,sid,deadline].join(':')).digest();
  assert.equal((await a.query('select pos_google.verify_google_owner_v1($1,$2,$3,$4) as role',[uid,sid,deadline,wrongAppProof])).rows[0].role,null);
  for(const deniedRole of ['anon','authenticated','service_role','paanagam_'+other+'_runtime']){
   await c.query('set role '+deniedRole);
   try{await assert.rejects(c.query('select pos_google.verify_google_owner_v1($1,$2,$3,$4)',[uid,sid,deadline,wrongAppProof]),{code:'42501'});}
   finally{await c.query('reset role');}
  }
  // Exercise AAL2 on the same previously Google-bound session. No production identities.
  const install=file=>c.query(readFileSync(new URL('../'+file+'.sql',import.meta.url),'utf8'));
  const migration='supabase/operations-proposals/google-admin-aal2';
  await assert.rejects(install(migration),/prerequisites/);
  await c.query('rollback');
  await c.query(`alter table auth.sessions add column factor_id uuid;
   create table auth.mfa_factors(id uuid,user_id uuid,status text,factor_type text);
   create function pos.resolve_active_membership(uuid,uuid,text,text,text) returns text language sql as $$
   select m.role from pos.auth_memberships m join auth.sessions s on s.user_id=m.user_id
    where m.user_id=$1 and s.id=$2 and m.organization_id=$3 and m.outlet_id=$4 and s.aal=$5 and m.status='active' $$;`);
  await install('supabase-runtime/owner_mfa_v1');
  await install('supabase-runtime/purchasing');
  await install(migration);
  const owner=async()=>({...scope,ok:true,role:'OWNER',userId:uid,aal:'aal2'});
  const adminRuntime={scope,googleHttp:{},query,pool:{connect:async()=>({query,release(){}})},
   authorizeAdmin:req=>authorizeAdmin({owner,query,key:key.toString('hex'),verifyClaims:async()=>({data:{claims:{...claims,aal:'aal2'}}})},req)};
  const call=(op,input)=>handleAdmin(adminRuntime,authorization,{op,input});
  assert.equal((await call('session')).status,403);
  await c.query("update auth.sessions set aal='aal2',factor_id=gen_random_uuid()");
  assert.equal((await call('session')).status,403);
  await c.query("insert into auth.mfa_factors select factor_id,user_id,'verified','totp' from auth.sessions");
  assert.equal((await call('session')).status,200);
  const retired={uid,role:'CASHIER',branchId:branch,active:false};
  await c.query("insert into pos.checkout_candidate_documents values('paanagam',$1,'users',$2,$3)",[branch,uid,retired]);
  const doAdmin=async(op,input)=>{
   const response=await call(op,input);assert.equal(response.status,200,op);return response.result;
  };
  assert.ok(await doAdmin('catalogue'));
  assert.ok(await doAdmin('billingMenu'));
  assert.equal((await doAdmin('movements')).length,1);
  const display={expectedVersion:0,rows:3,columns:4,hiddenProductIds:[],orderedProductIds:[],categories:{}};
  assert.equal((await doAdmin('saveMenuDisplay',display)).version,1);
  await assert.rejects(doAdmin('saveMenuDisplay',display));
  await assert.rejects(doAdmin('editCatalogue',{id:'unknown',expectedVersion:1,pricePaise:1700,tracking:'FIFO'}));
  const before=await doAdmin('stock');
  await doAdmin('purchase',{op:'supplier',revision:before.revision,name:'Second supplier',phone:'',creditDays:0,gstin:''});
  assert.ok((await doAdmin('stock')).suppliers.some(s=>s.name==='Second supplier'));
  const addition={ingredients:[['','Ginger','g','NEW','','']],purchases:[]};
  const check=await doAdmin('inventoryImport',{draft:addition});
  assert.ok(check.token,check.error);
  assert.ok((await doAdmin('inventoryImport',{draft:addition,confirm:check.token})).posted);
  assert.ok((await doAdmin('stock')).stock.some(i=>i.name==='Ginger'&&i.quantity===0));
  const cash=(op,input)=>doAdmin('finance',{op,input});
  for(const entryType of ['OWNER_CAPITAL','DAILY'])await cash('create',{entryType,category:'RAW_MATERIALS',
   amountPaise:1000,paymentMethod:'CASH',payee:'Fixture',description:'Synthetic transaction',occurredOn:new Date().toISOString().slice(0,10),idempotencyKey:randomUUID()});
  const entries=(await cash('list')).rows;
  assert.equal(entries.length,2);
  await cash('reverse',{entryId:entries[0].id,reason:'Fixture correction',idempotencyKey:randomUUID()});
  assert.equal((await cash('list')).rows.length,3);
  assert.ok((await cash('audit')).rows.length);
  assert.deepEqual((await c.query("select body from pos.checkout_candidate_documents where collection_path='users'")).rows[0].body,retired);
  await c.query("update auth.mfa_factors set status='unverified'");
  assert.equal((await call('stock')).status,403);
  await c.query("update auth.mfa_factors set status='verified'; update pos_google.google_owner_bindings_v1 set expires_at=verified_at+1, verified_at=verified_at-10");
  await c.query("update pos_google.google_owner_bindings_v1 set expires_at=verified_at+1");
  assert.equal((await call('session')).status,403);
  await c.query("update pos_google.google_owner_bindings_v1 set expires_at=verified_at+600; update auth.sessions set aal='aal1',factor_id=null");
  // Expired raw stock uses the existing Google owner session, but never direct table write access.
  await c.query(readFileSync(new URL('../docs/sql/pos-expired-waste-candidate.sql',import.meta.url),'utf8'));
  const milk={id:'ing_fixture_expired_milk',name:'Fixture milk',unit:'ml',storageUnit:'ml',active:true,perishable:true,defaultClassification:'RAW_MATERIAL'};
  const milkLot={id:'lot_fixture_expired_milk',branchId:branch,ingredientId:milk.id,supplierId:'sup_fixture',batchCode:'EXPIRED-MILK',initialQty:1000,remainingQty:950,unitCostPaise:6.5,originalInvoiceTotalPaise:6500,remainingInvoiceValuePaise:6175,receivedAt:'2020-01-01T00:00:00Z',expiryDate:'2020-01-02',sourceType:'PURCHASE',status:'ACTIVE'};
  const freshLot={...milkLot,id:'lot_fixture_fresh_milk',batchCode:'FRESH-MILK',remainingQty:1000,remainingInvoiceValuePaise:6500,expiryDate:'2099-01-02'};
  const milkPath='posInventory/'+branch+'/lots';
  await c.query("insert into pos.checkout_candidate_documents values('paanagam',$1,'ingredients',$2,$3)",[branch,milk.id,milk]);
  for(const lot of [milkLot,freshLot])await c.query("insert into pos.checkout_candidate_documents values('paanagam',$1,$2,$3,$4)",[branch,milkPath,lot.id,lot]);
  const allMilkMasters=(await c.query("select body from pos.checkout_candidate_documents where collection_path='ingredients' order by document_id")).rows.map(r=>r.body);
  const allMilkLots=(await c.query("select body from pos.checkout_candidate_documents where collection_path=$1 order by document_id",[milkPath])).rows.map(r=>r.body);
  const milkManifest={...await inventorySnapshot(),...reconcileInventoryBaseline(branch,allMilkMasters,allMilkLots)};
  await c.query("update pos.checkout_candidate_documents set body=$2 where collection_path='posInventory' and document_id=$1",[branch,milkManifest]);
  await c.query('revoke insert,update on pos.checkout_candidate_documents from paanagam_pos_runtime');
  try{
   delete process.env.POS_EXPIRED_WASTE_ENABLED;
   const wasteList=await masterCall('expiredWasteLots');
   assert.equal(wasteList.enabled,false);assert.equal(wasteList.lots.find(l=>l.lotId===milkLot.id).quantity,950);
   assert.equal((await masterCall('reviewExpiredWaste',{lotId:milkLot.id})).status,'not_configured');
   process.env.POS_EXPIRED_WASTE_ENABLED='1';
   await assert.rejects(masterCall('reviewExpiredWaste',{lotId:freshLot.id}),/Expired lot unavailable/);
   const review=await masterCall('reviewExpiredWaste',{lotId:milkLot.id});
   assert.equal(review.quantity,950);assert.equal(review.lossPaise,6175);
   assert.equal((await c.query("select body from pos.checkout_candidate_documents where document_id=$1",[milkLot.id])).rows[0].body.remainingQty,950);
   await assert.rejects(masterCall('saveExpiredWaste',{lotId:milkLot.id,token:review.token.replace(/.$/,review.token.endsWith('a')?'b':'a')}),/review expired/);
   const saved=await masterCall('saveExpiredWaste',{lotId:milkLot.id,token:review.token});
   assert.equal(saved.quantity,950);assert.equal(saved.lossPaise,6175);
   await assert.rejects(masterCall('saveExpiredWaste',{lotId:milkLot.id,token:review.token}),/Expired lot unavailable/);
   assert.equal((await c.query("select body from pos.checkout_candidate_documents where document_id=$1",[milkLot.id])).rows[0].body.remainingQty,0);
   assert.deepEqual((await c.query("select body from pos.checkout_candidate_documents where document_id=$1",[freshLot.id])).rows[0].body,freshLot);
   const lossJournal=(await c.query("select body from pos.checkout_candidate_documents where document_id=$1",['je_'+saved.referenceId])).rows[0].body;
   assert.equal(lossJournal.totalDebitPaise,6175);assert.equal(lossJournal.totalCreditPaise,6175);
   assert.equal((await inventorySnapshot()).valuePaise,milkManifest.valuePaise-6175);
   assert.equal((await c.query("select * from pos_google.expired_waste_audit_v1 where lot_id=$1",[milkLot.id])).rowCount,1);
   await assert.rejects(a.query('select * from pos_google.expired_waste_audit_v1'),{code:'42501'});
   await assert.rejects(c.query('delete from pos_google.expired_waste_audit_v1'),/immutable/);
  }finally{delete process.env.POS_EXPIRED_WASTE_ENABLED;await c.query('grant insert,update on pos.checkout_candidate_documents to paanagam_pos_runtime');}
  // Exercise atomic partially consumed FIFO purchase amendment SQL against real PostgreSQL.
  await c.query(readFileSync(new URL('../docs/sql/pos-purchase-amendment-atomic-candidate.sql',import.meta.url),'utf8'));
  const amendRls=(await c.query("select relrowsecurity,relforcerowsecurity from pg_class where oid in ($1::regclass,$2::regclass)",['pos_google.purchase_amendment_approval_v1','pos_google.purchase_amendment_audit_v1'])).rows;
  assert.equal(amendRls.length,2);assert.ok(amendRls.every(x=>x.relrowsecurity&&x.relforcerowsecurity));
  await assert.rejects(a.query('select * from pos_google.purchase_amendment_approval_v1'),{code:'42501'});
  await assert.rejects(a.query('select * from pos_google.purchase_amendment_audit_v1'),{code:'42501'});
  const {buildPurchaseAmendmentCandidate}=await import('../src/services/purchaseAmendmentReview.ts');
  const {planPurchaseAmendment}=await import('../src/engines/purchaseAmendmentEngine.ts');
  const wIng={id:'ing_water',name:'Water',unit:'ml',storageUnit:'ml',active:true};
  const wRid='direct_'+'4'.repeat(64),wLid='lot_'+'5'.repeat(64),wNow='2026-12-25T00:00:00Z';
  const wLot={id:wLid,branchId:branch,supplierId:'sup_water',ingredientId:'ing_water',batchCode:'W1',initialQty:20000,remainingQty:19950,unitCostPaise:2.5,originalInvoiceTotalPaise:50000,remainingInvoiceValuePaise:49875,receivedAt:wNow,sourceType:'PURCHASE',status:'ACTIVE'};
  const wOldJournal={id:'je_'+wRid,branchId:branch,referenceId:wRid,totalDebitPaise:50000,totalCreditPaise:50000,lines:[{accountCode:'1200',accountName:'Inventory (FIFO Stock)',debitPaise:50000,creditPaise:0},{accountCode:'1010',accountName:'Cash',debitPaise:0,creditPaise:50000}]};
  const wReceipt={id:wRid,branchId:branch,supplierId:'sup_water',payment:'CASH',totalPaise:50000,netPaise:50000,taxPaise:0,lines:[{ingredientId:'ing_water',qty:20000,quantity:1,netPaise:50000,rate:500}],batches:[wLot],journal:wOldJournal};
  await c.query("insert into pos.checkout_candidate_documents values('paanagam',$1,'ingredients',$2,$3)",[branch,wIng.id,wIng]);
  const wMaster=(await c.query("select body from pos.checkout_candidate_documents where collection_path='ingredients' order by document_id")).rows.map(r=>r.body);
  const wPrevLots=(await c.query("select body from pos.checkout_candidate_documents where collection_path='posInventory/branch_valayapatty/lots' order by document_id")).rows.map(r=>r.body);
  const wAllLots=[...wPrevLots,wLot];
  const wManifest={state:'RECONCILED_READ_ONLY',branchId:branch,legacyWritesFrozen:true,sourceRevision:'fixture-amend',...reconcileInventoryBaseline(branch,wMaster,wAllLots)};
  const pfx='posInventory/'+branch+'/';
  await c.query("insert into pos.checkout_candidate_documents values('paanagam',$1,$2,$3,$4)",[branch,pfx+'lots',wLid,wLot]);
  await c.query("insert into pos.checkout_candidate_documents values('paanagam',$1,$2,$3,$4)",[branch,pfx+'purchaseReceipts',wRid,wReceipt]);
  await c.query("insert into pos.checkout_candidate_documents values('paanagam',$1,$2,$3,$4)",[branch,pfx+'journals',wOldJournal.id,wOldJournal]);
  await c.query("update pos.checkout_candidate_documents set body=$2 where organization_id='paanagam' and outlet_id=$1 and collection_path='posInventory' and document_id=$1",[branch,wManifest]);
  const wPlan=planPurchaseAmendment({id:'amend_w1',batch:wLot,actor:{uid,role:'OWNER',branchId:branch},now:wNow,input:{receiptId:wRid,ingredientId:'ing_water',originalQty:20000,remainingQty:19950,originalTotalPaise:50000,correctedTotalPaise:2500,reason:'Correct water can price'}});
  const wCand=buildPurchaseAmendmentCandidate({actorUid:uid,branchId:branch,account:'1010',sid,secret:key.toString('hex'),reason:'Correct water can price',receipt:wReceipt,lot:wLot,baseline:wManifest,master:wMaster,lots:wAllLots,plan:wPlan,corrected:2500,original:50000,now:wNow});
  const callAmend=async(client,dl=stamp()+25)=>{
   const prf=createHmac('sha256',key).update(['purchase-amendment-v1','pos','paanagam',branch,uid,sid,dl,wCand.payload].join(':')).digest();
   return client.query('select pos_google.confirm_purchase_amendment_v1($1,$2,$3,$4,$5) as rid',[uid,sid,dl,wCand.payload,prf]);
  };
  // Missing approval must fail and leave state unchanged.
  await assert.rejects(callAmend(a),/Independent payment evidence missing/);
  // Missing FIFO consumption evidence on partially consumed lot must fail and roll back.
  await c.query("insert into pos_google.purchase_amendment_approval_v1(receipt_id,original_paise,corrected_paise,payment,baseline_digest,evidence_reference,verified_by) values($1,50000,2500,'CASH',$2,'cash-voucher-1','independent-reviewer')",[wRid,wManifest.digest]);
  await assert.rejects(callAmend(a),/Independent FIFO consumption evidence missing/);
  // Supply verified consumption evidence (50 ml consumed, 125 paise posted COGS).
  await c.query("update pos_google.purchase_amendment_approval_v1 set remaining_qty=19950,consumed_qty=50,consumed_posted_cost_paise=125,consumption_reference='sale-fifo-ref-1' where receipt_id=$1",[wRid]);
  // Concurrent attempts: exactly one succeeds, the other is rejected cleanly with no duplicate journal/audit.
  const amendRuns=await Promise.allSettled([callAmend(a),callAmend(b)]);
  assert.equal(amendRuns.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(amendRuns.filter(r=>r.status==='rejected').length,1);
  // Idempotency: repeat attempt must be rejected.
  await assert.rejects(callAmend(a),/already recorded/);
  assert.equal((await c.query('select * from pos_google.purchase_amendment_audit_v1 where receipt_id=$1',[wRid])).rowCount,1);
  const wAfterLot=(await c.query("select body from pos.checkout_candidate_documents where collection_path=$1 and document_id=$2",[pfx+'lots',wLid])).rows[0].body;
  assert.equal(wAfterLot.remainingQty,19950);
  assert.equal(wAfterLot.remainingInvoiceValuePaise,2494);
  const wAfterManifest=(await c.query("select body from pos.checkout_candidate_documents where collection_path='posInventory' and document_id=$1",[branch])).rows[0].body;
  assert.equal(wAfterManifest.valuePaise,wManifest.valuePaise-47381);
  const wAdjJournal=(await c.query("select body from pos.checkout_candidate_documents where collection_path=$1 and document_id=$2",[pfx+'journals','je_amend_'+wRid])).rows[0].body;
  assert.equal(wAdjJournal.totalDebitPaise,47500);
  assert.equal(wAdjJournal.totalCreditPaise,47500);
  assert.equal(wAdjJournal.lines.length,3);
  // First prepared coffee release: run only against this disposable fixture DB.
  // Start with a minimal independent inventory; no hosted DB credentials or data.
  await c.query("delete from pos.checkout_candidate_documents");
  await install('docs/sql/pos-filter-coffee-release-candidate');
  await install('docs/sql/pos-filter-coffee-release-prepared-order-candidate');
  await install('docs/sql/pos-filter-coffee-prepared-overnight-candidate');
  // Last instant of the previous IST day: retains the actual date and stays within 24 h.
  const istDay=new Date(Date.now()+330*60000).toISOString().slice(0,10);
  const coffeeAt=new Date(Date.parse(istDay+'T00:00:00+05:30')-1).toISOString();
  await c.query("update auth.sessions set created_at=now() where id=$1",[sid]);
  await c.query("update pos_google.google_owner_bindings_v1 set verified_at=$1,expires_at=$2",[stamp()-1,stamp()+90]);
  const {planInitialFilterCoffeeRelease,coffeeReleaseIds:ci}=await import('../src/services/filterCoffeeRelease.ts');
  const {finishedInventoryDigest}=await import('../src/services/posInventoryBaseline.ts');
  const ciMaster=(id,name,unit)=>({id,name,unit,storageUnit:unit,active:true,defaultClassification:'RAW_MATERIAL'});
  const coffeeMasters=[ciMaster(ci.powder,'Coffee Powder','g'),ciMaster(ci.water,'Water','ml'),ciMaster(ci.milk,'Milk','ml'),ciMaster(ci.sugar,'Sugar','g')];
  const cli=(id,ingredientId,qty,rate)=>({id,ingredientId,branchId:branch,batchCode:id,supplierId:'fixture',initialQty:qty,remainingQty:qty,receivedAt:coffeeAt,unitCostPaise:rate,originalInvoiceTotalPaise:qty*rate,remainingInvoiceValuePaise:qty*rate,status:'ACTIVE',sourceType:'PURCHASE'});
  const coffeeLots=[cli('fixture_powder',ci.powder,100,80),cli('fixture_water',ci.water,500,2),cli('fixture_milk',ci.milk,700,6),cli('fixture_sugar',ci.sugar,100,5)];
  const coffeeProduct={id:ci.product,sku:'fixture',name:'Filter Coffee',category:'Coffee',productType:'RECIPE',pricePaise:2000,available:false,packagingCostPaise:0};
  const coffeeManifest={state:'RECONCILED_READ_ONLY',branchId:branch,legacyWritesFrozen:true,sourceRevision:'fixture-coffee',preparedBy:'one',verifiedBy:'two',...reconcileInventoryBaseline(branch,coffeeMasters,coffeeLots),finishedDigest:finishedInventoryDigest([])};
  for(const [path,id,body] of [['branches',branch,{active:true}],['posInventory',branch,coffeeManifest],['products',ci.product,coffeeProduct],
   ...coffeeMasters.map(m=>['ingredients',m.id,m]),...coffeeLots.map(l=>[pfx+'lots',l.id,l])])
   await c.query("insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body) values('paanagam',$1,$2,$3,$4)",[branch,path,id,body]);
  const coffeeInput={powderGrams:100,waterMl:500,actualYieldMl:320,preparedAt:coffeeAt,refrigerated:true,rawNotAlreadyDeducted:true,allOutputAccountedFor:true,preparedUnbilledCups:3,remainingDecoctionMl:260,publishWeb:true};
  const beforeCoffee=(await c.query("select collection_path,document_id,body from pos.checkout_candidate_documents order by collection_path,document_id")).rows;
  const oldCoffeeFlag=process.env.POS_FILTER_COFFEE_RELEASE_APPROVED,oldPreparedCoffeeFlag=process.env.POS_FILTER_COFFEE_PREPARED_ORDER_APPROVED;
  try{
   delete process.env.POS_FILTER_COFFEE_RELEASE_APPROVED;
   assert.equal((await masterCall('filterCoffeeReleaseStatus')).status,'not_configured');
   process.env.POS_FILTER_COFFEE_RELEASE_APPROVED='1';
   delete process.env.POS_FILTER_COFFEE_PREPARED_ORDER_APPROVED;
   assert.equal((await masterCall('reviewFilterCoffeeRelease',coffeeInput)).status,'not_configured');
   process.env.POS_FILTER_COFFEE_PREPARED_ORDER_APPROVED='1';
   assert.equal((await masterCall('filterCoffeeReleaseStatus')).status,'not_released');
   await assert.rejects(masterCall('reviewFilterCoffeeRelease',{...coffeeInput,preparedUnbilledCups:2,remainingDecoctionMl:280}));
   const coffeeReview=await masterCall('reviewFilterCoffeeRelease',coffeeInput);
   assert.equal(coffeeReview.portions,10);
   assert.deepEqual((await c.query("select collection_path,document_id,body from pos.checkout_candidate_documents order by collection_path,document_id")).rows,beforeCoffee);
   await assert.rejects(masterCall('confirmFilterCoffeeRelease',{input:coffeeInput,token:coffeeReview.token.replace(/[a-f0-9]$/,x=>x==='0'?'1':'0')}));
   const coffeePlan=planInitialFilterCoffeeRelease({ingredients:coffeeMasters,products:[coffeeProduct],recipes:[],lots:coffeeLots,finished:[],production:[],productionJournals:[],manifest:coffeeManifest},coffeeInput,{uid,role:'OWNER',branchId:branch,name:'Owner'},new Date().toISOString());
   const coffeeDeadline=stamp()+20;
   await assert.rejects(a.query('select pos_google.confirm_filter_coffee_release_v2($1,$2,$3,$4,$5)',[uid,sid,coffeeDeadline,JSON.stringify(coffeePlan),Buffer.alloc(32)]),/Invalid coffee release proof/);
   assert.deepEqual((await c.query("select collection_path,document_id,body from pos.checkout_candidate_documents order by collection_path,document_id")).rows,beforeCoffee);
   const release=await masterCall('confirmFilterCoffeeRelease',{input:coffeeInput,token:coffeeReview.token});
   assert.equal(release.status,'saved');assert.equal(release.outputMl,320);
   assert.equal((await masterCall('filterCoffeeReleaseStatus')).status,'released');
   const afterCoffee=(await c.query("select collection_path,document_id,body from pos.checkout_candidate_documents order by collection_path,document_id")).rows;
   const getCoffee=id=>afterCoffee.find(r=>r.document_id===id)?.body;
   assert.equal(getCoffee('fixture_powder').remainingQty,0);assert.equal(getCoffee('fixture_water').remainingQty,0);
   assert.equal(getCoffee('fixture_milk').remainingQty,700);assert.equal(getCoffee('fixture_sugar').remainingQty,100);
   assert.equal(getCoffee(ci.product).available,true);assert.equal(getCoffee(ci.product).pricePaise,2000);
   assert.equal(getCoffee('output-'+release.productionId).remainingQty,320);
   assert.equal(getCoffee(release.productionId).pendingPreparedCoffeeCups,3);
   assert.equal(getCoffee(release.productionId).measuredBulkMl,260);
   assert.equal(getCoffee('output-'+release.productionId).receivedAt,coffeeAt);
   assert.equal(getCoffee('output-'+release.productionId).expiresAt,new Date(Date.parse(coffeeAt)+48*3600000).toISOString());
   assert.equal(getCoffee('je_prod_'+release.productionId).totalDebitPaise,9000);
   assert.equal(getCoffee('je_prod_'+release.productionId).totalCreditPaise,9000);
   assert.equal((await c.query('select count(*)::int n from pos_google.filter_coffee_release_audit_v1')).rows[0].n,1);
   await assert.rejects(a.query('select * from pos_google.filter_coffee_release_audit_v1'),{code:'42501'});
   await assert.rejects(c.query("update pos_google.filter_coffee_release_audit_v1 set result='{}'"),/immutable/);
   await assert.rejects(masterCall('confirmFilterCoffeeRelease',{input:coffeeInput,token:coffeeReview.token}));
   assert.deepEqual((await c.query("select collection_path,document_id,body from pos.checkout_candidate_documents order by collection_path,document_id")).rows,afterCoffee);
   // Old clients must not consume a partial prepared unpaid order; the stock
   // trigger is tested in this disposable database only.
   await assert.rejects(a.query("update pos.checkout_candidate_documents set body=jsonb_set(body,'{remainingQty}','300'::jsonb) where collection_path=$1 and document_id=$2",[pfx+'lots','output-'+release.productionId]),/Bill the complete prepared Filter Coffee order/);
   assert.equal((await c.query("select body->>'remainingQty' qty from pos.checkout_candidate_documents where collection_path=$1 and document_id=$2",[pfx+'lots','output-'+release.productionId])).rows[0].qty,'320');
   // The exact complete prepared-order quantity is accepted by the guard.
   await a.query("update pos.checkout_candidate_documents set body=jsonb_set(jsonb_set(body,'{remainingQty}','260'::jsonb),'{remainingInvoiceValuePaise}','7312'::jsonb) where collection_path=$1 and document_id=$2",[pfx+'lots','output-'+release.productionId]);
   assert.equal((await c.query("select body->>'remainingQty' qty from pos.checkout_candidate_documents where collection_path=$1 and document_id=$2",[pfx+'lots','output-'+release.productionId])).rows[0].qty,'260');
   // A separate synthetic lot in this disposable fixture isolates the
   // rounding discrepancy between one 3-cup line and 1+2 cup lines.
   const splitSource={...getCoffee(release.productionId),id:'fixture_split_cost',pendingPreparedCoffeeCups:3,measuredBulkMl:18};
   const splitLot={...getCoffee('output-'+release.productionId),id:'fixture_split_lot',productionBatchId:splitSource.id,initialQty:78,remainingQty:78,unitCostPaise:2255/78,originalInvoiceTotalPaise:2255,remainingInvoiceValuePaise:2255};
   for(const [path,id,body] of [['productionBatches',splitSource.id,splitSource],[pfx+'lots',splitLot.id,splitLot]])
    await c.query("insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body) values('paanagam',$1,$2,$3,$4)",[branch,path,id,body]);
   await assert.rejects(a.query("update pos.checkout_candidate_documents set body=jsonb_set(jsonb_set(body,'{remainingQty}','18'::jsonb),'{remainingInvoiceValuePaise}','519'::jsonb) where collection_path=$1 and document_id=$2",[pfx+'lots',splitLot.id]),/Bill the complete prepared Filter Coffee order/);
   await a.query("update pos.checkout_candidate_documents set body=jsonb_set(jsonb_set(body,'{remainingQty}','18'::jsonb),'{remainingInvoiceValuePaise}','521'::jsonb) where collection_path=$1 and document_id=$2",[pfx+'lots',splitLot.id]);
   assert.equal((await c.query("select body->>'remainingInvoiceValuePaise' value from pos.checkout_candidate_documents where collection_path=$1 and document_id=$2",[pfx+'lots',splitLot.id])).rows[0].value,'521');

  }finally{if(oldCoffeeFlag===undefined)delete process.env.POS_FILTER_COFFEE_RELEASE_APPROVED;else process.env.POS_FILTER_COFFEE_RELEASE_APPROVED=oldCoffeeFlag;if(oldPreparedCoffeeFlag===undefined)delete process.env.POS_FILTER_COFFEE_PREPARED_ORDER_APPROVED;else process.env.POS_FILTER_COFFEE_PREPARED_ORDER_APPROVED=oldPreparedCoffeeFlag;}
  // Restore baseline before existing rollback checks continue.
  await install(migration+'-rollback');
  assert.equal((await c.query("select to_regprocedure('pos_google.owner_admin_v1(uuid,uuid,bigint,bytea)') as f")).rows[0].f,null);
  assert.equal(await one.lookup(uid,sid,claims.exp),'OWNER');
  await c.query("update pos.auth_memberships set outlet_id='other'");
  assert.equal(await one.lookup(uid,sid,claims.exp),null);
  assert.equal(await one.approvedUid(subject,digest),null);
  await c.query("update pos.auth_memberships set outlet_id='branch_valayapatty'");
  await c.query("update "+app+".auth_memberships set status='revoked'");assert.equal(await one.lookup(uid,sid,claims.exp),null);
  await c.query("update "+app+".auth_memberships set status='active'");
  await c.query("update auth.users set banned_until=now()+interval '1 hour'");assert.equal(await one.lookup(uid,sid,claims.exp),null);
  await c.query('update auth.users set banned_until=null');
  await c.query("update auth.sessions set not_after=now()-interval '1 second'");assert.equal(await one.lookup(uid,sid,claims.exp),null);
  await c.query('update auth.sessions set not_after=null');
  await c.query("update auth.identities set provider_id='999'");assert.equal(await one.lookup(uid,sid,claims.exp),null);
  await c.query('update auth.identities set provider_id=$1',[subject]);
  await c.query('update pos_google.google_owner_bindings_v1 set verified_at=$1,expires_at=$2',[stamp()-2,stamp()-1]);assert.equal(await one.lookup(uid,sid,claims.exp),null);
  await c.query('update pos_google.google_owner_bindings_v1 set verified_at=$1,expires_at=$2',[stamp()-2,stamp()+90]);
  assert.equal(await one.lookup(uid,sid,claims.exp+100), 'OWNER');
  await c.query('delete from auth.sessions');assert.equal(await one.lookup(uid,sid,claims.exp),null);
 }finally{a.release(true);b.release(true);c.release(true);await pool.end();}
});
