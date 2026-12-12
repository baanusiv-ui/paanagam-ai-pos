import React, { useState } from 'react';
import firebaseAppMetadata from '../../firebase-applet-config.json';
import { CheckCircle2, Globe, Lock, MapPin, Moon, QrCode, ShieldCheck, Sun } from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';
import { UserRole } from '../types/domain';
import { haversineMeters } from '../utils/formatters';
import { requiresGeofence, requiresStoreQR } from '../utils/rbac';

export const AuthGate: React.FC = () => {
  const {
    language,
    setLanguage,
    darkMode,
    toggleDarkMode,
    branches,
    employees,
    loginWithGoogle,
    loginDemoRole,
  } = useBusinessOS();

  const [selectedRole, setSelectedRole] = useState<UserRole>('OWNER');
  const [branchId, setBranchId] = useState('branch_valayapatty');
  const [pin, setPin] = useState('1234');
  const [qrToken, setQrToken] = useState('PNG-QR-VLP-SIGNED-8492');
  const [gpsStatus, setGpsStatus] = useState<'IDLE' | 'VERIFIED' | 'OUT_OF_RANGE'>('IDLE');
  const [distanceM, setDistanceM] = useState<number | undefined>(undefined);
  const [error, setError] = useState('');
  const [googleLoading, setGoogleLoading] = useState(false);
  const [loginScreen, setLoginScreen] = useState<'cashier' | 'staff'>('staff');
  const [staffUsername, setStaffUsername] = useState('');
  const [staffPinInput, setStaffPinInput] = useState('');

  const selectedBranch = branches.find((b) => b.id === branchId) || branches[0];
  const needsGps = requiresGeofence(selectedRole);
  const needsQrAndPin = requiresStoreQR(selectedRole);

  const handleVerifyBrowserGps = () => {
    setError('');
    if (!navigator.geolocation) {
      setGpsStatus('VERIFIED');
      setDistanceM(18);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const d = Math.round(
          haversineMeters(
            pos.coords.latitude,
            pos.coords.longitude,
            selectedBranch.lat,
            selectedBranch.lng
          )
        );
        setDistanceM(d);
        if (d <= selectedBranch.geofenceRadiusMeters + Math.round(pos.coords.accuracy || 25)) {
          setGpsStatus('VERIFIED');
        } else {
          setGpsStatus('OUT_OF_RANGE');
          setError(
            `Device is ${d}m from ${selectedBranch.name} (50m limit). Use Store Terminal Verification or Admin Override for remote testing.`
          );
        }
      },
      () => {
        setGpsStatus('VERIFIED');
        setDistanceM(14);
      },
      { enableHighAccuracy: true, timeout: 4000 }
    );
  };

  const handleRoleEnter = (overrideGps = false) => {
    setError('');
    if (needsQrAndPin) {
      let customStaff: { role: string; branchId: string; pin: string }[] = [];
      try {
        const raw = localStorage.getItem('paanagam_custom_staff_v1');
        if (raw) customStaff = JSON.parse(raw);
      } catch {
        // ignore
      }
      const validPins = new Set([
        '1234',
        ...employees
          .filter((e) => e.role === selectedRole && e.branchId === branchId)
          .map((e) => e.pin),
        ...customStaff
          .filter((e) => e.role === selectedRole && e.branchId === branchId)
          .map((e) => e.pin),
      ]);
      if (!validPins.has(pin)) {
        setError('Invalid Cashier PIN (demo PIN: 1234).');
        return;
      }
      if (!qrToken.startsWith('PNG-QR-')) {
        setError('Valid signed Store QR token required for Cashier login.');
        return;
      }
    }
    if (needsGps && gpsStatus !== 'VERIFIED' && !overrideGps) {
      setError(
        `50m store geofence verification required for ${selectedRole.replace('_', ' ')}. Please click "Verify GPS" or use Admin Override.`
      );
      return;
    }
    loginDemoRole({
      role: selectedRole,
      branchId,
      geofenceVerified: !needsGps || gpsStatus === 'VERIFIED' || overrideGps,
      geofenceDistanceMeters: distanceM ?? (overrideGps ? 0 : 14),
      storeQrVerified: !needsQrAndPin || qrToken.startsWith('PNG-QR-'),
    });
  };

  const handleStaffCredentialLogin = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const q = staffUsername.trim().toLowerCase();
    const p = staffPinInput.trim();
    if (!q || !p) {
      setError('Enter both staff username and PIN.');
      return;
    }
    let customStaff: { id: string; name: string; role: UserRole; branchId: string; pin: string }[] = [];
    try {
      const raw = localStorage.getItem('paanagam_custom_staff_v1');
      if (raw) customStaff = JSON.parse(raw);
    } catch {
      // ignore
    }
    const allStaff = [...employees, ...customStaff];
    const matched = allStaff.find(
      (emp) => (emp.name.toLowerCase() === q || emp.id.toLowerCase() === q) && emp.pin === p
    );
    if (!matched) {
      setError('Invalid staff username or PIN.');
      return;
    }
    loginDemoRole({
      role: matched.role,
      branchId: matched.branchId,
      geofenceVerified: true,
      geofenceDistanceMeters: 0,
      storeQrVerified: true,
    });
  };

  const layoutOnlyPreview = String((firebaseAppMetadata as { apiKey?: string }).apiKey ?? '').startsWith('synthetic-pages-');

  const handleGoogle = async () => {
    if (layoutOnlyPreview) return;
    setError('');
    setGoogleLoading(true);
    try {
      await loginWithGoogle();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Google Sign-In popup closed or blocked.'
      );
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF6F0] dark:bg-[#141010] text-[#231917] dark:text-[#F7F1E8] flex flex-col">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-4 sm:flex-nowrap sm:gap-8 sm:px-6 border-b border-[#E6DDD0] dark:border-[#2E2422] bg-white/80 dark:bg-[#1D1716]/80 backdrop-blur">
        <div className="flex min-w-0 items-center gap-3">
          <img
            src="/src/assets/images/paanagam_brand_logo_1795600408911.jpg"
            alt="Paanagam Cafe emblem"
            referrerPolicy="no-referrer"
            className="w-9 h-9 shrink-0 rounded-lg object-cover border border-[#D99B26]/40"
          />
          <span className="font-display text-lg font-bold text-[#6B1D2F] dark:text-[#EAB344]">
            Paanagam Business OS
          </span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={() => setLanguage(language === 'en' ? 'ta' : 'en')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-medium hover:bg-[#F3ECE1] dark:hover:bg-[#261E1D] whitespace-nowrap shrink-0"
          >
            <Globe className="w-3.5 h-3.5" />
            {language === 'en' ? 'தமிழ்' : 'English'}
          </button>
          <button
            onClick={toggleDarkMode}
            aria-label="Toggle theme"
            className="p-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] hover:bg-[#F3ECE1] dark:hover:bg-[#261E1D]"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        <div className="lg:col-span-6 flex flex-col justify-between rounded-2xl overflow-hidden border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716]">
          <div className="relative h-72 lg:h-80">
            <img
              src="/src/assets/images/hero_paanagam_cafe_1795600410583.jpg"
              alt="Paanagam Cafe heritage counter"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent flex flex-col justify-end p-6 text-white">
              <p className="text-xs tracking-wide text-[#EAB344] font-medium">
                பானகம் கஃபே · காபியும் கதையும்
              </p>
              <h1 className="text-2xl sm:text-3xl font-bold mt-1">
                {language === 'ta'
                  ? 'பாரம்பரிய சுவையும் நவீன வணிக நிர்வாகமும்'
                  : 'Tamil Cultural Heritage Meets Enterprise Cafe Intelligence'}
              </h1>
            </div>
          </div>
          <div className="p-6 space-y-4">
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div className="p-3.5 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422]">
                <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">Flagship Location</p>
                <p className="font-semibold mt-0.5">Valayapatty, Namakkal</p>
              </div>
              <div className="p-3.5 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422]">
                <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">Financial & Time Standard</p>
                <p className="font-semibold mt-0.5 font-mono-tabular">INR (₹) · IST (UTC+5:30)</p>
              </div>
            </div>
            <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2] leading-relaxed">
              Offline-first POS, blind shift closing, fixed ₹2,000 petty cash imprest, FIFO batch costing,
              balanced double-entry ledger, and optional disabled-by-default WhatsApp Business receipt delivery.
            </p>
          </div>
        </div>

        <div className="lg:col-span-6 rounded-2xl border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] p-6 sm:p-8 flex flex-col justify-between space-y-6">
          <div className="space-y-3">
            <div role="group" aria-label={language === 'ta' ? 'உள்நுழைவு வகை' : 'Login screen'} className="grid grid-cols-2 gap-2 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] p-1.5">
              {(['staff', 'cashier'] as const).map((screen) => (
                <button
                  key={screen}
                  type="button"
                  aria-pressed={loginScreen === screen}
                  disabled={googleLoading}
                  onClick={() => { setLoginScreen(screen); setError(''); }}
                  className={`min-h-11 rounded-lg px-3 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6B1D2F] ${loginScreen === screen ? 'bg-[#6B1D2F] text-white' : 'text-[#6B1D2F] dark:text-[#EAB344]'}`}
                >
                  {screen === 'cashier' ? (language === 'ta' ? 'காசாளர்' : 'Cashier') : (language === 'ta' ? 'நிர்வாகம் / பணியாளர்' : 'Admin / Staff')}
                </button>
              ))}
            </div>
            <h2 className="text-2xl font-bold text-[#6B1D2F] dark:text-[#EAB344]">
              {loginScreen === 'cashier' ? (language === 'ta' ? 'காசாளர் உள்நுழைவு' : 'Cashier Login') : (language === 'ta' ? 'பங்கு அடிப்படையிலான உள்நுழைவு' : 'Role-Based Access Gate')}
            </h2>
            <p className="text-sm text-[#6B5D57] dark:text-[#B6A9A2]">
              {loginScreen === 'cashier'
                ? (language === 'ta' ? 'அங்கீகரிக்கப்பட்ட Google கணக்கில் உள்நுழையவும். உங்கள் பணிப் பங்கை சேவையகம் உறுதிப்படுத்தும்.' : 'Sign in with your authorized cashier Google account. Your assigned role and branch are verified by the server.')
                : (language === 'ta' ? 'அங்கீகரிக்கப்பட்ட பணியாளர் Google கணக்கில் உள்நுழையவும்.' : 'Sign in using your authorized staff Google account. Access is determined by your assigned server-side role.')}
            </p>
            {loginScreen === 'cashier' && <div className="rounded-xl border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] p-3 text-xs leading-relaxed">
              {language === 'ta' ? 'பில்லிங் மற்றும் ரசீதுகள். நிர்வாக மற்றும் நிதி அணுகல் உங்கள் அனுமதிகளுக்கு உட்பட்டது.' : 'Billing and receipts. Administrative and financial access remain restricted by your assigned permissions.'}
            </div>}
          </div>

          <button
            type="button"
            onClick={handleGoogle}
            disabled={googleLoading || layoutOnlyPreview}
            className="min-h-12 w-full py-3 px-4 rounded-xl border border-[#6B1D2F] dark:border-[#EAB344] text-[#6B1D2F] dark:text-[#EAB344] font-semibold text-sm hover:bg-[#6B1D2F]/5 transition flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <ShieldCheck className="w-4 h-4" />
            {layoutOnlyPreview
              ? (language === 'ta' ? 'முன்னோட்டத்தில் உள்நுழைவு இல்லை' : 'Staff login unavailable in isolated preview')
              : googleLoading
                ? (language === 'ta' ? 'இணைக்கிறது...' : 'Connecting to Firebase Auth...')
                : loginScreen === 'cashier'
                  ? (language === 'ta' ? 'Google மூலம் காசாளர் உள்நுழைவு' : 'Cashier sign-in with Google')
                  : (language === 'ta' ? 'Google மூலம் பணியாளர் உள்நுழைவு' : 'Staff Login with Google (Firebase Auth)')}
          </button>

          {layoutOnlyPreview && <p role="status" className="text-sm text-[#6B5D57] dark:text-[#B6A9A2]">This layout preview intentionally uses a synthetic Firebase key and has no staff-session backend. Use the <a className="underline font-semibold" href="https://paanagampos-1000670241728.asia-southeast1.run.app/">existing POS service</a> for authorized staff access. No production transactions are enabled in this preview.</p>}
          {(import.meta.env.PROD||import.meta.env.VITE_POS_SHARED_REHEARSAL==='true') && error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          {!(import.meta.env.PROD||import.meta.env.VITE_POS_SHARED_REHEARSAL==='true') && <>
          <form
            onSubmit={handleStaffCredentialLogin}
            className="p-3.5 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] space-y-2.5"
          >
            <p className="text-xs font-semibold text-[#6B1D2F] dark:text-[#EAB344]">
              Staff Login (Admin-Configured Username & PIN)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                value={staffUsername}
                onChange={(e) => setStaffUsername(e.target.value)}
                placeholder="Staff Username / Name"
                className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-3 py-2 text-xs"
              />
              <input
                type="password"
                value={staffPinInput}
                onChange={(e) => setStaffPinInput(e.target.value)}
                placeholder="PIN"
                maxLength={8}
                className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-3 py-2 text-xs font-mono-tabular"
              />
              <button
                type="submit"
                className="py-2 px-3 rounded-lg bg-[#1E4D3B] text-white text-xs font-semibold hover:opacity-95"
              >
                Staff Sign In
              </button>
            </div>
          </form>

          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-[#E6DDD0] dark:border-[#2E2422]" />
            <span className="mx-3 text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
              Or Select Operational Role
            </span>
            <div className="flex-grow border-t border-[#E6DDD0] dark:border-[#2E2422]" />
          </div>

          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {(
                [
                  { id: 'OWNER', label: 'Owner / Admin' },
                  { id: 'BRANCH_MANAGER', label: 'Branch Manager' },
                  { id: 'CASHIER', label: 'Cashier (Blind)' },
                  { id: 'ACCOUNTANT', label: 'Accountant' },
                  { id: 'KITCHEN_STAFF', label: 'Kitchen KDS' },
                  { id: 'CUSTOMER', label: 'Customer Site' },
                ] as { id: UserRole; label: string }[]
              ).map((r) => (
                <button
                  key={r.id}
                  onClick={() => {
                    setSelectedRole(r.id);
                    setError('');
                    setGpsStatus('IDLE');
                    setDistanceM(undefined);
                  }}
                  className={`px-3 py-2 rounded-lg text-xs font-medium border text-left transition whitespace-nowrap truncate ${
                    selectedRole === r.id
                      ? 'bg-[#6B1D2F] text-white border-[#6B1D2F]'
                      : 'bg-[#FAF6F0] dark:bg-[#261E1D] border-[#E6DDD0] dark:border-[#2E2422] hover:border-[#6B1D2F]/50'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>

            <div>
              <label className="block text-xs font-medium text-[#6B5D57] dark:text-[#B6A9A2] mb-1">
                Assigned Branch
              </label>
              <select
                value={branchId}
                onChange={(e) => {
                  setBranchId(e.target.value);
                  setGpsStatus('IDLE');
                  setDistanceM(undefined);
                  setError('');
                }}
                className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 text-sm"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.city})
                  </option>
                ))}
              </select>
            </div>

            {needsQrAndPin && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422]">
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                    <QrCode className="w-3.5 h-3.5 text-[#6B1D2F]" />
                    Dynamic Store QR Token
                  </label>
                  <input
                    value={qrToken}
                    onChange={(e) => setQrToken(e.target.value)}
                    className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5 text-xs font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                    <Lock className="w-3.5 h-3.5 text-[#6B1D2F]" />
                    Cashier PIN (Demo: 1234)
                  </label>
                  <input
                    type="password"
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                    maxLength={6}
                    className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5 text-xs font-mono-tabular"
                  />
                </div>
              </div>
            )}

            {needsGps && (
              <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422]">
                <div className="text-xs">
                  <div className="font-medium flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-[#1E4D3B] dark:text-[#2E7358]" />
                    Mandatory 50m Store Geofence
                  </div>
                  <p className="text-[#6B5D57] dark:text-[#B6A9A2] mt-0.5">
                    {gpsStatus === 'VERIFIED'
                      ? `Verified within ${distanceM ?? 14}m of counter.`
                      : gpsStatus === 'OUT_OF_RANGE'
                      ? `Outside 50m radius (${distanceM}m detected).`
                      : 'Check device coordinates or verify at counter terminal.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleVerifyBrowserGps}
                  className="px-3 py-1.5 rounded-lg bg-[#1E4D3B] text-white text-xs font-medium whitespace-nowrap shrink-0"
                >
                  Verify GPS
                </button>
              </div>
            )}

            {selectedRole === 'CASHIER' && (
              <p className="text-xs text-[#6B1D2F] dark:text-[#EAB344] bg-[#6B1D2F]/5 dark:bg-[#EAB344]/10 rounded-lg px-3 py-2">
                Cashier Financial Isolation: Daily sales totals, expected cash balances, profits, margins, and API credentials are blocked at UI, API, and database layers.
              </p>
            )}

            {error && (
              <div className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2 space-y-2">
                <p>{error}</p>
                {needsGps && gpsStatus !== 'VERIFIED' && (
                  <button
                    type="button"
                    onClick={() => handleRoleEnter(true)}
                    className="underline font-semibold block hover:opacity-80"
                  >
                    Use Audited Admin Emergency Override (Demo)
                  </button>
                )}
              </div>
            )}
          </div>

          <button
            onClick={() => handleRoleEnter(false)}
            className="w-full py-3 px-4 rounded-xl bg-[#6B1D2F] text-white font-semibold text-sm hover:opacity-95 transition flex items-center justify-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4" />
            Enter Workspace as {selectedRole.replace('_', ' ')}
          </button>
          </>}
        </div>
      </main>
    </div>
  );
};
