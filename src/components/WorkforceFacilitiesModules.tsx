import { calculateElectricityBillPaise } from '../engines/osTariff';
import { effectiveBranch } from '../utils/navigation';
import React, { useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  Lock,
  Pencil,
  ShieldCheck,
  Trash2,
  UserPlus,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';
import { Employee, UserRole } from '../types/domain';
import { formatINR } from '../utils/formatters';
import { canManageStaff } from '../utils/rbac';

const STAFF_ROLE_OPTIONS: UserRole[] = [
  'OWNER',
  'ADMIN',
  'FRANCHISE_OWNER',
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
    sessionUser,
    branches,
    employees,
    recipes,
    staffSopAcknowledgements,
    acknowledgeSopTraining,
    payrollRuns,
    createEmployee,
    updateEmployee,
    removeEmployee,
    generateMonthlyPayroll,
    approveAndPayPayroll,
  } = useBusinessOS();
  const [selectedTrainingRecipeId, setSelectedTrainingRecipeId] = useState(recipes[0]?.id || '');
  const [monthLabel, setMonthLabel] = useState('2026-11');
  const [payrollMsg, setPayrollMsg] = useState<string | null>(null);

  // Create Staff state
  const [staffName, setStaffName] = useState('');
  const [staffRole, setStaffRole] = useState<UserRole>('CASHIER');
  const [staffBranchId, setStaffBranchId] = useState(branches[0]?.id || 'branch_valayapatty');
  const [staffPin, setStaffPin] = useState('1234');
  const [staffSalaryRupees, setStaffSalaryRupees] = useState('15000');
  const [staffFostacExpiry, setStaffFostacExpiry] = useState('');
  const [staffMsg, setStaffMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Inline Edit & Remove confirmation state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('CASHIER');
  const [editBranchId, setEditBranchId] = useState('branch_valayapatty');
  const [editPin, setEditPin] = useState('');
  const [editSalaryRupees, setEditSalaryRupees] = useState('');
  const [editFostacExpiry, setEditFostacExpiry] = useState('');
  const [editCheckedIn, setEditCheckedIn] = useState(false);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  const canEditStaff = sessionUser ? canManageStaff(sessionUser.role) : false;

  const handleCreateStaff = (e: React.FormEvent) => {
    e.preventDefault();
    setStaffMsg(null);
    const res = createEmployee({
      name: staffName,
      role: staffRole,
      branchId: staffBranchId,
      pin: staffPin,
      monthlySalaryPaise: Math.max(0, Math.round(Number(staffSalaryRupees || 0) * 100)),
      fostacExpiry: staffFostacExpiry || undefined,
    });
    if (!res.ok || !res.employee) {
      setStaffMsg({ type: 'err', text: res.error || 'Could not create staff.' });
      return;
    }
    setStaffName('');
    setStaffFostacExpiry('');
    setStaffMsg({
      type: 'ok',
      text: `Created ${res.employee.name} (${res.employee.role}) with PIN ${res.employee.pin}.`,
    });
  };

  const startEditStaff = (emp: Employee) => {
    setConfirmRemoveId(null);
    setStaffMsg(null);
    setEditingId(emp.id);
    setEditName(emp.name);
    setEditRole(emp.role);
    setEditBranchId(emp.branchId);
    setEditPin(emp.pin);
    setEditSalaryRupees(String(Math.round(emp.monthlySalaryPaise / 100)));
    setEditFostacExpiry(emp.fostacExpiry || '');
    setEditCheckedIn(emp.checkedIn);
  };

  const handleSaveEdit = (employeeId: string) => {
    setStaffMsg(null);
    const res = updateEmployee(employeeId, {
      name: editName,
      role: editRole,
      branchId: editBranchId,
      pin: editPin,
      monthlySalaryPaise: Math.max(0, Math.round(Number(editSalaryRupees || 0) * 100)),
      fostacExpiry: editFostacExpiry || undefined,
      checkedIn: editCheckedIn,
    });
    if (!res.ok) {
      setStaffMsg({ type: 'err', text: res.error || 'Could not update staff.' });
      return;
    }
    setEditingId(null);
    setStaffMsg({ type: 'ok', text: `Updated ${editName.trim()} (${editRole}).` });
  };

  const handleConfirmRemove = (emp: Employee) => {
    setStaffMsg(null);
    const res = removeEmployee(emp.id);
    if (!res.ok) {
      setStaffMsg({ type: 'err', text: res.error || 'Could not remove staff.' });
      setConfirmRemoveId(null);
      return;
    }
    setConfirmRemoveId(null);
    if (editingId === emp.id) setEditingId(null);
    setStaffMsg({ type: 'ok', text: `Removed ${emp.name} (${emp.role}) from staff directory.` });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Employees, Attendance, SOP Training & Payroll</h1>
        <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
          Geofenced shift check-ins, FoSTaC alerts, bilingual SOP training sign-offs & GL payroll disbursement
        </p>
      </div>

      {canEditStaff && (
        <form
          onSubmit={handleCreateStaff}
          className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#6B1D2F] dark:text-[#EAB344]" />
              <h2 className="text-sm font-bold">Create Staff & Assign RBAC Role</h2>
            </div>
            <span className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2]">
              RBAC-enforced directory
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
            <input
              value={staffName}
              onChange={(e) => setStaffName(e.target.value)}
              placeholder="Staff Full Name"
              aria-label="Staff Full Name"
              required
              className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2"
            />
            <select
              value={staffRole}
              onChange={(e) => setStaffRole(e.target.value as UserRole)}
              aria-label="Staff RBAC Role"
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
              aria-label="Staff Branch"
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
              aria-label="Staff PIN"
              maxLength={8}
              className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
            />
            <input
              type="date"
              value={staffFostacExpiry}
              onChange={(e) => setStaffFostacExpiry(e.target.value)}
              aria-label="FoSTaC Expiry Date"
              className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
            />
            <div className="flex gap-2">
              <input
                type="number"
                min={0}
                value={staffSalaryRupees}
                onChange={(e) => setStaffSalaryRupees(e.target.value)}
                placeholder="Salary ₹"
                aria-label="Monthly Salary in Rupees"
                className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#6B1D2F] text-white font-semibold whitespace-nowrap hover:opacity-95"
              >
                Add Staff
              </button>
            </div>
          </div>
          {staffMsg && (
            <p
              className={`text-xs font-medium ${
                staffMsg.type === 'ok'
                  ? 'text-[#1E4D3B] dark:text-[#6EE7B7]'
                  : 'text-red-700 dark:text-red-400'
              }`}
            >
              {staffMsg.text}
            </p>
          )}
        </form>
      )}

      {!canEditStaff && staffMsg && (
        <p className="text-xs text-red-700 dark:text-red-400 font-medium">{staffMsg.text}</p>
      )}

      <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-xs text-[#6B5D57]">
              <th className="py-2 pr-3">Employee</th>
              <th className="py-2 pr-3">RBAC Role & Device</th>
              <th className="py-2 pr-3">Attendance</th>
              <th className="py-2 pr-3">FoSTaC Expiry</th>
              <th className="py-2 pr-3 text-right">Monthly Salary</th>
              {canEditStaff && <th className="py-2 text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
            {employees.map((e) => {
              const isEditing = editingId === e.id;
              const isConfirmingRemove = confirmRemoveId === e.id;
              const branchName = branches.find((b) => b.id === e.branchId)?.name || e.branchId;

              if (isEditing && canEditStaff) {
                return (
                  <tr key={e.id} className="bg-[#FAF6F0]/70 dark:bg-[#261E1D]/60">
                    <td className="py-2.5 pr-2 align-top space-y-1.5">
                      <input
                        value={editName}
                        onChange={(ev) => setEditName(ev.target.value)}
                        aria-label="Edit staff name"
                        className="w-full min-w-[140px] rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2 py-1 text-xs"
                      />
                      <select
                        value={editBranchId}
                        onChange={(ev) => setEditBranchId(ev.target.value)}
                        aria-label="Edit staff branch"
                        className="w-full rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2 py-1 text-[11px]"
                      >
                        {branches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2.5 pr-2 align-top space-y-1.5">
                      <select
                        value={editRole}
                        onChange={(ev) => setEditRole(ev.target.value as UserRole)}
                        aria-label="Edit staff RBAC role"
                        className="w-full min-w-[140px] rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2 py-1 text-xs"
                      >
                        {STAFF_ROLE_OPTIONS.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                      <input
                        value={editPin}
                        onChange={(ev) => setEditPin(ev.target.value)}
                        placeholder="PIN (4-8 digits)"
                        aria-label="Edit staff PIN"
                        maxLength={8}
                        className="w-full rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2 py-1 text-[11px] font-mono-tabular"
                      />
                    </td>
                    <td className="py-2.5 pr-2 align-top">
                      <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editCheckedIn}
                          onChange={(ev) => setEditCheckedIn(ev.target.checked)}
                        />
                        <span>{editCheckedIn ? 'Checked In' : 'Off Shift'}</span>
                      </label>
                    </td>
                    <td className="py-2.5 pr-2 align-top">
                      <input
                        type="date"
                        value={editFostacExpiry}
                        onChange={(ev) => setEditFostacExpiry(ev.target.value)}
                        aria-label="Edit FoSTaC expiry"
                        className="rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2 py-1 text-xs font-mono-tabular"
                      />
                    </td>
                    <td className="py-2.5 pr-2 align-top text-right">
                      <input
                        type="number"
                        min={0}
                        value={editSalaryRupees}
                        onChange={(ev) => setEditSalaryRupees(ev.target.value)}
                        aria-label="Edit monthly salary in rupees"
                        className="w-24 rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2 py-1 text-xs font-mono-tabular text-right"
                      />
                    </td>
                    <td className="py-2.5 align-top text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(e.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#1E4D3B] text-white text-xs font-semibold hover:opacity-95"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] text-xs font-medium"
                        >
                          <X className="w-3.5 h-3.5" />
                          Cancel
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              }

              return (
                <tr key={e.id}>
                  <td className="py-2.5 pr-3 text-xs">
                    <div className="font-semibold">{e.name}</div>
                    <div className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2]">{branchName}</div>
                  </td>
                  <td className="py-2.5 pr-3 text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                    <span className="font-semibold text-[#231917] dark:text-[#F7F1E8]">{e.role}</span> · {e.deviceId}
                    {canEditStaff && (
                      <span className="ml-1.5 font-mono-tabular text-[11px]">(PIN: {e.pin})</span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 text-xs">
                    {e.checkedIn ? 'Checked In (50m GPS OK)' : 'Off Shift'}
                  </td>
                  <td className="py-2.5 pr-3 font-mono-tabular text-xs">{e.fostacExpiry || '—'}</td>
                  <td className="py-2.5 pr-3 text-right font-mono-tabular text-xs">
                    {e.monthlySalaryPaise > 0 ? formatINR(e.monthlySalaryPaise) : 'Owner Draw'}
                  </td>
                  {canEditStaff && (
                    <td className="py-2.5 text-right whitespace-nowrap">
                      {isConfirmingRemove ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleConfirmRemove(e)}
                            className="px-2.5 py-1 rounded bg-red-600 text-white text-xs font-semibold hover:opacity-95"
                          >
                            Confirm Remove
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveId(null)}
                            className="px-2 py-1 rounded border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-medium"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => startEditStaff(e)}
                            aria-label={`Edit ${e.name}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E6DDD0] dark:border-[#2E2422] hover:bg-[#FAF6F0] dark:hover:bg-[#261E1D] text-xs font-medium"
                          >
                            <Pencil className="w-3 h-3" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(null);
                              setConfirmRemoveId(e.id);
                            }}
                            aria-label={`Remove ${e.name}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-medium"
                          >
                            <Trash2 className="w-3 h-3" />
                            Remove
                          </button>
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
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
              <span className="text-[#6B5D57]">{new Date(s.createdAt).toLocaleString()} · Match manually in NVR</span>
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
          <p className="text-xs text-[#6B5D57]">Cashiers with sales</p>
          <p className="text-2xl font-bold font-mono-tabular mt-1">
            {new Set(sales.filter(s => s.paymentStatus !== 'REFUNDED').map(s=>s.cashierUid)).size}
          </p>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]">
          <p className="text-xs text-[#6B5D57]">Items sold</p>
          <p className="text-sm font-semibold mt-1">
            {sales.filter(s=>s.paymentStatus !== 'REFUNDED').reduce((n,s)=>n+s.items.reduce((q,i)=>q+i.qty,0),0)}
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
    energyDevices: devices, selectedBranchId, addDevice,
    equipmentMaintenance: tasks,
    completeMaintenanceTask,
  } = useBusinessOS();
  const energyDevices = devices.filter(d=>selectedBranchId==='ALL'||d.branchId===selectedBranchId);
  const equipmentMaintenance = tasks.filter(t=>selectedBranchId==='ALL'||t.branchId===selectedBranchId);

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
        {selectedBranchId==='ALL' ? <p>Select one outlet to add equipment.</p> :
          <form className="col-span-full flex flex-wrap gap-3 text-sm [&_input]:border [&_input]:p-2" onSubmit={e=>{
            e.preventDefault();
            const data=new FormData(e.currentTarget);
            addDevice(String(data.get('device')).trim(),Number(data.get('usage')),Number(data.get('base')),Number(data.get('days')));
            e.currentTarget.reset();
          }}>
            <input required name="device" placeholder="Equipment name"/>
            <input required name="usage" placeholder="Daily kWh" type="number" min="0" step=".01"/>
            <input required name="base" placeholder="Baseline kWh" type="number" min=".01" step=".01"/>
            <label>Inspection interval (days) <input required name="days" type="number" min="1" max="3650" defaultValue="30"/></label>
            <button className="border rounded-lg px-3">Register equipment</button>
          </form>}
        {selectedBranchId!=='ALL' && energyDevices.length>0 && <p className="col-span-full">
          30-day energy estimate · {formatINR(calculateElectricityBillPaise(30*energyDevices.reduce((sum,d)=>sum+d.dailyKwh,0)))}
          {' '}using sample OS tariffs, excluding fixed charges.
        </p>}
        {energyDevices.map((dev) => (
          <div
            key={dev.id}
            className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-semibold text-sm">{dev.name}</h3>
                <p className="text-xs text-[#6B5D57]">
                  {dev.equipmentType} · {dev.branchId}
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
                Load: {dev.watts ? dev.watts+'W' : '—'}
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
  const { housekeepingTasks: tasks, updateHousekeepingStatus, dailyChecklists: lists, toggleChecklistItem,
    addCleaning, selectedBranchId, sessionUser } = useBusinessOS();
  const outlet = sessionUser && effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId);
  const housekeepingTasks = tasks.filter(t=>t.branchId===outlet);
  const dailyChecklists = lists.filter(t=>t.branchId===outlet);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Paanagam Hygiene AI, Housekeeping & Daily Checklists</h1>
        <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
          Configurable SLA escalation (Immediate spill · 3m table · 10m QR restroom check, zero restroom cameras) & Opening/Closing checklists
        </p>
      </div>
      <div className="space-y-3">
        {outlet==='ALL' ? <p>Select one outlet to manage tasks.</p> :
          <form className="flex flex-wrap gap-3 text-sm [&_input]:border [&_input]:p-2" onSubmit={e=>{
            e.preventDefault();
            const data=new FormData(e.currentTarget);
            addCleaning(String(data.get('zone')).trim(),String(data.get('task')).trim(),Number(data.get('minutes')));
            e.currentTarget.reset();
          }}>
            <input required name="zone" placeholder="Area"/>
            <input required name="task" placeholder="Cleaning task"/>
            <label>SLA (minutes) <input type="number" name="minutes" required min="1" max="1440" defaultValue="3"/></label>
            <button className="border rounded-lg px-3">Add task</button>
          </form>}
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
