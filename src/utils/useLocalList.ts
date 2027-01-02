import { useEffect, useState } from 'react';

// These register-local lists never replace the authenticated outlet catalogue.
export function useLocalList<T>(name: string) {
  const key = 'pos.os.v1.' + name;
  const state = useState<T[]>(() => {
    try {
      const rows = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(rows) ? rows : [];
    } catch { return []; }
  });
  const rows = state[0];
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(rows)); }
    catch { console.warn('Unable to save register list', name); }
  }, [key, name, rows]);
  return state;
}
