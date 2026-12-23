import {cashOperation} from './inventory-release.mjs';
import {notifyWebsiteMenuUpdated} from './menu-update-trigger.mjs';
import {purchase} from '../src/services/outletPurchasing.ts';
import {cashierCommand} from '../src/services/expressCandidate.ts';
import {assertCommercialOpening,operationalOpeningAt as commercialOpeningAt} from '../src/services/zeroOpening.ts';
// Never return raw SQL errors, user identifiers or request contents.
export function checkoutFailure(error){
 const message=typeof error?.message==='string'?error.message:'';
 return /^Insufficient (or unverified stock for |verified resale stock\.)/.test(message)?'CHECKOUT_STOCK':
  message==='Open assigned cashier shift required.'||message==='Shift cash count submitted; new checkout is held for review.'?'CHECKOUT_SHIFT':
  message==='Original checkout price snapshot changed; reconcile manually.'?'CHECKOUT_QUOTE':
  message==='Invalid tender'||message.startsWith('Exact positive cash/UPI/card tender totals required;')?'CHECKOUT_TENDER':'CHECKOUT_REVIEW';
}
function registerFailure(error){
 if(error?.message==='First shift must open at zero')return 'FIRST_SHIFT_ZERO';
 if(error?.message==='Invalid opening')return 'INVALID_OPENING';
 if(error?.message==='Shift already open'||error?.code==='23505')return 'SHIFT_EXISTS';
 if(error?.message==='Shift request expired'||error?.message==='Invalid opening request')return 'SHIFT_STALE';
 if(error?.message==='Shift requires review')return 'REGISTER_SHIFT';
 if(error?.message==='Operation not permitted')return 'REGISTER_ACCESS';
 if(error?.message==='Verified outlet membership required'||error?.message==='Invalid verified checkout scope.')return 'REGISTER_ACCESS';
 if(error?.message==='Inactive outlet membership')return 'REGISTER_MEMBERSHIP';
 if(error?.message==='Foreign shift')return 'REGISTER_SHIFT';
 if(/^(GST |Invalid fresh opening proof|Opening evidence mismatch)/i.test(error?.message))return 'REGISTER_POLICY';
 if(/^(Inventory baseline|Reconciled read-only|Finished stock)/.test(error?.message))return 'REGISTER_STOCK';
 if(error?.code==='42501')return 'REGISTER_PERMISSION';
 return 'REGISTER_LOAD';
}
export function mountCashier(app,runtime,express,clock=Date.now,hosted=false){
 if(process.env.POS_EXPRESS_CANDIDATE!=='1')return;
 app.post('/api/candidate/cashier',express.json({limit:'64kb'}),async(req,res)=>{
  let access;
  try{
   if(req.body?.op==='staff'){
    const action=req.body.input;
    if(!action||typeof action.op!=='string')return res.status(403).json({ok:false});
    const staff=await runtime.authorize({authorization:req.get('authorization'),...runtime.scope},action);
    if(!staff.ok||!Object.hasOwn(staff,'result'))return res.status(403).json({ok:false});
    return res.json(staff);
   }
   const a=await runtime.authorize({authorization:req.get('authorization'),...runtime.scope});
   if(!a.ok)return res.status(a.status).json({ok:false});
   if(a.authenticationMethod==='google_session'&&(!hosted||!runtime.googleHttp||!(runtime.cashRelease&&cashOperation(req.body?.op))&&!['workspace','ownerReview','billingMenu','stock','movements','inventoryImport'].includes(req.body?.op)))
    return res.status(403).json({ok:false});
   access=a;
   if(hosted&&['open','hold','checkout'].includes(req.body?.op)&&process.env.POS_WEB_COMMERCIAL_APPROVED!=='1')
    return res.status(409).json({ok:false,code:'COMMERCIAL_HOLD'});
   // An explicitly approved single-writer cutover leaves web reports and administration intact.
   if(process.env.POS_DESKTOP_COMMERCIAL_APPROVED==='1'&&process.env.POS_DESKTOP_SINGLE_WRITER==='1'&&
      (['open','close','reviewClose','hold','discard','retrieve','checkout','recordRefund','refund','fullRefund','receive','produce','pack'].includes(req.body?.op)||
       (req.body?.op==='physicalStock'&&req.body.input)||(req.body?.op==='inventoryImport'&&req.body.input?.confirm)))
    return res.status(409).json({ok:false,code:'DESKTOP_AUTHORITY'});
   if(req.body?.op==='purchase')return res.json({ok:true,result:await purchase(runtime.query,a,req.body.input)});
   const now=clock();
   assertCommercialOpening(req.body?.op,now);
   let result;
   for(let retry=0;;retry++){
    try{
     result=await cashierCommand(runtime.pool,a,req.body,undefined,hosted&&runtime.cashRelease===true);
     break;
    }
    catch(e){
     // A competing insert can hit the outlet's unique open-shift index.
     // Re-read after rollback so a matching retry receives its original acknowledgement.
     if(retry<2&&(['40001','40P01'].includes(e.code)||(req.body?.op==='open'&&e.code==='23505')))continue;
     throw e;
    }
   }
   // The transaction has committed and released its SQL client. Keep the outbound call
   // outside the transaction retry loop so it can never replay a committed command.
   if(req.body?.op==='editCatalogue'){
    let websiteSync='unavailable';
    try{websiteSync=await notifyWebsiteMenuUpdated();}catch{/* Preserve the committed acknowledgement. */}
    return res.json({ok:true,result:{...result,websiteSync}});
   }
   if(req.body?.op==='state'&&now<Date.parse(commercialOpeningAt)){
    return res.json({ok:true,result:{...result,commercialOpeningAt,openingDelayMs:Date.parse(commercialOpeningAt)-now}});
   }
   return res.json({ok:true,result});
  }catch(error){
   if(access?.authenticationMethod==='google_session'&&error?.message==='Recent Google verification required')
    return res.json({ok:true,result:{error:'Sign out and continue with Google again. Confirm within five minutes of signing in.'}});
   if(!access)return res.status(409).json({ok:false});
   if(error?.message==='Commercial opening not reached'){
    return res.status(409).json({ok:false,code:'OPENING_SCHEDULED',commercialOpeningAt});
   }
   if(req.body?.op==='checkout'){
    const code=checkoutFailure(error);
    console.warn('Checkout rejected',code);
    return res.status(409).json({ok:false,code});
   }
   if(!['state','open','workspace'].includes(req.body?.op))return res.status(409).json({ok:false});
   const code=registerFailure(error);
   const status=code==='REGISTER_ACCESS'?403:409;
   console.warn('Register request rejected',req.body.op,code,status);
   return res.status(status).json({ok:false,code,
    canCheckOpening:req.body.op==='state'&&status!==403&&access.role==='OWNER'&&access.aal==='aal2'});
  }
 });
}
