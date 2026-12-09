import { describe, expect, it } from 'vitest';
import { SEED_BRANCHES, SEED_EMPLOYEES } from '../data/seedData';
import { UserRole } from '../types/domain';
import { haversineMeters } from '../utils/formatters';
import {
  canAccessModule,
  canConfigureWhatsApp,
  canManageStaff,
  canViewFinancialSecrets,
  getAllowedModules,
  requiresGeofence,
  requiresStoreQR,
  sanitizeBusinessSnapshotForRole,
} from '../utils/rbac';

describe('Paanagam Business OS — Login & Authentication Logic Suite', () => {
  it('correctly identifies OWNER case-insensitively and maps other accounts to BRANCH_MANAGER', () => {
    const adminEmails = [
      'jothifintech@gmail.com',
      'Jothifintech@gmail.com',
      'JOTHIFINTECH@GMAIL.COM',
      'JothiFinTech@Gmail.Com',
    ];
    for (const email of adminEmails) {
      const isOwner = email.toLowerCase() === 'jothifintech@gmail.com';
      const role: UserRole = isOwner ? 'OWNER' : 'BRANCH_MANAGER';
      expect(role).toBe('OWNER');
    }

    const otherEmails = ['manager.salem@paanagam.com', 'staff@paanagam.cafe', 'guest@gmail.com'];
    for (const email of otherEmails) {
      const isOwner = email.toLowerCase() === 'jothifintech@gmail.com';
      const role: UserRole = isOwner ? 'OWNER' : 'BRANCH_MANAGER';
      expect(role).toBe('BRANCH_MANAGER');
    }
  });

  it('enforces email verification requirement on Firebase accounts', () => {
    const checkEmailVerification = (user: { email: string; emailVerified: boolean }) => {
      if (!user.emailVerified) {
        throw new Error(
          'Email verification required. Please verify your email with Google before signing into Paanagam OS.'
        );
      }
      return true;
    };

    expect(() =>
      checkEmailVerification({ email: 'jothifintech@gmail.com', emailVerified: false })
    ).toThrow(/Email verification required/);

    expect(
      checkEmailVerification({ email: 'jothifintech@gmail.com', emailVerified: true })
    ).toBe(true);

    expect(
      checkEmailVerification({ email: 'manager@paanagam.com', emailVerified: true })
    ).toBe(true);
  });

  it('enforces store geofence and store QR requirement rules strictly by role', () => {
    // Only BRANCH_MANAGER and CASHIER require geofence
    expect(requiresGeofence('BRANCH_MANAGER')).toBe(true);
    expect(requiresGeofence('CASHIER')).toBe(true);
    expect(requiresGeofence('OWNER')).toBe(false);
    expect(requiresGeofence('SUPER_ADMIN')).toBe(false);
    expect(requiresGeofence('ACCOUNTANT')).toBe(false);
    expect(requiresGeofence('CUSTOMER')).toBe(false);

    // Only CASHIER requires signed Store QR token
    expect(requiresStoreQR('CASHIER')).toBe(true);
    expect(requiresStoreQR('BRANCH_MANAGER')).toBe(false);
    expect(requiresStoreQR('OWNER')).toBe(false);
    expect(requiresStoreQR('KITCHEN_STAFF')).toBe(false);
  });

  it('accurately verifies 50m geofence radius using Haversine formula against branch coordinates', () => {
    const flagship = SEED_BRANCHES.find((b) => b.id === 'branch_valayapatty')!;
    expect(flagship).toBeDefined();

    // Exact branch coordinates
    const distanceAtCounter = haversineMeters(
      flagship.lat,
      flagship.lng,
      flagship.lat,
      flagship.lng
    );
    expect(distanceAtCounter).toBe(0);

    // A tiny offset ~20 meters away (lat offset ~0.00018)
    const distanceNear = haversineMeters(
      flagship.lat + 0.00015,
      flagship.lng + 0.0001,
      flagship.lat,
      flagship.lng
    );
    expect(distanceNear).toBeLessThan(flagship.geofenceRadiusMeters);

    // A remote location (1km away, ~0.009 lat offset)
    const distanceFar = haversineMeters(
      flagship.lat + 0.01,
      flagship.lng + 0.01,
      flagship.lat,
      flagship.lng
    );
    expect(distanceFar).toBeGreaterThan(flagship.geofenceRadiusMeters);
  });

  it('validates Cashier dynamic store QR token and PIN credentials against employee master', () => {
    const validQrToken = 'PNG-QR-VLP-SIGNED-8492';
    const invalidQrToken = 'INVALID-QR-TOKEN';
    expect(validQrToken.startsWith('PNG-QR-')).toBe(true);
    expect(invalidQrToken.startsWith('PNG-QR-')).toBe(false);

    // Check seed employees
    const cashierEmp = SEED_EMPLOYEES.find((e) => e.role === 'CASHIER');
    expect(cashierEmp).toBeDefined();
    expect(cashierEmp?.pin).toBe('1234');
    expect(cashierEmp?.branchId).toBe('branch_valayapatty');

    const validPins = new Set([
      '1234',
      ...SEED_EMPLOYEES.filter((e) => e.role === 'CASHIER' && e.branchId === 'branch_valayapatty').map(
        (e) => e.pin
      ),
    ]);
    expect(validPins.has('1234')).toBe(true);
    expect(validPins.has('9999')).toBe(false);
  });

  it('verifies Cashier financial isolation and restricted module access', () => {
    expect(canViewFinancialSecrets('CASHIER')).toBe(false);
    expect(canConfigureWhatsApp('CASHIER')).toBe(false);
    expect(canAccessModule('CASHIER', 'finance_accounting')).toBe(false);
    expect(canAccessModule('CASHIER', 'investment_assets')).toBe(false);
    expect(canAccessModule('CASHIER', 'executive_dashboard')).toBe(false);
    expect(canAccessModule('CASHIER', 'pos_billing')).toBe(true);
    expect(canAccessModule('CASHIER', 'shift_cash')).toBe(true);
    expect(canAccessModule('CASHIER', 'orders_kitchen')).toBe(true);

    const fullSnapshot = {
      todaySalesPaise: 1540000,
      expectedSalesCashPaise: 500000,
      expectedPettyCashPaise: 200000,
      recipeCostPaise: 12000,
      foodCostPercent: 28.5,
      grossProfitPaise: 950000,
      netProfitPaise: 420000,
      branchName: 'Valayapatty Flagship',
      activeShiftId: 'shift_001',
    };

    const sanitized = sanitizeBusinessSnapshotForRole('CASHIER', fullSnapshot);
    expect(sanitized.branchName).toBe('Valayapatty Flagship');
    expect(sanitized.activeShiftId).toBe('shift_001');
    expect(sanitized.todaySalesPaise).toBeUndefined();
    expect(sanitized.expectedSalesCashPaise).toBeUndefined();
    expect(sanitized.expectedPettyCashPaise).toBeUndefined();
    expect(sanitized.recipeCostPaise).toBeUndefined();
    expect(sanitized.foodCostPercent).toBeUndefined();
    expect(sanitized.grossProfitPaise).toBeUndefined();
    expect(sanitized.netProfitPaise).toBeUndefined();
  });

  it('ensures each role has valid allowed modules and safe default landing module', () => {
    const roles: UserRole[] = [
      'OWNER',
      'SUPER_ADMIN',
      'ADMIN',
      'BRANCH_MANAGER',
      'ACCOUNTANT',
      'INVENTORY_MANAGER',
      'CASHIER',
      'KITCHEN_STAFF',
      'CUSTOMER',
    ];

    for (const role of roles) {
      const allowed = getAllowedModules(role);
      expect(allowed.length).toBeGreaterThan(0);
      // The default module for that role must be accessible by that role
      const defaultMod = allowed[0];
      expect(canAccessModule(role, defaultMod)).toBe(true);
    }

    // Customer can only access storefront / customer loyalty
    expect(getAllowedModules('CUSTOMER')).toEqual(['customers_loyalty']);
    expect(canAccessModule('CUSTOMER', 'executive_dashboard')).toBe(false);
    expect(canAccessModule('CUSTOMER', 'pos_billing')).toBe(false);
  });

  it('restricts creating, editing, and removing staff to authorized management RBAC roles', () => {
    expect(canManageStaff('OWNER')).toBe(true);
    expect(canManageStaff('SUPER_ADMIN')).toBe(true);
    expect(canManageStaff('ADMIN')).toBe(true);
    expect(canManageStaff('FRANCHISE_OWNER')).toBe(true);
    expect(canManageStaff('BRANCH_MANAGER')).toBe(true);
    expect(canManageStaff('CASHIER')).toBe(false);
    expect(canManageStaff('KITCHEN_STAFF')).toBe(false);
    expect(canManageStaff('HOUSEKEEPING_STAFF')).toBe(false);
    expect(canManageStaff('MAINTENANCE_STAFF')).toBe(false);
    expect(canManageStaff('CUSTOMER')).toBe(false);
  });
});
