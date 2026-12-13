import {describe,it,expect} from 'vitest';
import {zipSync,strToU8} from 'fflate';
import {buildWorkbook,buildPlanningWorkbook,readWorkbookParts} from '../engines/recipeXlsx';
const row={recipeId:'r1',version:1,servings:25,orderType:'DINE_IN' as const,sizeVariant:'REGULAR' as const,includeOptional:false};
describe('Bounded native XLSX worksheet',()=>{
 it('creates a native workbook ZIP with required OOXML parts and typed planning cells',()=>{
  const bytes=buildPlanningWorkbook(row);
  const parts=readWorkbookParts(bytes);
  expect(parts.get('xl/workbook.xml')).toContain('RecipePlan');
  expect(parts.get('xl/worksheets/sheet1.xml')).toContain('<c r="C2"><v>25</v></c>');
  expect(parts.get('[Content_Types].xml')).toContain('spreadsheetml.sheet.main+xml');
 });
 it('exports literal text, not formulas, and escapes XML',()=>{
  const xml=readWorkbookParts(buildWorkbook([['=1+1','A&B',3]])).get('xl/worksheets/sheet1.xml')!;
  expect(xml).toContain('t="inlineStr"');expect(xml).toContain('=1+1');expect(xml).toContain('A&amp;B');expect(xml).not.toContain('<f>');
 });
 it('rejects missing parts, macros, invalid input and oversized expanded archive',()=>{
  expect(()=>readWorkbookParts(strToU8('not a zip'))).toThrow();
  expect(()=>readWorkbookParts(zipSync({'xl/vbaProject.bin':strToU8('x')}))).toThrow();
  expect(()=>readWorkbookParts(zipSync({'xl/sharedStrings.xml':strToU8('x'.repeat(2*1024*1024+1))}))).toThrow();
  expect(()=>readWorkbookParts(zipSync({'xl/workbook.xml':strToU8('x')}))).toThrow();
 });
});
