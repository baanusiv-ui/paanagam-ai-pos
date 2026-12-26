import {createHash} from 'node:crypto';
import {GoogleAuth} from 'google-auth-library';

// Fixed owner workbook; read-only access. Never accept a caller-supplied file ID.
const workbook='15-V17ZEYT0LG7Vo9ZYZKWfWmPWcgtSZZBahWR-SnhMk';
export const HEADERS=Object.freeze({
 Products:['Product ID','Product Name','Tamil Name','Category','Selling Price INR','Action','POS Status','POS Reference','Error'],
 Ingredients:['Ingredient ID','Name','Storage Unit','Category','Reorder Level','Action','POS Status','POS Reference','Error'],
 Recipes:['Product ID','Recipe Version','Ingredient ID','Quantity per Batch','Unit','Yield Portions','Action','POS Status','POS Reference','Error'],
 'Kitchen SOP':['Product ID','Product / stage','Recipe per serving','Method','QC','Allergens'],
 'Premix BOM':['Batch SKU','Ingredient ID','Ingredient','Unit','Qty / batch','Status']
});
const names=Object.keys(HEADERS);
const validId=x=>/^[A-Za-z0-9_-]{1,100}$/.test(x);
const positive=x=>x!==''&&Number.isFinite(Number(x))&&Number(x)>0;
const norm=x=>String(x??'').trim();

export function validateRecipeSnapshot(valueRanges){
 if(!Array.isArray(valueRanges)||valueRanges.length!==names.length)throw Error('range_count');
 const tabs={};
 for(const [i,name] of names.entries()){
  const values=valueRanges[i]?.values;
  if(!Array.isArray(values)||values.length>501||!values.length||!Array.isArray(values[0]))throw Error('row_limit');
  if(values.some(row=>!Array.isArray(row)||row.length>HEADERS[name].length||row.some(c=>!['string','number','boolean'].includes(typeof c)||String(c).length>4000)))throw Error('cell_limit');
  const rows=values.map(row=>HEADERS[name].map((_,j)=>norm(row[j])));
  if(JSON.stringify(rows[0])!==JSON.stringify(HEADERS[name]))throw Error('header_mismatch');
  tabs[name]=rows.slice(1).filter(row=>row.some(Boolean));
 }
 if(JSON.stringify(tabs).length>500000)throw Error('snapshot_limit');
 const products=new Map(),ingredients=new Map(),seen=new Set(),warnings=[];
 for(const row of tabs.Products){
  if(!validId(row[0])||!row[1]||products.has(row[0])||row[4]!==''&&!positive(row[4]))throw Error('product_invalid');
  products.set(row[0],row);
 }
 for(const row of tabs.Ingredients){
  if(!validId(row[0])||!row[1]||!row[2]||ingredients.has(row[0]))throw Error('ingredient_invalid');
  ingredients.set(row[0],row);
 }
 const yields=new Map(),linked=new Set();
 for(const row of tabs.Recipes){
  const [p,v,ingredient,qty,unit,yieldPortions]=row;
  const key=JSON.stringify([p,v,ingredient]),recipeKey=JSON.stringify([p,v]);
  if(!products.has(p)||!ingredients.has(ingredient)||!positive(v)||!Number.isSafeInteger(Number(v))||!positive(qty)||!positive(yieldPortions)||unit!==ingredients.get(ingredient)[2]||seen.has(key))throw Error('recipe_invalid');
  if(yields.has(recipeKey)&&yields.get(recipeKey)!==Number(yieldPortions))throw Error('yield_mismatch');
  yields.set(recipeKey,Number(yieldPortions));seen.add(key);linked.add(p);
 }
 for(const row of tabs['Kitchen SOP'])if(!row[0]||!row[1]||(!products.has(row[0])&&row[0]!=='COMMON'&&!validId(row[0])))throw Error('sop_invalid');
 for(const row of tabs['Premix BOM']){
  if(!validId(row[0])||!row[2]||(row[1]&&(!ingredients.has(row[1])||!positive(row[4])||![[ 'g','kg'],['ml','l'],['nos']].some(group=>group.includes(row[3])&&group.includes(ingredients.get(row[1])[2])))))throw Error('premix_invalid');
 }
 for(const [id,row] of products){
  if(!linked.has(id))warnings.push({id,code:'BOM_MISSING'});
  if(!row[4])warnings.push({id,code:'PRICE_PENDING'});
 }
 return {revision:createHash('sha256').update(JSON.stringify(tabs)).digest('hex'),tabs,counts:{products:products.size,ingredients:ingredients.size,bom:tabs.Recipes.length,sop:tabs['Kitchen SOP'].length,premix:tabs['Premix BOM'].length},warnings};
}

export async function readRecipeSnapshot(env=process.env,makeAuth=options=>new GoogleAuth(options)){
 if(!env.POS_SHEETS_SERVICE_ACCOUNT_JSON)return {status:'not_configured'};
 try{
  const c=JSON.parse(env.POS_SHEETS_SERVICE_ACCOUNT_JSON);
  if(c.type!=='service_account'||typeof c.client_email!=='string'||typeof c.private_key!=='string')return {status:'unavailable'};
  const auth=makeAuth({credentials:{client_email:c.client_email,private_key:c.private_key},scopes:['https://www.googleapis.com/auth/spreadsheets.readonly']});
  const client=await auth.getClient();
  const params=new URLSearchParams({valueRenderOption:'UNFORMATTED_VALUE'});
  for(const name of names)params.append('ranges',"'"+name+"'!A1:"+String.fromCharCode(64+HEADERS[name].length)+'502');
  const response=await client.request({url:'https://sheets.googleapis.com/v4/spreadsheets/'+workbook+'/values:batchGet?'+params,method:'GET',timeout:15000,retry:false});
  try{return {status:'ok',...validateRecipeSnapshot(response.data?.valueRanges)}}
  catch{return {status:'invalid_snapshot'}}
 }catch{return {status:'unavailable'}}
}

// Draft-only, in-process cache. No DB writes, prices, stock postings, or billing changes.
export function createRecipeDraftSync({read=()=>readRecipeSnapshot(),clock=()=>new Date().toISOString()}={}){
 let state={status:'not_started'},running=null;
 async function refresh(){
  if(running)return running;
  running=(async()=>{
   try{
    const result=await read();
    if(result.status!=='ok'){state={status:result.status,checkedAt:clock()};return;}
    state={...result,checkedAt:clock()};
   }catch{state={status:'unavailable',checkedAt:clock()}}
  })();
  try{await running}finally{running=null}
 }
 return {refresh,get:()=>structuredClone(state)};
}
