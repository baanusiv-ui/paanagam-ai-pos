import {GoogleAuth} from 'google-auth-library';

const workbook='15-V17ZEYT0LG7Vo9ZYZKWfWmPWcgtSZZBahWR-SnhMk';
const widths=Object.freeze({Products:9,Ingredients:9,Recipes:10,Purchases:13,Suppliers:8,Stock:9,Expenses:9,Investments:9});
export function validSheetModule(input){
 return !!input&&typeof input==='object'&&Object.keys(input).length===1&&typeof input.module==='string'&&Object.hasOwn(widths,input.module);
}
export function sheetRange(input){
 if(!validSheetModule(input))throw Error('Invalid sheet module');
 return input.module+'!A1:'+String.fromCharCode(64+widths[input.module])+'502';
}
// Dedicated service account, shared only as Viewer of the fixed workbook.
// No domain-wide delegation, arbitrary file IDs, token forwarding or write scope.
export async function pullSheet(input,env=process.env,makeAuth=options=>new GoogleAuth(options)){
 const range=sheetRange(input);
 if(!env.POS_SHEETS_SERVICE_ACCOUNT_JSON)return {status:'not_configured'};
 try{
  const c=JSON.parse(env.POS_SHEETS_SERVICE_ACCOUNT_JSON);
  if(c.type!=='service_account'||typeof c.client_email!=='string'||typeof c.private_key!=='string')throw Error('Invalid service account');
  const auth=makeAuth({credentials:{client_email:c.client_email,private_key:c.private_key},scopes:['https://www.googleapis.com/auth/spreadsheets.readonly']});
  const client=await auth.getClient();
  const r=await client.request({url:'https://sheets.googleapis.com/v4/spreadsheets/'+workbook+'/values/'+encodeURIComponent(range),method:'GET',params:{valueRenderOption:'FORMATTED_VALUE'},timeout:10000,retry:false});
  const rows=r.data?.values??[];
  if(!Array.isArray(rows)||rows.length>501||rows.some(row=>!Array.isArray(row)||row.length>widths[input.module]||row.some(cell=>typeof cell!=='string'&&typeof cell!=='number'&&typeof cell!=='boolean'))||JSON.stringify(rows).length>150000)return {status:'too_large'};
  return {status:'ok',rows};
 }catch{return {status:'unavailable'};}
}
