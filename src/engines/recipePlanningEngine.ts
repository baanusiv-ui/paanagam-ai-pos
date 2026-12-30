import { Ingredient, Recipe, PurchaseBatch, OrderType, ProductSizeVariant } from '../types/domain';
import { convertUnitQty, normalizeUnit } from './unitConversionEngine';
import { isBatchEligibleForConsumption } from './fifoEngine';
import { calculateMultiLevelRecipeCosting } from './bomEngine';

export interface RecipePlanInput {
 recipe:Recipe; recipes:Recipe[]; ingredients:Ingredient[]; batches:PurchaseBatch[]; branchId:string; servings:number; orderType:OrderType; sizeVariant:ProductSizeVariant; includeOptional:boolean; netSellingPricePaise:number; day:string;
}
export function calculateRecipePlan(p:RecipePlanInput) {
 const {recipe,ingredients,batches,branchId,servings,orderType,sizeVariant,includeOptional,day}=p;
 if(!branchId||branchId==='ALL')throw Error('Select a specific branch.');
 if(!Number.isInteger(servings)||servings<=0||servings>100000||!Number.isFinite(recipe.yieldPortions)||recipe.yieldPortions<=0)throw Error('Valid recipe yield and 1–100000 servings required.');
 if(!Number.isSafeInteger(p.netSellingPricePaise)||p.netSellingPricePaise<0)throw Error('Invalid net selling price.');
 if(!['DINE_IN','TAKEAWAY','ONLINE'].includes(orderType))throw Error('Unsupported preparation channel.');
 if(!['SMALL','REGULAR','LARGE'].includes(sizeVariant))throw Error('Unsupported recipe size.');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day+'T00:00:00Z'))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)throw Error('Valid planning date required.');
 const eligibleLots=batches.filter(b=>isBatchEligibleForConsumption(b,branchId,day));
 if(new Set(eligibleLots.map(b=>b.id)).size!==eligibleLots.length)throw Error('Duplicate eligible stock lot.');
 const factor=servings/recipe.yieldPortions,size=recipe.sizeVariantMultipliers?.[sizeVariant]??1;
 if(!Number.isFinite(size)||size<=0)throw Error('Invalid size multiplier.');
 const lines=[...recipe.ingredients.filter(l=>(includeOptional||!l.isOptional)&&(!l.sizeVariant||l.sizeVariant===sizeVariant)&&(!l.orderTypes||l.orderTypes.includes(orderType))),...(recipe.orderTypePackaging?.[orderType]??[])];
 if(!lines.length)throw Error('No applicable recipe lines.');
 const round=(v:number)=>Number(v.toFixed(6));
 const grouped=new Map<string,{ingredientId:string;name:string;unit:string;netQty:number;grossQty:number;stock:number;semiFinished:boolean}>();
 for(const l of lines){
  const ing=ingredients.find(i=>i.id===l.ingredientId&&i.active!==false);
  if(!ing)throw Error('Unknown or inactive ingredient '+l.ingredientId);
  const losses=[l.prepLossPercent??0,l.cookLossPercent??0,l.wastagePercent??0];
  if(losses.some(v=>!Number.isFinite(v)||v<0||v>90)||!Number.isFinite(l.qtyPerBatch)||l.qtyPerBatch<=0)throw Error('Invalid quantity or yield loss for '+ing.name);
  const unit=normalizeUnit(ing.storageUnit||ing.unit);
  const net=convertUnitQty({qty:l.qtyPerBatch,fromUnit:normalizeUnit(l.unit||ing.consumptionUnit||ing.unit),toUnit:unit,ingredient:ing})*factor*(l.lineType==='PACKAGING'?1:size);
  const gross=net/losses.reduce((f,v)=>f*(1-v/100),1);
  if(!Number.isFinite(gross)||gross<=0)throw Error('Invalid scaled quantity.');
  const current=grouped.get(ing.id);
  const stock=eligibleLots.filter(b=>b.ingredientId===ing.id).reduce((s,b)=>s+b.remainingQty,0);
  if(!Number.isFinite(stock)||!Number.isFinite((current?.netQty??0)+net)||!Number.isFinite((current?.grossQty??0)+gross))throw Error('Recipe planning quantity exceeds supported range.');
  grouped.set(ing.id,{ingredientId:ing.id,name:ing.name,unit,netQty:(current?.netQty??0)+net,grossQty:(current?.grossQty??0)+gross,stock,semiFinished:!!(l.semiFinishedRecipeId||ing.semiFinishedRecipeId||l.lineType==='SEMI_FINISHED'||l.roleInRecipe==='SEMI_FINISHED')||!!current?.semiFinished});
 }
 const rows=[...grouped.values()].map(r=>({...r,netQty:round(r.netQty),grossQty:round(r.grossQty),stock:round(r.stock),shortage:round(Math.max(0,r.grossQty-r.stock))}));
 const cost=calculateMultiLevelRecipeCosting({...p,referenceDateIso:day});
 const scaledCost=Math.round(cost.totalBatchCostPaise*factor);
 const complete=cost.isFullyCosted&&Number.isFinite(cost.totalBatchCostPaise)&&cost.totalBatchCostPaise>=0&&Number.isSafeInteger(scaledCost);
 const totalCostPaise=complete?scaledCost:null;
 const revenuePaise=p.netSellingPricePaise>0?p.netSellingPricePaise*servings:null;
 if(revenuePaise!==null&&!Number.isSafeInteger(revenuePaise))throw Error('Planned revenue exceeds supported monetary range.');
 const grossProfitPaise=totalCostPaise!==null&&revenuePaise!==null?revenuePaise-totalCostPaise:null;
 return {factor,rows,cost,complete,totalCostPaise,revenuePaise,grossProfitPaise,suggestedSellingPricePaise:complete?cost.suggestedSellingPricePaise:null,suggestedSellingPriceRequiresOwnerApproval:true as const};
}
export const PLAN_HEADER='recipe_id,recipe_version,servings,order_type,size,include_optional';
export interface RecipeWorksheet {recipeId:string;version:number;servings:number;orderType:OrderType;sizeVariant:ProductSizeVariant;includeOptional:boolean;}
export function exportRecipeWorksheet(row:RecipeWorksheet):string {
 if(!/^[A-Za-z0-9_.:-]+$/.test(row.recipeId)||!Number.isInteger(row.version)||row.version<0)throw Error('Recipe ID cannot be exported safely.');
 return PLAN_HEADER+'\r\n'+[row.recipeId,row.version,row.servings,row.orderType,row.sizeVariant,row.includeOptional?'YES':'NO'].join(',')+'\r\n';
}
export function importRecipeWorksheet(csv:string,recipes:Recipe[]):RecipeWorksheet {
 if(csv.length>4096)throw Error('Worksheet too large; use one recipe planning row.');
 const lines=csv.replace(/^\uFEFF/,'').trim().split(/\r?\n/);
 if(lines.length!==2||lines[0].trim()!==PLAN_HEADER)throw Error('Use the exact downloaded planning template (one data row).');
 const fields=lines[1].split(',').map(v=>v.trim());
 if(fields.length!==6||!/^[-A-Za-z0-9_.:]+$/.test(fields[0])||fields[0].startsWith('-')||!/^\d+$/.test(fields[1])||!/^\d+$/.test(fields[2]))throw Error('Invalid worksheet fields.');
 const [recipeId,versionText,qty,channel,size,optional]=fields;
 const matches=recipes.filter(r=>r.id===recipeId);
 if(matches.length>1)throw Error('Ambiguous recipe ID.');
 const version=Number(versionText),servings=Number(qty),recipe=matches[0];
 if(!recipe||recipe.version!==version)throw Error('Recipe missing or version changed. Download a fresh worksheet.');
 if(!Number.isInteger(servings)||servings<1||servings>100000||!['DINE_IN','TAKEAWAY','ONLINE'].includes(channel)||!['SMALL','REGULAR','LARGE'].includes(size)||!['YES','NO'].includes(optional))throw Error('Invalid serving count, channel, size or optional flag.');
 return {recipeId,version,servings,orderType:channel as OrderType,sizeVariant:size as ProductSizeVariant,includeOptional:optional==='YES'};
}
export function safeCsvCell(value:unknown):string {
 const text=String(value??'');
 const protectedText=/^[\s]*[=+\-@\t\r\n]/.test(text)?"'"+text:text;
 return '"'+protectedText.replace(/"/g,'""')+'"';
}
