import {describe,expect,it} from 'vitest';
import {coffeeBatchCalculation,coffeeLocalPreparationTime,coffeePreparationUtc,coffeeExpiryFromPreparation} from './coffeeReleaseForm';
describe('simple owner coffee batch entry',()=>{
 it('derives water, expected yield and exact cup count from powder and measured output',()=>{
  expect(coffeeBatchCalculation('100','320')).toMatchObject({waterMl:500,expectedMl:320,expectedCups:16,actualCups:16,remainderMl:0,error:''});
  expect(coffeeBatchCalculation('100','260','3')).toMatchObject({waterMl:500,expectedMl:320,actualYieldMl:320,expectedBulkMl:260,actualCups:16,pendingCups:3,bulkCups:13,error:''});
  expect(coffeeBatchCalculation('50','160')).toMatchObject({waterMl:250,expectedMl:160,actualCups:8,error:''});
  expect(coffeeBatchCalculation('33','99')).toMatchObject({waterMl:165,expectedMl:105.6,actualCups:4,remainderMl:19,error:''});
 });
 it('does not assume the expected yield is the physical measurement',()=>{
  expect(coffeeBatchCalculation('100','','3')).toMatchObject({expectedBulkMl:260,actualCups:0});
  expect(coffeeBatchCalculation('100','')).toMatchObject({waterMl:500,expectedMl:320,actualCups:0,error:'Enter the actual measured decoction still in the container.'});
  expect(coffeeBatchCalculation('100','18').error).toContain('At least 20');
  expect(coffeeBatchCalculation('100','360').error).toContain('exceeds');
  expect(coffeeBatchCalculation('','260').error).toContain('powder');
 });
 it('uses explicit IST and computes the existing 48-hour expiry',()=>{
  const now=new Date('2026-01-01T13:30:00.000Z');
  expect(coffeeLocalPreparationTime(now)).toBe('2026-01-01T19:00');
  expect(coffeePreparationUtc('2026-01-01T19:00')).toBe('2026-01-01T13:30:00.000Z');
  expect(coffeeExpiryFromPreparation('2026-01-01T19:00')).toBe('2026-01-03T13:30:00.000Z');
  expect(coffeePreparationUtc('2026-02-30T19:00')).toBe('');
 });
});
