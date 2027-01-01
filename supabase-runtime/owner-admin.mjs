import {review as reviewGpay} from './gpay-delayed.mjs';
import {waBatchReview,validWaBatchReview} from './wa-batch-review.mjs';
import {waBatchDrafts} from '../src/services/waBatchDrafts.ts';
import {receiptDeliverySummary} from '../src/services/wacrmReceiptDelivery.ts';
import {filterCoffeeRelease,validFilterCoffeeReleaseRequest} from './filter-coffee-release.mjs';
import {expiredWaste,validWasteRequest} from './expired-waste.mjs';
import {notifyWebsiteMenuUpdated} from './menu-update-trigger.mjs';
import {recipeCostingReview,validRecipeCostingRequest} from './recipe-costing.mjs';
import {savedPremixPreview,validSavedPremix,premixRegister,premixPreview,validPremixPreview,premixAcceptance,validPremixAcceptance} from './premix-fifo-preview.mjs';
import {bomVersionReview,validBomVersionReview} from './bom-version-review.mjs';
import {createRecipeDraftSync} from './recipe-sheet-sync.mjs';
import {bomDraftSave,validBomRequest} from './bom-draft-save.mjs';
import {ingredientRegistration,validIngredientRequest} from './ingredient-registration.mjs';
import {productCreate,validProductRequest} from './product-create.mjs';
import {pullSheet,validSheetModule} from './sheet-entry.mjs';
import {googleSession} from './google-owner-authorization.mjs';
// Verify each request independently. No staff activation or opening imports via Google.
import {adminOperations,isAdminGrant} from './admin-grant.mjs';
import {cashierCommand} from '../src/services/expressCandidate.ts';
import {validPurchaseAmendmentRequest, reviewPurchaseHistoryAmendment, validPurchaseAmendmentSave, savePurchaseHistoryAmendment} from '../src/services/purchaseAmendmentReview.ts';
import {receiptReadiness,sendAuthorizedDemoReceipt} from '../src/services/expressReceipts.ts';
import {financeCommand,FINANCE_OPS} from '../src/services/ownerFinance.ts';
import {purchase} from '../src/services/outletPurchasing.ts';

export function adminAllowed({op,input}={}){
 if(op==='gpayReview')return input==null||!!input&&input.confirmed===true&&Object.keys(input).every(k=>['bill','amount','reference','paymentAt','confirmed'].includes(k));
 if(['filterCoffeeReleaseStatus','reviewFilterCoffeeRelease','confirmFilterCoffeeRelease'].includes(op))return validFilterCoffeeReleaseRequest(op,input);
 if(['expiredWasteLots','reviewExpiredWaste','saveExpiredWaste'].includes(op))return validWasteRequest(op,input);
 if(op==='reviewDisabledProducts'||op==='saveDisabledProducts')return validProductRequest(input,op==='saveDisabledProducts');
 if(op==='reviewIngredientRegistration'||op==='saveIngredientRegistration')return validIngredientRequest(input,op==='saveIngredientRegistration');
 if(op==='reviewBomDrafts'||op==='saveBomDrafts')return validBomRequest(input,op==='saveBomDrafts');
 if(op==='bomVersionReview')return validBomVersionReview(input);
 if(op==='savedPremixPreview')return validSavedPremix(input);
 if(op==='premixRegister')return input==null;
 if(op==='savePremixConfig')return !!input&&typeof input==='object'&&!Array.isArray(input)&&Array.isArray(input.lines);
 if(op==='premixFifoPreview')return validPremixPreview(input);
 if(op==='premixProductionAcceptance')return validPremixAcceptance(input);
 if(op==='sheetPull')return validSheetModule(input);
 if(op==='waBatchDrafts')return input==null;
 if(op==='waBatchReview'||op==='waBatchConfirm')return validWaBatchReview(input,op==='waBatchConfirm');
 if(op==='recipeDraftSnapshot')return input==null;
 if(op==='recipeCosting')return validRecipeCostingRequest(input);
 if(op==='receiptReadiness'||op==='receiptDeliverySummary')return input==null;
 if(op==='sendDemoReceipt')return !!input&&typeof input==='object'&&Object.keys(input).length===1&&input.recipient==='+917871797171';
 if(op==='purchaseAmendmentPreview')return validPurchaseAmendmentRequest(input);
 if(op==='purchaseAmendmentSave')return validPurchaseAmendmentSave(input);
 if(op==='session')return input==null;
 if(op==='staff')return ['list','add','cancel','deactivate','revoke'].includes(input?.op);
 if(op==='purchase')return input?.op==='supplier';
 if(op==='finance')return FINANCE_OPS.includes(input?.op);
 if(op==='editCatalogue')return !!input&&typeof input.id==='string'&&
  Object.keys(input).every(k=>['expectedVersion','id','tracking','pricePaise','action','hash'].includes(k))&&
  [undefined,'link','unlink'].includes(input.action);
 if(op==='inventoryImport'&&input!=null){
  const d=input.draft;
  return Object.keys(input).every(k=>['draft','confirm'].includes(k))&&
    Array.isArray(d?.ingredients)&&Array.isArray(d.purchases)&&d.ingredients.length+d.purchases.length>0&&
    d.ingredients.length+d.purchases.length<=500&&!(d.ingredients.length&&d.purchases.length);
 }
 return adminOperations.includes(op)&&(op==='saveMenuDisplay'||input==null);
}
export async function handleAdmin(runtime,authorization,body,recipeDraftSync){
 if(!runtime.googleHttp||!body||!adminAllowed(body)||Object.keys(body).some(k=>!['op','input'].includes(k)))return {status:403};
 const request={...runtime.scope,authorization};
 if(body.op==='gpayReview'){
  const owner=runtime.authorize?await runtime.authorize(request):null;
  if(!owner||!googleSession(owner)||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')return {status:403};
  return {status:200,result:await reviewGpay(runtime,owner,body.input)};
 }
 if(['filterCoffeeReleaseStatus','reviewFilterCoffeeRelease','confirmFilterCoffeeRelease'].includes(body.op)){
  const owner=runtime.authorize?await runtime.authorize(request):null;
  if(!owner||!googleSession(owner)||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')return {status:403};
  return {status:200,result:await filterCoffeeRelease(runtime,owner,body.op,body.input)};
 }

 if(['expiredWasteLots','reviewExpiredWaste','saveExpiredWaste'].includes(body.op)){
  const owner=runtime.authorize?await runtime.authorize(request):null;
  if(!owner||!googleSession(owner)||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')return {status:403};
  return {status:200,result:await expiredWaste(runtime,owner,body.op,body.input)};
 }
 if(body.op==='reviewDisabledProducts'||body.op==='saveDisabledProducts'){
  const owner=runtime.authorize?await runtime.authorize(request):null;
  if(!owner||!googleSession(owner)||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')return {status:403};
  return {status:200,result:await productCreate(runtime,owner,body.input,body.op==='saveDisabledProducts')};
 }
 if(body.op==='reviewIngredientRegistration'||body.op==='saveIngredientRegistration'){
  const owner=runtime.authorize?await runtime.authorize(request):null;
  if(!owner||!googleSession(owner)||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')return {status:403};
  return {status:200,result:await ingredientRegistration(runtime,owner,body.input,body.op==='saveIngredientRegistration')};
 }
 if(body.op==='reviewBomDrafts'||body.op==='saveBomDrafts'){
  const owner=runtime.authorize?await runtime.authorize(request):null;
  if(!owner||!googleSession(owner)||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')return {status:403};
  return {status:200,result:await bomDraftSave(runtime,owner,body.input,body.op==='saveBomDrafts')};
 }
 if(body.op==='bomVersionReview'){
  const owner=runtime.authorize?await runtime.authorize(request):null;
  if(!owner||!googleSession(owner)||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')return {status:403};
  return {status:200,result:await bomVersionReview(runtime,owner,body.input)};
 }
 if(body.op==='premixRegister'||body.op==='savePremixConfig'){
  const owner=runtime.authorize?await runtime.authorize(request):null;
  if(!owner||!googleSession(owner)||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')return {status:403};
  return {status:200,result:await premixRegister(runtime,owner,body.input)};
 }
 if(body.op==='savedPremixPreview'||body.op==='premixFifoPreview'||body.op==='premixProductionAcceptance'){
  const owner=runtime.authorize?await runtime.authorize(request):null;
  if(!owner||!googleSession(owner)||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')return {status:403};
  if(process.env.POS_PREMIX_FIFO_PREVIEW!=='1')return {status:200,result:{status:'disabled'}};
  if(body.op==='savedPremixPreview')return {status:200,result:await savedPremixPreview(runtime,owner,body.input)};
  if(body.op==='premixProductionAcceptance')return {status:200,result:await premixAcceptance(runtime,owner,body.input,recipeDraftSync)};
  return {status:200,result:await premixPreview(runtime,owner,body.input,recipeDraftSync)};
 }
 if(body.op==='purchaseAmendmentPreview'||body.op==='purchaseAmendmentSave'){
  const owner=runtime.authorize?await runtime.authorize(request):null;
  if(!owner||!googleSession(owner)||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')return {status:403};
  return {status:200,result:await (body.op==='purchaseAmendmentSave'?savePurchaseHistoryAmendment:reviewPurchaseHistoryAmendment)(runtime.pool,owner,body.input)};
 }
 if(body.op==='receiptDeliverySummary'){
  const owner=runtime.authorize?await runtime.authorize(request):null;
  if(!owner||!googleSession(owner)||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')return {status:403};
  return {status:200,result:await receiptDeliverySummary(runtime.pool)};
 }
 if(body.op==='receiptReadiness'||body.op==='sendDemoReceipt'){
  const owner=runtime.authorize?await runtime.authorize(request):null;
  if(!owner||!googleSession(owner)||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')return {status:403};
  if(body.op==='receiptReadiness')return {status:200,result:await receiptReadiness(process.env)};
  return {status:200,result:await sendAuthorizedDemoReceipt(runtime.pool,process.env,body.input)};
 }
 if(['waBatchDrafts','waBatchReview','waBatchConfirm'].includes(body.op)){
  const owner=runtime.authorize?await runtime.authorize(request):null;
  if(!owner||!googleSession(owner)||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')return {status:403};
  return {status:200,result:await (body.op==='waBatchDrafts'?waBatchDrafts(runtime,owner):waBatchReview(runtime,owner,body.input,body.op==='waBatchConfirm'))};
 }
 if(body.op==='recipeCosting'){
  const owner=runtime.authorize?await runtime.authorize(request):null;
  if(!owner||!googleSession(owner)||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')return {status:403};
  return {status:200,result:await recipeCostingReview(runtime,owner,body.input)};
 }
 if(body.op==='sheetPull'||body.op==='recipeDraftSnapshot'){
  const owner=runtime.authorize?await runtime.authorize(request):null;
  if(!owner||!googleSession(owner)||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')return {status:403};
  if(body.op==='recipeDraftSnapshot')return {status:200,result:recipeDraftSync?.get()??{status:'disabled'}};
  return {status:200,result:await pullSheet(body.input)};
 }
 if(runtime.authorize&&['catalogue','editCatalogue','billingMenu','saveMenuDisplay','purchase','finance','stock'].includes(body.op)){
  const owner=await runtime.authorize(request);
  if(googleSession(owner)){
   const {op,input}=body;
   if(op==='finance')return {status:200,result:await financeCommand(runtime.query,owner,input.op,input.input,true)};
   if(op==='purchase')return {status:200,result:await purchase(runtime.query,owner,input)};
   return {status:200,result:await cashierCommand(runtime.pool,owner,{op,input})};
  }
 }
 if(body.op==='staff'&&runtime.cashierDraft&&runtime.authorize&&['list','add'].includes(body.input?.op)){
  const owner=await runtime.authorize(request);
  const sid=googleSession(owner);
  if(sid){
   if(owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty')return {status:403};
   return {status:200,result:await runtime.cashierDraft(owner.userId,sid,body.input)};
  }
 }
 if(!runtime.authorizeAdmin)return {status:403};
 const a=await runtime.authorizeAdmin(request);
 if(!isAdminGrant(a))return {status:403};
 const {op,input}=body;
 if(op==='session')return {status:200,result:{role:'OWNER',aal:'aal2'}};
 if(op==='staff'){
  const out=await runtime.adminStaff(request,input);
  return out.ok&&Object.hasOwn(out,'result')?{status:200,result:out.result}:{status:403};
 }
 if(op==='finance')return {status:200,result:await financeCommand(runtime.query,a,input.op,input.input)};
 if(op==='purchase')return {status:200,result:await purchase(runtime.query,a,input)};
 return {status:200,result:await cashierCommand(runtime.pool,a,{op,input})};
}
// Owner administration edits commit through the owner route, not the
// cashier HTTP handler. Signal the existing public-menu projection only after
// a successful committed catalogue revision; never re-run the edit on failure.
export async function ownerMenuSync(op,response,notify=notifyWebsiteMenuUpdated){
 if(response.status!==200||!(op==='editCatalogue'&&Number.isSafeInteger(response.result?.version)||op==='confirmFilterCoffeeRelease'&&response.result?.status==='saved'))return response;
 let websiteSync='unavailable';
 try{websiteSync=await notify();}catch{/* The edit already committed. */}
 return {...response,result:{...response.result,websiteSync}};
}
export function mountOwnerAdmin(app,runtime,express){
 const sync=process.env.POS_RECIPE_DRAFT_SYNC==='1'?createRecipeDraftSync():null;
 if(sync){
  const poll=async()=>{try{await sync.refresh()}finally{setTimeout(poll,60000).unref()}};
  void poll();
 }
 app.post('/api/candidate/owner-admin',express.json({limit:'3mb'}),async(req,res)=>{
  try{
   const committed=await handleAdmin(runtime,req.get('authorization'),req.body,sync);
   const {status,result}=await ownerMenuSync(req.body?.op,committed);
   return res.status(status).json({ok:status===200,result});
  }catch(e){
   const ingredientOp=['reviewIngredientRegistration','saveIngredientRegistration'].includes(req.body?.op);
   const ingredientCode=ingredientOp?({'Recent Google verification required':'GOOGLE_REVERIFY_REQUIRED','Owner session unavailable':'GOOGLE_REVERIFY_REQUIRED','Inventory changed or review expired':'INGREDIENT_REVIEW_EXPIRED','Ingredient collision':'INGREDIENT_ALREADY_EXISTS','Existing ingredient or invalid registration':'INGREDIENT_ALREADY_EXISTS'}[e.message]):undefined;
   const code=ingredientCode??(['DUPLICATE_ENTRY','DUPLICATE_INVOICE','ALREADY_REVERSED','ENTRY_NOT_FOUND','INVALID_ENTRY','INVALID_DRAWER_CAPITAL','DRAWER_CAPITAL_DISABLED','DRAWER_SHIFT_NOT_OPEN','DRAWER_LEDGER_MISMATCH','IDEMPOTENCY_CONFLICT'].includes(e.code)?e.code:'ADMIN_REJECTED');
   return res.status(409).json({ok:false,code});
  }
 });
}
