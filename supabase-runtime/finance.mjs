import {handleFinanceRequest} from '../src/services/ownerFinance.ts';
// Owner Investments & Expenses API. Independent of commercial billing and of POS_EXPRESS_CANDIDATE.
export function mountFinance(app,runtime,express){
 app.post('/api/candidate/finance',express.json({limit:'3mb'}),async(req,res)=>{
  const out=await handleFinanceRequest(runtime,req.get('authorization'),req.body);
  res.status(out.status).json(out.body);
 });
}
