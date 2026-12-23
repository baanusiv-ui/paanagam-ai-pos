import {describe,it,expect} from 'vitest';
import {previewRows,previewSheet} from '../plugins/express-cashier/SheetEntryPreview';
const head=['Product ID','Product Name','Tamil Name','Category','Selling Price INR','Action'];
const product=['prod_filter_kaapi','Filter Coffee','ஃபில்டர் காபி','Coffee','20','REVIEW'];
describe('sheet entry draft validation',()=>{
 it('accepts native sheet rows and pasted rows without posting',()=>{
  expect(previewRows('Products',[head,product])[0].errors).toEqual([]);
  expect(previewSheet('Products',[head,product].map(r=>r.join('\t')).join('\n'))[0].errors).toEqual([]);
 });
 it('rejects duplicates, decimal precision errors and formula-like content',()=>{
  const other=[...product];other[1]=' filter COFFEE ';other[4]='20.005';
  const bad=[...product];bad[1]='=HYPERLINK()';
  const rows=previewRows('Products',[head,product,other,bad]);
  expect(rows[0].errors).toContain('Duplicate within this paste');
  expect(rows[1].errors).toContain('Duplicate within this paste');
  expect(rows[1].errors).toContain('Price must be in INR with up to two decimals');
  expect(rows[2].errors).toContain('Unsupported cell content');
 });
 it('rejects invalid transaction dates',()=>{
  const h=['Invoice Reference','Line Reference','Date','Supplier ID','Ingredient ID','Quantity','Purchase Unit','Unit Rate INR','Batch','Expiry'];
  const row=['invoice-1','1','2026-02-30','supplier','ingredient','5','kg','800','batch','2026-03-01'];
  expect(previewRows('Purchases',[h,row])[0].errors).toContain('Use a valid YYYY-MM-DD Date');
 });
 it('fails closed for malformed headers and oversized drafts',()=>{
  expect(()=>previewRows('Products',[['Name'],product])).toThrow();
  expect(()=>previewRows('Products',[head,...Array.from({length:501},()=>product)])).toThrow();
 });
});
