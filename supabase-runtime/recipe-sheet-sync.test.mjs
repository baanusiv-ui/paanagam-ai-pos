import {describe,it,expect,vi} from 'vitest';
import {HEADERS,validateRecipeSnapshot,readRecipeSnapshot,createRecipeDraftSync} from './recipe-sheet-sync.mjs';

const sample=()=>Object.entries(HEADERS).map(([name,header])=>({values:[header,...({
 Products:[['p1','Coffee','காபி','Drink','','REVIEW']],
 Ingredients:[['i1','Milk','ml','Raw materials']],
 Recipes:[['p1',1,'i1',150,'ml',1,'REVIEW']],
 'Kitchen SOP':[['p1','Coffee','Milk','Heat','Serve','Milk']],
 'Premix BOM':[['pm1','i1','Milk','ml',150,'REVIEW']]
 }[name])]}));

describe('recipe draft sync',()=>{
 it('validates linked draft rows, warns on pending price and hashes changes',()=>{
  const a=validateRecipeSnapshot(sample());
  expect(a.counts).toEqual({products:1,ingredients:1,bom:1,sop:1,premix:1});
  expect(a.warnings).toContainEqual({id:'p1',code:'PRICE_PENDING'});
  const b=sample();b[2].values[1][3]=160;
  expect(validateRecipeSnapshot(b).revision).not.toBe(a.revision);
  expect(validateRecipeSnapshot(sample()).revision).toBe(a.revision);
 });
 it('rejects duplicate ingredient ids, duplicate BOM lines, unit mismatch and broken links',()=>{
  const a=sample();a[1].values.push(a[1].values[1]);expect(()=>validateRecipeSnapshot(a)).toThrow('ingredient_invalid');
  const b=sample();b[2].values.push(b[2].values[1]);expect(()=>validateRecipeSnapshot(b)).toThrow('recipe_invalid');
  const c=sample();c[2].values[1][4]='g';expect(()=>validateRecipeSnapshot(c)).toThrow('recipe_invalid');
  const d=sample();d[2].values[1][2]='missing';expect(()=>validateRecipeSnapshot(d)).toThrow('recipe_invalid');
 });
 it('rejects header changes, invalid quantities and excessive rows',()=>{
  const a=sample();a[0].values[0]=['unexpected'];expect(()=>validateRecipeSnapshot(a)).toThrow('header_mismatch');
  const b=sample();b[2].values[1][3]=0;expect(()=>validateRecipeSnapshot(b)).toThrow('recipe_invalid');
  const c=sample();c[0].values.push(...Array.from({length:501},()=>[]));expect(()=>validateRecipeSnapshot(c)).toThrow('row_limit');
 });
 it('uses one fixed-workbook read-only request and no credentials fails closed',async()=>{
  expect(await readRecipeSnapshot({})).toEqual({status:'not_configured'});
  const request=vi.fn(async()=>({data:{valueRanges:sample()}}));
  const makeAuth=vi.fn(()=>({getClient:async()=>({request})}));
  const env={POS_SHEETS_SERVICE_ACCOUNT_JSON:JSON.stringify({type:'service_account',client_email:'test@example.invalid',private_key:'test-only'})};
  expect((await readRecipeSnapshot(env,makeAuth)).status).toBe('ok');
  expect(makeAuth.mock.calls[0][0].scopes).toEqual(['https://www.googleapis.com/auth/spreadsheets.readonly']);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0].method).toBe('GET');
 });
 it('does not expose stale data after an unsuccessful refresh',async()=>{
  const read=vi.fn().mockResolvedValueOnce({status:'ok',...validateRecipeSnapshot(sample())}).mockResolvedValueOnce({status:'unavailable'});
  const cache=createRecipeDraftSync({read,clock:()=> '2026-12-24T00:00:00Z'});
  await cache.refresh();expect(cache.get().tabs.Products[0][0]).toBe('p1');
  await cache.refresh();expect(cache.get()).toEqual({status:'unavailable',checkedAt:'2026-12-24T00:00:00Z'});
 });
});
