import {describe,it,expect,vi} from 'vitest';
import {ownerMenuSync} from '../../supabase-runtime/owner-admin.mjs';

describe('committed owner catalogue edits refresh the existing website projection',()=>{
 it('reports the existing refresh acknowledgement once for a committed revision',async()=>{
  const notify=vi.fn().mockResolvedValue('refreshed');
  expect(await ownerMenuSync('editCatalogue',{status:200,result:{version:3}},notify)).toEqual({status:200,result:{version:3,websiteSync:'refreshed'}});
  expect(notify).toHaveBeenCalledOnce();
 });
 it('never refreshes after denial, invalid result or another operation',async()=>{
  const notify=vi.fn();
  for(const [op,response] of [['editCatalogue',{status:403}],['editCatalogue',{status:200,result:{version:'3'}}],['catalogue',{status:200,result:{version:3}}]]){
   expect(await ownerMenuSync(op,response,notify)).toEqual(response);
  }
  expect(notify).not.toHaveBeenCalled();
 });
 it('retains the committed acknowledgement when the website request fails',async()=>{
  const notify=vi.fn().mockRejectedValue(Error('network'));
  expect(await ownerMenuSync('editCatalogue',{status:200,result:{version:3}},notify)).toEqual({status:200,result:{version:3,websiteSync:'unavailable'}});
  expect(notify).toHaveBeenCalledOnce();
 });
});
