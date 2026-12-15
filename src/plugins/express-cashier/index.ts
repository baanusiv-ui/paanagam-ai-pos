import type { UserRole } from '../../types/domain';

export { ExpressCashier } from './ExpressCashier';

/** The plugin is opt-in, cashier-only, and never replaces the shared rehearsal build. */
export function usesExpressCashier(
  role: UserRole,
  sharedRehearsal: boolean,
  flag: string | undefined = import.meta.env.VITE_EXPRESS_CASHIER,
): boolean {
  return flag === 'true' && role === 'CASHIER' && !sharedRehearsal;
}
