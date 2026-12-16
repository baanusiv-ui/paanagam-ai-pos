import {purchase} from '../src/services/outletPurchasing.ts';
import {cashierCommand} from '../src/services/expressCandidate.ts';
import {assertCommercialOpening} from '../src/services/zeroOpening.ts';
export function mountCashier(app,runtime,express,clock=Date.now){
 if(process.env.POS_EXPRESS_CANDIDATE!=='1')return;
 app.post('/api/candidate/cashier',express.json({limit:'64kb'}),async(req,res)=>{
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
   if(req.body?.op==='purchase')return res.json({ok:true,result:await purchase(runtime.query,a,req.body.input)});
   assertCommercialOpening(req.body?.op,clock());
   for(let retry=0;;retry++){
    try{return res.json({ok:true,result:await cashierCommand(runtime.pool,a,req.body)});}
    catch(e){
     if(retry<2&&['40001','40P01'].includes(e.code))continue;
     throw e;
    }
   }
  }catch{return res.status(409).json({ok:false});}
 });
}
