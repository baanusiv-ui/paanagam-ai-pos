import {describe,expect,it,vi} from 'vitest';
import {approvedProductPhoto,resolveProductPhoto} from './approvedProductPhoto';

describe('explicit product photo binding',()=>{
  it('returns only the owner-approved Filter Coffee asset',()=>{
    expect(approvedProductPhoto('prod_filter_kaapi')).toContain('filter_coffee_owner_20261229.jpg');
    expect(approvedProductPhoto('hot_masala')).toBe('');
    expect(approvedProductPhoto()).toBe('');
  });
});

it('overrides only the canonical product and preserves other images',()=>{
  const fallback=vi.fn(()=>'/legacy-fallback.jpg');
  expect(resolveProductPhoto('prod_filter_kaapi','/old.jpg',fallback)).toBe(approvedProductPhoto('prod_filter_kaapi'));
  expect(resolveProductPhoto('other','/old.jpg',fallback)).toBe('/old.jpg');
  expect(fallback).not.toHaveBeenCalled();
  expect(resolveProductPhoto('other',undefined,fallback)).toBe('/legacy-fallback.jpg');
  expect(fallback).toHaveBeenCalledTimes(1);
});
