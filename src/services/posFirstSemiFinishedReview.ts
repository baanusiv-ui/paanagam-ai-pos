import type {Supplier,ProductionBatch,JournalEntry,StockMovement} from '../types/domain';
import type {CheckoutActor} from '../engines/sharedCheckoutEngine';
import {planSharedProduction,type SharedProductionInput} from '../engines/sharedProductionEngine';
import {verifySemiFinishedStock} from '../engines/sharedSemiFinishedStock';
import {validateMasterBootstrap} from './posMasterBootstrapRehearsal';
import {planOpeningStockReview,type OpeningStockEvidence} from './posOpeningStockReview';
import {reconcileInventoryBaseline} from './posInventoryBaseline';

export type FirstProductionCommand={id:string;input:SharedProductionInput};
/** Pure review only. Uses actual engine arithmetic without committing a
 * stock baseline, manufacturing transaction, journal, sale or approval. */
export function planFirstSemiFinishedReview(p:{master:unknown;opening:OpeningStockEvidence;suppliers:Supplier[];actor:CheckoutActor;commands:FirstProductionCommand[];now:string}){
 const master=validateMasterBootstrap(p.master);
 const opening=planOpeningStockReview(p.opening,master.ingredients,p.suppliers);
 if(p.actor.branchId!==p.opening.branchId||!/^[A-Za-z0-9_-]{1,64}$/.test(p.actor.uid)||
 !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(p.now)||!Number.isFinite(Date.parse(p.now))||new Date(p.now).toISOString()!==p.now||
 p.now<p.opening.countedAt||new Date(Date.parse(p.now)+330*60000).toISOString().slice(0,10)!==p.opening.businessDay||
 !Array.isArray(p.commands)||p.commands.length!==2||new Set(p.commands.map(c=>c.id)).size!==2||new Set(p.commands.map(c=>c.input.recipeId)).size!==2)throw Error('Two explicit same-day scoped production reviews required.');
 let batches=opening.batches;
 const production:ProductionBatch[]=[],journals:JournalEntry[]=[],movements:StockMovement[]=[];
 for(const c of p.commands){
  const recipe=master.semiFinishedRecipes.find(r=>r.id===c.input.recipeId);
  if(!/^[A-Za-z0-9_-]{1,64}$/.test(c.id)||!recipe||c.input.expectedRecipeVersion!==recipe.version||
  batches.some(l=>l.id==='output-'+c.id))throw Error('Exact reviewed semi-finished version and unique output required.');
  const result=planSharedProduction({id:c.id,input:c.input,actor:p.actor,ingredients:master.ingredients,batches,products:[],recipes:master.semiFinishedRecipes,day:p.opening.businessDay,now:p.now});
  if(result.finished||!result.batches.some(l=>l.id==='output-'+c.id&&l.sourceType==='PRODUCTION'))throw Error('Unexpected production output.');
  batches=result.batches;production.push(result.record);journals.push(result.journal);movements.push(...result.movements);
 }
 verifySemiFinishedStock(batches,master.ingredients,master.semiFinishedRecipes,production,journals,p.opening.branchId);
 const closing=reconcileInventoryBaseline(p.opening.branchId,master.ingredients,batches);
 const overhead=production.reduce((s,r)=>s+r.overheadCostPaise,0),wastage=production.reduce((s,r)=>s+r.wastageCostPaise,0);
 if(closing.valuePaise!==opening.baseline.valuePaise+overhead-wastage||journals.some(j=>j.totalDebitPaise!==j.totalCreditPaise))throw Error('Production value or journal not conserved.');
 return {state:'REVIEW_ONLY' as const,opening:opening.baseline,closing,batches,production,journals,movements,stockWritten:false,journalsPosted:false,productionClearance:false};
}
