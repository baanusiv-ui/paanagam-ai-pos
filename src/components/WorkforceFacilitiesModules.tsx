import React, { useState } from 'react';
import { Camera, CheckCircle2, Lock, ShieldCheck, UserPlus, Wrench, Zap } from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';
import { Employee, UserRole } from '../types/domain';
import { formatINR } from '../utils/formatters';

const STAFF_ROLE_OPTIONS: UserRole[] = [
  'BRANCH_MANAGER',
  'CASHIER',
  'KITCHEN_STAFF',
  'ACCOUNTANT',
  'INVENTORY_MANAGER',
  'PURCHASE_MANAGER',
  'MARKETING_MANAGER',
  'HOUSEKEEPING_STAFF',
  'MAINTENANCE_STAFF',
  'AUDITOR',
];

export const EmployeesAttendanceModule: React.FC = () => {
  const {
    branches,
    employees,
    recipes,
    staffSopAcknowledgements,
    acknowledgeSopTraining,
    payrollRuns,
    generateMonthlyPayroll,
    approveAndPayPayroll,
  } = useBusinessOS();
  const [selectedTrainingRecipeId, setSelectedTrainingRecipeId] = useState(recipes[0]?.id || '');
  const [monthLabel, setMonthLabel] = useState('2026-11');
  const [payrollMsg, setPayrollMsg] = useState<string | null>(null);
  const [customStaff, setCustomStaff] = useState<Employee[]>(() => {
    try {
      const raw = localStorage.getItem('paanagam_custom_staff_v1');
      return raw ? (JSON.parse(raw) as Employee[]) : [];
    } catch {
      return [];
    }
  });
  const [staffName, setStaffName] = useState('');
  const [staffRole, setStaffRole] = useState<UserRole>('CASHIER');
  const [staffBranchId, setStaffBranchId] = useState(branches[0]?.id || 'branch_valayapatty');
  const [staffPin, setStaffPin] = useState('1234');
  const [staffSalaryRupees, setStaffSalaryRupees] = useState('15000');
  const [staffMsg, setStaffMsg] = useState('');

  const canManageStaff = true;

  const allEmployees = [...employees, ...customStaff];

  const handleCreateStaff = (e: React.FormEvent) => {
    e.preventDefault();
    if (!staffName.trim()) return;
    const newEmp: Employee = {
      id: `emp_${Date.now()}`,
      name: staffName.trim(),
      role: staffRole,
      branchId: staffBranchId,
      pin: staffPin.trim() || '1234',
      deviceId: `POS-${staffRole.slice(0, 4)}`,
      checkedIn: false,
      monthlySalaryPaise: Math.max(0, Math.round(Number(staffSalaryRupees || 0) * 100)),
    };
    const next = [...customStaff, newEmp];
    setCustomStaff(next);
    try {
      localStorage.setItem('paanagam_custom_staff_v1', JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
    setStaffName('');
    setStaffMsg(`Created ${newEmp.name} (${newEmp.role}) with PIN ${newEmp.pin}.`);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Employees, Attendance, SOP Training & Payroll</h1>
        <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
          Geofenced shift check-ins, FoSTaC alerts, bilingual SOP training sign-offs & GL payroll disbursement
        </p>
      </div>
      {canManageStaff && (
        <form
          onSubmit={handleCreateStaff}
          className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3 text-xs"
        >
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-[#6B1D2F] dark:text-[#EAB344]" />
            <h2 className="text-sm font-bold">Create Staff & Assign RBAC Role</h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            <input
              value={staffName}
              onChange={(e) => setStaffName(e.target.value)}
              placeholder="Staff Full Name"
              required
              className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2"
            />
            <select
              value={staffRole}
              onChange={(e) => setStaffRole(e.target.value as UserRole)}
              className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2"
            >
              {STAFF_ROLE_OPTIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <select
              value={staffBranchId}
              onChange={(e) => setStaffBranchId(e.target.value)}
              className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <input
              value={staffPin}
              onChange={(e) => setStaffPin(e.target.value)}
              placeholder="4-digit PIN"
              maxLength={8}
              className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
            />
            <div className="flex gap-2">
              <input
                type="number"
                value={staffSalaryRupees}
                onChange={(e) => setStaffSalaryRupees(e.target.value)}
                placeholder="Salary ₹"
                className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#6B1D2F] text-white font-semibold whitespace-nowrap"
              >
                Add Staff
              </button>
            </div>
          </div>
          {staffMsg && <p className="text-xs text-[#1E4D3B] dark:text-[#6EE7B7] font-medium">{staffMsg}</p>}
        </form>
      )}
      <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-xs text-[#6B5D57]">
              <th className="py-2">Employee</th>
              <th className="py-2">Role & Device</th>
              <th className="py-2">Attendance</th>
              <th className="py-2">FoSTaC Expiry</th>
              <th className="py-2 text-right">Monthly Salary</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
            {allEmployees.map((e) => (
              <tr key={e.id}>
                <td className="py-2.5 text-xs font-semibold">{e.name}</td>
                <td className="py-2.5 text-xs text-[#6B5D57]">
                  {e.role} · {e.deviceId}
                </td>
                <td className="py-2.5 text-xs">
                  {e.checkedIn ? 'Checked In (50m GPS OK)' : 'Off Shift'}
                </td>
                <td className="py-2.5 font-mono-tabular text-xs">{e.fostacExpiry || '—'}</td>
                <td className="py-2.5 text-right font-mono-tabular text-xs">
                  {e.monthlySalaryPaise > 0 ? formatINR(e.monthlySalaryPaise) : 'Owner Draw'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* SOP Training & Staff Sign-Offs */}
      <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold">SOP Training Sign-Offs & Readiness ({staffSopAcknowledgements.length})</h2>
          <div className="flex items-center gap-2">
            <select
              value={selectedTrainingRecipeId}
              onChange={(e) => setSelectedTrainingRecipeId(e.target.value)}
              className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-1.5"
            >
              {recipes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name || r.productId} (v{r.version})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                const rec = recipes.find((r) => r.id === selectedTrainingRecipeId);
                if (!rec) return;
                acknowledgeSopTraining({
                  recipeId: rec.id,
                  recipeName: rec.name || rec.productId,
                  sopVersion: rec.version,
                  quizScorePercent: 100,
                });
              }}
              className="px-3 py-1.5 rounded-lg bg-[#1E4D3B] text-white font-semibold"
            >
              Acknowledge SOP Training
            </button>
          </div>
        </div>
        <div className="space-y-1.5 max-h-40 overflow-y-auto">
          {staffSopAcknowledgements.map((ack) => (
            <div
              key={ack.id}
              className="p-2.5 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] flex justify-between gap-3"
            >
              <span>
                <strong>{ack.employeeName}</strong> · {ack.recipeName} v{ack.sopVersion}
              </span>
              <span className="font-mono text-[#1E4D3B] dark:text-[#6EE7B7]">
                Quiz {ack.quizScorePercent}% ({ack.passed ? 'PASSED' : 'REVIEW'})
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Monthly Payroll Run & Double-Entry GL Posting */}
      <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold">Monthly Payroll & Double-Entry GL Disbursement</h2>
          <div className="flex items-center gap-2">
            <input
              value={monthLabel}
              onChange={(e) => setMonthLabel(e.target.value)}
              className="w-28 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-1.5 font-mono-tabular"
            />
            <button
              type="button"
              onClick={() => {
                const runs = generateMonthlyPayroll(monthLabel);
                setPayrollMsg(`Generated ${runs.length} payroll draft(s) for ${monthLabel}.`);
              }}
              className="px-3 py-1.5 rounded-lg bg-[#6B1D2F] text-white font-semibold"
            >
              Generate Payroll Draft
            </button>
          </div>
        </div>
        {payrollMsg && <p className="text-[#1E4D3B] dark:text-[#6EE7B7] font-medium">{payrollMsg}</p>}
        {payrollRuns.length === 0 ? (
          <p className="text-[#6B5D57]">Click "Generate Payroll Draft" to stage salary & PF/ESI disbursements.</p>
        ) : (
          <div className="space-y-2">
            {payrollRuns.map((run) => (
              <div
                key={run.id}
                className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <p className="font-semibold">
                    {run.employeeName} ({run.role}) · {run.monthLabel}
                  </p>
                  <p className="font-mono-tabular text-[#6B5D57]">
                    Gross {formatINR(run.grossPayPaise)} · PF {formatINR(run.pfDeductionPaise)} · ESI {formatINR(run.esiDeductionPaise)} · Net {formatINR(run.netPayPaise)}
                  </p>
                </div>
                {run.status === 'PAID' ? (
                  <span className="font-mono text-[#1E4D3B] font-semibold">
                    PAID ({run.journalEntryId})
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      const res = approveAndPayPayroll(run.id);
                      setPayrollMsg(res.ok ? `Disbursed ${run.employeeName} & posted GL entry.` : res.error || 'Failed');
                    }}
                    className="px-3 py-1.5 rounded bg-[#1E4D3B] text-white font-semibold"
                  >
                    Approve & Post GL
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export const CctvWorkforceModule: React.FC<{ mode: 'cctv_vision' | 'workforce_intelligence' }> = ({
  mode,
}) => {
  const { sales } = useBusinessOS();
  if (mode === 'cctv_vision') {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <Camera className="w-5 h-5 text-[#6B1D2F]" />
            Paanagam Vision AI & CCTV Local Gateway
          </h1>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            Requires authenticated local NVR/ONVIF gateway · Facial recognition disabled by default · Restrooms & break areas excluded
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[
            { name: 'CAM-01 Cash Counter & Drawer', proto: 'RTSP / ONVIF (Local NVR)', state: 'Requires Local Gateway' },
            { name: 'CAM-02 Brewing & KDS Line', proto: 'RTSP / ONVIF (Local NVR)', state: 'Requires Local Gateway' },
            { name: 'CAM-03 Dining & Entry', proto: 'RTSP / ONVIF (Local NVR)', state: 'Requires Local Gateway' },
          ].map((cam) => (
            <div
              key={cam.name}
              className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-2"
            >
              <p className="font-semibold text-sm">{cam.name}</p>
              <p className="text-xs text-[#6B5D57]">{cam.proto}</p>
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">{cam.state}</p>
            </div>
          ))}
        </div>

        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-2 text-xs">
          <h2 className="font-semibold text-sm">POS Transaction Video Bookmark Index</h2>
          {sales.slice(0, 4).map((s) => (
            <div key={s.id} className="flex justify-between py-1.5 border-b border-[#E6DDD0]/50">
              <span>
                {s.billNumber} · {s.paymentMethod} · {formatINR(s.totalPaise)}
              </span>
              <span className="text-[#6B5D57]">Bookmark timestamp synced to NVR</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const activeOrdersCount = sales.filter((s) => s.paymentStatus !== 'REFUNDED').length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Workforce Productivity Intelligence</h1>
        <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
          Anonymous workstation coverage & order preparation flow · No automated disciplinary penalties
        </p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
          <p className="text-xs text-[#6B5D57]">Recorded Orders</p>
          <p className="text-2xl font-bold font-mono-tabular mt-1">{activeOrdersCount}</p>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
          <p className="text-xs text-[#6B5D57]">Avg Kitchen Prep Time</p>
          <p className="text-2xl font-bold font-mono-tabular mt-1">
            {activeOrdersCount > 0 ? 'Live KDS Active' : '—'}
          </p>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
          <p className="text-xs text-[#6B5D57]">Workstation Staffing Status</p>
          <p className="text-sm font-semibold mt-1">
            {activeOrdersCount > 0 ? 'Monitoring live order flow' : 'Awaiting shift & order data'}
          </p>
        </div>
      </div>
    </div>
  );
};

export const EnergyEquipmentModule: React.FC<{
  mode: 'energy_management' | 'equipment_maintenance';
}> = ({ mode }) => {
  const {
    energyDevices,
    equipmentMaintenance,
    completeMaintenanceTask,
  } = useBusinessOS();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold flex items-center gap-2">
          <Zap className="w-5 h-5 text-[#D99B26]" />
          {mode === 'energy_management'
            ? 'Paanagam Energy AI & Tariff Monitor'
            : 'Predictive Maintenance & Protected Equipment'}
        </h1>
        <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
          Critical equipment (Freezers, Coffee Brewers, Fryers, POS, NVR, UPS) is locked against software-controlled automatic power cutoff
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {energyDevices.map((dev) => (
          <div
            key={dev.id}
            className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-semibold text-sm">{dev.name}</h3>
                <p className="text-xs text-[#6B5D57]">
                  {dev.equipmentType} · {dev.voltage}V · PF {dev.powerFactor}
                </p>
              </div>
              <span
                className={`text-xs font-semibold ${
                  dev.status === 'ANOMALY'
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-[#1E4D3B] dark:text-[#6EE7B7]'
                }`}
              >
                {dev.status}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 text-xs font-mono-tabular">
              <div className="p-2 rounded bg-[#FAF6F0] dark:bg-[#261E1D]">
                Load: {dev.watts}W
              </div>
              <div className="p-2 rounded bg-[#FAF6F0] dark:bg-[#261E1D]">
                Today: {dev.dailyKwh} kWh
              </div>
              <div className="p-2 rounded bg-[#FAF6F0] dark:bg-[#261E1D]">
                Base: {dev.baselineKwh} kWh
              </div>
            </div>

            <div className="flex items-center justify-between text-xs pt-1 border-t border-[#E6DDD0]/60 dark:border-[#2E2422]">
              {dev.isProtectedFromCutoff ? (
                <span className="flex items-center gap-1.5 text-[#6B1D2F] dark:text-[#EAB344] font-semibold">
                  <Lock className="w-3.5 h-3.5" /> Protected Cutoff Exemption Active
                </span>
              ) : (
                <span className="flex items-center gap-1.5 text-[#1E4D3B]">
                  <ShieldCheck className="w-3.5 h-3.5" /> Non-critical Schedule Eligible
                </span>
              )}
              <span className="text-[#6B5D57]">
                {dev.hardwareConnected ? 'Live IoT' : 'Requires Local IoT Gateway'}
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* Preventive Maintenance Schedule */}
      <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3 text-xs">
        <h2 className="text-sm font-bold flex items-center gap-2">
          <Wrench className="w-4 h-4 text-[#6B1D2F]" />
          Preventive Equipment Maintenance Schedule ({equipmentMaintenance.length})
        </h2>
        <div className="space-y-2">
          {equipmentMaintenance.map((m) => (
            <div
              key={m.id}
              className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] flex flex-wrap items-center justify-between gap-2"
            >
              <div>
                <p className="font-semibold">
                  {m.equipmentName} · {m.taskType}
                </p>
                <p className="text-[#6B5D57]">
                  Due: {m.nextDueAt} · Every {m.frequencyDays}d · Tech: {m.technician} ·{' '}
                  {m.isProtectedEquipment ? 'Protected Asset (No Auto-Cutoff)' : 'Standard'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono font-semibold">{m.status}</span>
                {m.status !== 'COMPLETED' && (
                  <button
                    type="button"
                    onClick={() => completeMaintenanceTask(m.id, 'Verified during scheduled check')}
                    className="px-3 py-1.5 rounded bg-[#1E4D3B] text-white font-semibold"
                  >
                    Complete Task
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export const HousekeepingModule: React.FC = () => {
  const { housekeepingTasks, updateHousekeepingStatus, dailyChecklists, toggleChecklistItem } =
    useBusinessOS();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Paanagam Hygiene AI, Housekeeping & Daily Checklists</h1>
        <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
          Configurable SLA escalation (Immediate spill · 3m table · 10m QR restroom check, zero restroom cameras) & Opening/Closing checklists
        </p>
      </div>
      <div className="space-y-3">
        {housekeepingTasks.map((t) => (
          <div
            key={t.id}
            className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] flex flex-wrap items-center justify-between gap-3"
          >
            <div>
              <p className="font-semibold text-sm">
                {t.zone} — {t.title}
              </p>
              <p className="text-xs text-[#6B5D57]">
                Priority: {t.priority} · SLA {t.slaMinutes} min · Assigned: {t.assignedTo}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono-tabular font-semibold">{t.status}</span>
              {t.status !== 'COMPLETED' && (
                <button
                  onClick={() => updateHousekeepingStatus(t.id, 'COMPLETED')}
                  className="px-3 py-1.5 rounded-lg bg-[#1E4D3B] text-white text-xs font-semibold"
                >
                  Mark Verified
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Opening & Closing Operational Checklists */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {dailyChecklists.map((chk) => (
          <div
            key={chk.id}
            className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-2.5 text-xs"
          >
            <div className="flex items-center justify-between font-bold">
              <span>
                {chk.checklistType} CHECKLIST ({chk.date})
              </span>
              <span className="font-mono">
                {chk.items.filter((i) => i.done).length}/{chk.items.length} Done
              </span>
            </div>
            <div className="space-y-1.5">
              {chk.items.map((it) => (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => toggleChecklistItem(chk.id, it.id)}
                  className="w-full p-2.5 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] flex items-center justify-between gap-2 text-left"
                >
                  <span className={it.done ? 'line-through text-[#6B5D57]' : ''}>{it.label}</span>
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      it.done ? 'text-[#1E4D3B]' : 'text-[#6B5D57]/40'
                    }`}
                  />
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
