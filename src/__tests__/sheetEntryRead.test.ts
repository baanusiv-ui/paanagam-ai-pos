import {describe,it,expect} from 'vitest';
import {pullSheet,validSheetModule,sheetRange} from '../../supabase-runtime/sheet-entry.mjs';
describe('private Google workbook read boundary',()=>{
 it('accepts only approved module and no arbitrary workbook or range',()=>{
  expect(sheetRange({module:'Products'})).toBe('Products!A1:I502');
  for(const input of [{module:'Readme'},{module:'__proto__'},{module:'Products',spreadsheetId:'other'},null])expect(validSheetModule(input)).toBe(false);
 });
 it('fails closed without configuration and uses a read-only scope and fixed URL',async()=>{
  expect(await pullSheet({module:'Products'},{})).toEqual({status:'not_configured'});
  const result=await pullSheet({module:'Products'},{POS_SHEETS_SERVICE_ACCOUNT_JSON:JSON.stringify({type:'service_account',client_email:'fixture@example.invalid',private_key:'fixture'})},((options:any)=>{
   expect(options.scopes).toEqual(['https://www.googleapis.com/auth/spreadsheets.readonly']);
   return {getClient:async()=>({request:async (request:{method:string;url:string})=>{
    expect(request.method).toBe('GET');
    expect(request.url).toContain('/15-V17ZEYT0LG7Vo9ZYZKWfWmPWcgtSZZBahWR-SnhMk/values/Products!A1%3AI502');
    return {data:{values:[['Product ID']]}};
   }})};
  }) as any);
  expect(result).toEqual({status:'ok',rows:[['Product ID']]});
 });
});
