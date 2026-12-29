import {describe,expect,it} from 'vitest';
import {approvedProductPhoto} from './approvedProductPhoto';

describe('explicit product photo binding',()=>{
  it('returns only the owner-approved Filter Coffee asset',()=>{
    expect(approvedProductPhoto('prod_filter_kaapi')).toContain('filter_coffee_owner_20261229.jpg');
    expect(approvedProductPhoto('hot_masala')).toBe('');
    expect(approvedProductPhoto()).toBe('');
  });
});
