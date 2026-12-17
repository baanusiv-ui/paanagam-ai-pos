import {purchase} from '../src/services/outletPurchasing.ts';
import {cashierCommand} from '../src/services/expressCandidate.ts';
import {assertCommercialOpening} from '../src/services/zeroOpening.ts';
// Never return raw SQL errors, user identifiers or request contents.
function registerFailure(error){
 if(error?.message==='Verified outlet membership required'||error?.message==='Invalid verified checkout scope.')return 'REGISTER_ACCESS';
 if(error?.message==='Inactive outlet membership')return 'REGISTER_MEMBERSHIP';
 if(error?.message==='Foreign shift')return 'REGISTER_SHIFT';
 if(/^(GST |Invalid fresh opening proof|Opening evidence mismatch)/i.test(error?.message))return 'REGISTER_POLICY';
 if(/^(Inventory baseline|Reconciled read-only|Finished stock)/.test(error?.message))return 'REGISTER_STOCK';
 if(error?.code==='42501')return 'REGISTER_PERMISSION';
 return 'REGISTER_LOAD';
}
export function mountCashier(app,runtime,express,clock=Date.now){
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
   access=a;
   if(req.body?.op==='purchase')return res.json({ok:true,result:await purchase(runtime.query,a,req.body.input)});
   assertCommercialOpening(req.body?.op,clock());
   for(let retry=0;;retry++){
    try{return res.json({ok:true,result:await cashierCommand(runtime.pool,a,req.body)});}
    catch(e){
     if(retry<2&&['40001','40P01'].includes(e.code))continue;
     throw e;
    }
   }
  }catch(error){
   if(!access||req.body?.op!=='state')return res.status(409).json({ok:false});
   const code=registerFailure(error);
   const status=code==='REGISTER_ACCESS'?403:409;
   console.warn('Register state rejected',code,status);
   return res.status(status).json({ok:false,code,
    canCheckOpening:status!==403&&access.role==='OWNER'&&access.aal==='aal2'});
  }
 });
}
