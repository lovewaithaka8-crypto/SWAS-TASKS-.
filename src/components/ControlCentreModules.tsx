import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Database,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Gavel,
  HardDrive,
  Image as ImageIcon,
  KeyRound,
  Landmark,
  Link2,
  Lock,
  Mail,
  MessageCircle,
  Palette,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Server,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Timer,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  Webhook,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getFirebaseConfigDiagnostics } from '../lib/firebase';
import {
  ALL_STAFF_PERMISSIONS,
  API_SCOPES_CATALOG,
  DEPARTMENTS_CATALOG,
  getDepartmentDefinition,
} from '../lib/controlCentreCatalog';
import {
  actionControlApiKey,
  adminCreateStaffInvitation,
  adminDeletePendingWorkplace,
  adminExtendStaffInvitation,
  adminFetchPlatformSettings,
  adminFetchStaffData,
  adminResendStaffInvitation,
  adminRevokeStaffInvitation,
  adminRevokeStaffSession,
  adminSavePlatformSettings,
  adminTransitionWorkplaceStatus,
  adminUpdateStaffStatus,
  adminUpdateStaffWorkplace,
  controlResolveDispute,
  controlResolveTicket,
  createControlApiKey,
  createControlConnectedApp,
  createControlWebhook,
  fetchApiManagementData,
  fetchControlBidsAssignments,
  fetchDisputes,
  fetchSystemHealth,
  updateControlConnectedApp,
  updateControlWebhook,
  uploadBrandingAsset,
} from '../lib/controlCentreService';
import {
  deleteRegisteredFileAsset,
  fetchRegisteredFileAssets,
} from '../lib/storageService';
import { OFFICIAL_EMAIL_IDENTITY } from '../lib/emailConfig';
import { FINANCIAL_CATEGORY_LABELS } from '../lib/financialCatalog';
import {
  adminRunTimersSweep,
  adminUpdateUserStatus,
  downloadAdminCsvReport,
} from '../lib/operationalService';
import {
  formatKes,
  normalizePhoneToE164,
  validatePhoneNumber,
} from '../lib/validation';
import type {
  AccountApplicationRecord,
  ApiKeyRecord,
  ApiRequestLogRecord,
  Assignment,
  Bid,
  ConnectedAppRecord,
  DepartmentId,
  DisputeRecord,
  EmailDeliveryLog,
  FileAssetRecord,
  FinancialAuditLog,
  FinancialPlatformConfig,
  MarketplaceTask,
  OperationalAuditLog,
  PlatformGlobalSettings,
  SecurityEvent,
  StaffInvitationRecord,
  StaffLoginHistoryEntry,
  StaffMemberRecord,
  StaffPermissionAction,
  StaffWorkplaceRecord,
  SupportTicket,
  SystemHealthReport,
  TaskSubmission,
  UserPrivate,
  WebhookEndpointRecord,
  WebhookLogRecord,
  WithdrawalRequest,
} from '../types/marketplace';
import { InstitutionLogo } from './InstitutionLogo';

// Authentic Central Control Centre Card Surface
function ControlCard({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-lg bg-white border border-slate-200 text-[#172B46] p-5 md:p-6 shadow-xs ${className}`}
    >
      {children}
    </div>
  );
}

function StatusPill({
  label,
  tone = 'neutral',
}: {
  label: string;
  tone?: 'emerald' | 'amber' | 'rose' | 'blue' | 'neutral';
}) {
  const styles: Record<typeof tone, string> = {
    emerald: 'bg-emerald-50 text-[#15966B] border-emerald-200',
    amber: 'bg-amber-50 text-[#B7791F] border-amber-200',
    rose: 'bg-red-50 text-[#D34552] border-red-200',
    blue: 'bg-[#E9F2FF] text-[#1265C8] border-[#1265C8]/25',
    neutral: 'bg-slate-100 text-[#42556F] border-slate-200',
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold uppercase tracking-wide ${styles[tone]}`}
    >
      {label}
    </span>
  );
}

const INPUT_CLASS =
  'w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-[13px] text-[#172B46] focus:border-[#1265C8] focus:outline-none disabled:bg-slate-50 disabled:text-[#75869D]';

const SUB_PANEL_CLASS = 'rounded-lg bg-[#F3F6FA] border border-slate-200';

function toArray<T>(value: T[] | undefined | null): T[] {
  return Array.isArray(value) ? value : [];
}

// =========================================================================
// 1. OVERVIEW & PLATFORM HEALTH
// =========================================================================

export function ControlOverviewModule({
  registeredUsers: rawUsers = [],
  allTasks: rawTasks = [],
  submissions: rawSubmissions = [],
  bids: rawBids = [],
  assignments: rawAssignments = [],
  allWithdrawals: rawWithdrawals = [],
  disputes: rawDisputes = [],
  supportTickets: rawTickets = [],
  staffMembers: rawStaffMembers = [],
  platformSettings,
  onOpenSection,
}: {
  registeredUsers: UserPrivate[];
  allTasks: MarketplaceTask[];
  submissions: TaskSubmission[];
  bids: Bid[];
  assignments: Assignment[];
  allWithdrawals: WithdrawalRequest[];
  disputes: DisputeRecord[];
  supportTickets: SupportTicket[];
  staffMembers: StaffMemberRecord[];
  platformSettings: PlatformGlobalSettings;
  onOpenSection: (sectionId: string) => void;
}) {
  const { sessionContext } = useAuth();
  const registeredUsers = toArray(rawUsers);
  const allTasks = toArray(rawTasks);
  const submissions = toArray(rawSubmissions);
  const bids = toArray(rawBids);
  const assignments = toArray(rawAssignments);
  const allWithdrawals = toArray(rawWithdrawals);
  const disputes = toArray(rawDisputes);
  const supportTickets = toArray(rawTickets);
  const staffMembers = toArray(rawStaffMembers);
  const pendingAccounts = registeredUsers.filter(
    (u) => u.accountStatus === 'PENDING_ADMIN_APPROVAL'
  ).length;
  const openQueue = submissions.filter((s) =>
    ['UNDER_REVIEW', 'SUBMITTED', 'RESUBMITTED', 'ON_HOLD'].includes(s.status)
  ).length;
  const pendingWithdrawals = allWithdrawals.filter((w) =>
    [
      'requested',
      'pending_verification',
      'approved',
      'processing',
      'PENDING_ADMIN_APPROVAL',
      'APPROVED_FOR_PAYMENT',
      'PROCESSING',
      'ON_HOLD',
    ].includes(w.status)
  ).length;
  const openDisputes = disputes.filter((d) =>
    ['open', 'under_review', 'escalated'].includes(d.status)
  ).length;
  const openTickets = supportTickets.filter((t) => t.status !== 'resolved').length;
  const pendingStaff = staffMembers.filter((s) => s.status === 'PENDING_VERIFICATION').length;

  const stats = [
    {
      label: 'Total Members',
      value: registeredUsers.length,
      sub: `${pendingAccounts} awaiting approval`,
      icon: Users,
      target: 'users',
    },
    {
      label: 'Tasks & GWENO Imports',
      value: allTasks.length,
      sub: `${allTasks.filter((t) => t.status === 'open').length} open live`,
      icon: ClipboardCheck,
      target: 'tasks',
    },
    {
      label: 'Bids & Active Work',
      value: `${bids.length} / ${assignments.length}`,
      sub: `${openQueue} submissions in 90m queue`,
      icon: Gavel,
      target: 'bids',
    },
    {
      label: 'Pending Withdrawals',
      value: pendingWithdrawals,
      sub: `${allWithdrawals.length} total withdrawal records`,
      icon: Wallet,
      target: 'finance',
    },
    {
      label: 'Disputes & Tickets',
      value: openDisputes + openTickets,
      sub: `${openDisputes} disputes · ${openTickets} tickets`,
      icon: ShieldAlert,
      target: 'support',
    },
    {
      label: 'Staff Directory',
      value: staffMembers.filter((s) => s.status === 'ACTIVE').length,
      sub: `${pendingStaff} pending verification`,
      icon: UserCheck,
      target: 'staff',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="rounded-lg bg-gradient-to-br from-[#102B50] via-[#13386A] to-[#1265C8] text-white p-6 md:p-7 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-white/15 border border-white/25 text-[11px] font-semibold uppercase tracking-wide text-white">
                PRIVATE CONTROL LAYER
              </span>
              <span
                className={`inline-flex items-center px-2.5 py-0.5 rounded-md border text-[11px] font-semibold uppercase tracking-wide ${
                  platformSettings.maintenanceMode.enabled
                    ? 'bg-amber-400/20 border-amber-300/40 text-amber-100'
                    : 'bg-emerald-400/20 border-emerald-300/40 text-emerald-100'
                }`}
              >
                {platformSettings.maintenanceMode.enabled ? 'MAINTENANCE ON' : 'SITE LIVE'}
              </span>
            </div>
            <h2 className="typo-dashboard-heading text-white">
              {platformSettings.siteName} Central Control Centre
            </h2>
            <p className="typo-body text-blue-100 max-w-2xl">
              Single Firebase-backed command system governing user approvals, department staff workplaces, 90-minute task reviews, KES &amp; multi-currency payouts, API keys, and live website settings.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onOpenSection('staff')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white text-[#102B50] hover:bg-[#E9F2FF] typo-button cursor-pointer shadow-xs"
            >
              <UserPlus className="w-4 h-4" /> Invite Staff
            </button>
            <button
              type="button"
              onClick={() => onOpenSection('health')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white typo-button cursor-pointer"
            >
              <Server className="w-4 h-4" /> System Health
            </button>
            <button
              type="button"
              onClick={() => onOpenSection('settings')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white typo-button cursor-pointer"
            >
              <Settings2 className="w-4 h-4" /> Live Site Settings
            </button>
          </div>
        </div>
      </div>

      {sessionContext && !sessionContext.iamAvailable && (
        <div className="rounded-lg bg-amber-50 border border-amber-200 p-4 flex items-start gap-3 text-[13px] text-[#785116]">
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-[#B7791F]" />
          <div>
            <p className="font-semibold text-[#172B46]">
              Backend Service Account IAM Notice (swas-tasks-control-centre)
            </p>
            <p className="mt-0.5 text-[#42556F]">
              Client Firestore SDK reads are active, but server-side Admin SDK writes/reads (e.g., staff invitation links, API key hashing, CSV exports) require granting{' '}
              <code className="typo-tech px-1.5 py-0.5 rounded bg-amber-100 text-[#172B46]">
                roles/datastore.user
              </code>{' '}
              or setting{' '}
              <code className="typo-tech px-1.5 py-0.5 rounded bg-amber-100 text-[#172B46]">
                FIREBASE_SERVICE_ACCOUNT_JSON
              </code>{' '}
              for{' '}
              <code className="typo-tech px-1.5 py-0.5 rounded bg-amber-100 text-[#172B46]">
                swas-tasks-control-centre
              </code>
              .
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
        {stats.map((s) => {
          const Icon = s.icon;
          return (
            <button
              key={s.label}
              type="button"
              onClick={() => onOpenSection(s.target)}
              className="text-left rounded-lg bg-white border border-slate-200 hover:border-[#1265C8] p-5 transition cursor-pointer shadow-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="typo-label text-[#75869D]">{s.label}</span>
                <span className="w-8 h-8 rounded-lg bg-[#E9F2FF] text-[#1265C8] flex items-center justify-center">
                  <Icon className="w-4 h-4" />
                </span>
              </div>
              <p className="text-[24px] font-bold text-[#172B46] tabular-nums mt-2">{s.value}</p>
              <p className="typo-meta text-[#75869D] mt-1">{s.sub}</p>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ControlCard>
          <h3 className="typo-card-heading text-[#172B46] mb-3">Live Platform Configuration</h3>
          <div className="space-y-2 text-[13px]">
            <div className="flex items-center justify-between py-2 border-b border-slate-200">
              <span className="text-[#75869D]">Public Site Title</span>
              <span className="font-semibold text-[#172B46]">{platformSettings.siteName}</span>
            </div>
            <div className="flex items-center justify-between py-2 border-b border-slate-200">
              <span className="text-[#75869D]">Platform Commission</span>
              <span className="font-semibold text-[#15966B] tabular-nums">
                {platformSettings.financeSettings.platformCommissionPercent}%
              </span>
            </div>
            <div className="flex items-center justify-between py-2 border-b border-slate-200">
              <span className="text-[#75869D]">Minimum Withdrawal</span>
              <span className="font-semibold text-[#172B46] tabular-nums">
                {formatKes(platformSettings.financeSettings.minWithdrawalKes)}
              </span>
            </div>
            <div className="flex items-center justify-between py-2">
              <span className="text-[#75869D]">Official Dispatch Identity</span>
              <span className="typo-tech font-medium text-[#1265C8]">
                {platformSettings.officialEmail}
              </span>
            </div>
          </div>
        </ControlCard>

        <ControlCard>
          <h3 className="typo-card-heading text-[#172B46] mb-3">
            Department Workplaces Overview
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {DEPARTMENTS_CATALOG.map((d) => {
              const activeCount = staffMembers.filter(
                (m) =>
                  m.status === 'ACTIVE' &&
                  (m.department === d.id || m.additionalDepartments?.includes(d.id))
              ).length;
              return (
                <div
                  key={d.id}
                  className={`p-3 ${SUB_PANEL_CLASS} flex items-center justify-between`}
                >
                  <span className="text-[12px] font-semibold text-[#172B46]">{d.label}</span>
                  <span className="text-[12px] font-bold text-[#15966B] tabular-nums">
                    {activeCount} active
                  </span>
                </div>
              );
            })}
          </div>
        </ControlCard>
      </div>
    </div>
  );
}

// =========================================================================
// 2. STAFF & SHAREABLE INVITATIONS (SUPER ADMIN ONLY)
// =========================================================================

export function StaffInvitationsModule({
  staffMembers: initialMembers = [],
  staffInvitations: initialInvites = [],
  staffWorkplaces: initialWorkplaces = [],
  loginHistory: initialHistory = [],
}: {
  staffMembers: StaffMemberRecord[];
  staffInvitations: StaffInvitationRecord[];
  staffWorkplaces?: StaffWorkplaceRecord[];
  loginHistory: StaffLoginHistoryEntry[];
}) {
  const { firebaseUser } = useAuth();
  const [members, setMembers] = useState<StaffMemberRecord[]>(() => toArray(initialMembers));
  const [invites, setInvites] = useState<StaffInvitationRecord[]>(() => toArray(initialInvites));
  const [workplaces, setWorkplaces] = useState<StaffWorkplaceRecord[]>(() =>
    toArray(initialWorkplaces)
  );
  const [history, setHistory] = useState<StaffLoginHistoryEntry[]>(() => toArray(initialHistory));
  const [staffAuditLogs, setStaffAuditLogs] = useState<OperationalAuditLog[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [staffEmail, setStaffEmail] = useState('');
  const [staffName, setStaffName] = useState('');
  const [staffPhone, setStaffPhone] = useState('');
  const [staffCode, setStaffCode] = useState('');
  const [department, setDepartment] = useState<DepartmentId>('user_management');
  const [additionalDepartments, setAdditionalDepartments] = useState<DepartmentId[]>([]);
  const [roleTitle, setRoleTitle] = useState(
    DEPARTMENTS_CATALOG[0]?.roleTitles?.[0] || 'Staff Officer'
  );
  const [assignedRole, setAssignedRole] = useState('Staff Member');
  const [notes, setNotes] = useState('');
  const [permissions, setPermissions] = useState<StaffPermissionAction[]>(
    toArray(DEPARTMENTS_CATALOG[0]?.defaultPermissions)
  );
  const [expiresInDays, setExpiresInDays] = useState(7);
  const [sendEmail, setSendEmail] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createdLink, setCreatedLink] = useState<string | null>(null);
  const [createdWorkplaceId, setCreatedWorkplaceId] = useState<string | null>(null);
  const [copiedMsg, setCopiedMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const [actionBusyKey, setActionBusyKey] = useState<string | null>(null);
  const [reasonDrafts, setReasonDrafts] = useState<Record<string, string>>({});

  const [previewWorkplace, setPreviewWorkplace] = useState<StaffWorkplaceRecord | null>(null);
  const [editingWorkplace, setEditingWorkplace] = useState<StaffWorkplaceRecord | null>(null);
  const [editDept, setEditDept] = useState<DepartmentId>('user_management');
  const [editExtraDepts, setEditExtraDepts] = useState<DepartmentId[]>([]);
  const [editRoleTitle, setEditRoleTitle] = useState('');
  const [editAssignedRole, setEditAssignedRole] = useState('');
  const [editStaffCode, setEditStaffCode] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editPermissions, setEditPermissions] = useState<StaffPermissionAction[]>(['view']);
  const [editBusy, setEditBusy] = useState(false);

  useEffect(() => setMembers(toArray(initialMembers)), [initialMembers]);
  useEffect(() => setInvites(toArray(initialInvites)), [initialInvites]);
  useEffect(() => setWorkplaces(toArray(initialWorkplaces)), [initialWorkplaces]);
  useEffect(() => setHistory(toArray(initialHistory)), [initialHistory]);

  const refreshAll = async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await adminFetchStaffData(firebaseUser);
      setMembers(toArray(res?.staffMembers));
      setInvites(toArray(res?.staffInvitations));
      setWorkplaces(toArray(res?.staffWorkplaces));
      setHistory(toArray(res?.loginHistory));
      setStaffAuditLogs(toArray(res?.staffAuditLogs));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to refresh staff directory.';
      setLoadError(msg);
      setNotice({
        ok: false,
        text: msg,
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshAll();
  }, [firebaseUser?.uid]);

  const handleSelectDept = (next: DepartmentId) => {
    setDepartment(next);
    const def = getDepartmentDefinition(next);
    setRoleTitle(def.roleTitles[0] || 'Staff Officer');
    setPermissions(def.defaultPermissions);
    setAdditionalDepartments((prev) => prev.filter((d) => d !== next));
  };

  const togglePermission = (perm: StaffPermissionAction) => {
    setPermissions((prev) => {
      if (perm === 'view') return prev;
      return prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm];
    });
  };

  const toggleExtraDept = (deptId: DepartmentId) => {
    if (deptId === department) return;
    setAdditionalDepartments((prev) =>
      prev.includes(deptId) ? prev.filter((d) => d !== deptId) : [...prev, deptId]
    );
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setCreating(true);
    setNotice(null);
    setCreatedLink(null);
    setCreatedWorkplaceId(null);
    try {
      let normalizedPhone: string | undefined;
      if (staffPhone.trim()) {
        const phoneErr = validatePhoneNumber(staffPhone, 'KE');
        if (phoneErr) {
          throw new Error(phoneErr);
        }
        normalizedPhone = normalizePhoneToE164(staffPhone, 'KE');
      }
      const res = await adminCreateStaffInvitation(firebaseUser, {
        staffEmail,
        staffName,
        staffPhone: normalizedPhone,
        staffCode: staffCode.trim() || undefined,
        department,
        additionalDepartments,
        roleTitle,
        assignedRole: assignedRole.trim() || roleTitle,
        notes: notes.trim() || undefined,
        permissions,
        expiresInDays,
        sendEmail,
      });
      const fullUrl = `${window.location.origin}${res.shareablePath}`;
      setCreatedLink(fullUrl);
      setCreatedWorkplaceId(res.workplaceId || null);
      setNotice({
        ok: true,
        text: res.emailSent
          ? `Workplace ${res.workplaceId} provisioned & invitation dispatched via ${OFFICIAL_EMAIL_IDENTITY.officialEmail}.`
          : `Workplace ${res.workplaceId} provisioned and shareable invite created (${
              res.emailReason || 'copy or share link below'
            }).`,
      });
      setStaffEmail('');
      setStaffName('');
      setStaffPhone('');
      setStaffCode('');
      setNotes('');
      await refreshAll();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to create staff invitation.',
      });
    } finally {
      setCreating(false);
    }
  };

  const copyToClipboard = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMsg(`${label} copied.`);
      setTimeout(() => setCopiedMsg(null), 2500);
    } catch {
      setCopiedMsg('Select and copy manually.');
    }
  };

  const buildWhatsAppShareUrl = (
    inviteUrl: string,
    recipientName: string,
    deptLabel: string,
    roleName: string
  ) => {
    const text = `SWAS TASKS Staff Onboarding Invitation\nHello ${recipientName}, your ${deptLabel} Workplace (${roleName}) has been provisioned.\nOpen your private onboarding link:\n${inviteUrl}`;
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  };

  const handleStaffAction = async (
    uid: string,
    action: 'activate' | 'suspend' | 'revoke' | 'reactivate'
  ) => {
    if (!firebaseUser) return;
    setActionBusyKey(`staff:${uid}`);
    setNotice(null);
    try {
      const reason = (reasonDrafts[uid] || '').trim();
      await adminUpdateStaffStatus(firebaseUser, uid, { action, reason });
      setNotice({ ok: true, text: `Updated staff account (${action}).` });
      await refreshAll();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to update staff status.',
      });
    } finally {
      setActionBusyKey(null);
    }
  };

  const handleRevokeStaffSession = async (uid: string) => {
    if (!firebaseUser) return;
    setActionBusyKey(`session:${uid}`);
    setNotice(null);
    try {
      await adminRevokeStaffSession(firebaseUser, uid);
      setNotice({
        ok: true,
        text: 'Revoked active Firebase Auth refresh tokens for this staff account.',
      });
      await refreshAll();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to revoke active staff session.',
      });
    } finally {
      setActionBusyKey(null);
    }
  };

  const handleWorkplaceTransition = async (
    wp: StaffWorkplaceRecord,
    action: 'approve' | 'reject' | 'activate' | 'deactivate' | 'suspend' | 'reactivate'
  ) => {
    if (!firebaseUser) return;
    setActionBusyKey(`wp:${wp.id}`);
    setNotice(null);
    try {
      const reason = (reasonDrafts[wp.id] || '').trim();
      await adminTransitionWorkplaceStatus(firebaseUser, wp.id, action, reason);
      setNotice({ ok: true, text: `Workplace ${wp.id} updated (${action}).` });
      await refreshAll();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to update workplace status.',
      });
    } finally {
      setActionBusyKey(null);
    }
  };

  const handleDeletePendingWorkplace = async (wp: StaffWorkplaceRecord) => {
    if (!firebaseUser) return;
    setActionBusyKey(`wp:${wp.id}`);
    setNotice(null);
    try {
      await adminDeletePendingWorkplace(firebaseUser, wp.id);
      setNotice({ ok: true, text: `Deleted unoccupied workplace ${wp.id}.` });
      await refreshAll();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to delete workplace.',
      });
    } finally {
      setActionBusyKey(null);
    }
  };

  const openEditModal = (wp: StaffWorkplaceRecord) => {
    setEditingWorkplace(wp);
    setEditDept(wp.department);
    setEditExtraDepts(toArray(wp.additionalDepartments));
    setEditRoleTitle(wp.roleTitle || '');
    setEditAssignedRole(wp.assignedRole || wp.roleTitle || '');
    setEditStaffCode(wp.staffCode || '');
    setEditNotes(wp.notes || '');
    setEditPermissions(toArray(wp.permissions));
  };

  const handleSaveWorkplaceEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !editingWorkplace) return;
    setEditBusy(true);
    setNotice(null);
    try {
      await adminUpdateStaffWorkplace(firebaseUser, editingWorkplace.id, {
        department: editDept,
        additionalDepartments: editExtraDepts.filter((d) => d !== editDept),
        roleTitle: editRoleTitle.trim(),
        assignedRole: editAssignedRole.trim(),
        staffCode: editStaffCode.trim(),
        notes: editNotes.trim(),
        permissions: editPermissions.length > 0 ? editPermissions : ['view'],
      });
      setNotice({
        ok: true,
        text: `Updated department, role, and permissions for workplace ${editingWorkplace.id}.`,
      });
      setEditingWorkplace(null);
      await refreshAll();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to update workplace settings.',
      });
    } finally {
      setEditBusy(false);
    }
  };

  const handleResendInvite = async (invId: string) => {
    if (!firebaseUser) return;
    setActionBusyKey(`inv:${invId}`);
    setNotice(null);
    try {
      const res = await adminResendStaffInvitation(firebaseUser, invId);
      setNotice({
        ok: res.emailSent,
        text: res.emailSent
          ? `Invitation email resent via ${OFFICIAL_EMAIL_IDENTITY.officialEmail}.`
          : `Resend attempted (${res.emailReason || res.emailStatus || 'not delivered'}). Share link manually below.`,
      });
      await refreshAll();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to resend invitation.',
      });
    } finally {
      setActionBusyKey(null);
    }
  };

  const handleExtendInvite = async (invId: string) => {
    if (!firebaseUser) return;
    setActionBusyKey(`inv:${invId}`);
    setNotice(null);
    try {
      const res = await adminExtendStaffInvitation(firebaseUser, invId, 7);
      setNotice({
        ok: true,
        text: `Extended invitation expiry to ${new Date(res.expiresAtMs).toLocaleDateString('en-KE')}.`,
      });
      await refreshAll();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to extend invitation.',
      });
    } finally {
      setActionBusyKey(null);
    }
  };

  const handleRevokeInvite = async (id: string) => {
    if (!firebaseUser) return;
    setActionBusyKey(`inv:${id}`);
    try {
      await adminRevokeStaffInvitation(firebaseUser, id);
      setNotice({ ok: true, text: 'Invitation and linked pre-provisioned workplace revoked.' });
      await refreshAll();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to revoke invitation.',
      });
    } finally {
      setActionBusyKey(null);
    }
  };

  const deptMeta = getDepartmentDefinition(department);
  const inviteById = useMemo(() => {
    const map = new Map<string, StaffInvitationRecord>();
    invites.forEach((inv) => map.set(inv.id, inv));
    return map;
  }, [invites]);

  return (
    <div className="space-y-6">
      {notice && (
        <div
          className={`p-3.5 rounded-lg border text-[13px] ${
            notice.ok
              ? 'bg-emerald-50 border-emerald-200 text-[#15966B]'
              : 'bg-red-50 border-red-200 text-[#D34552]'
          }`}
        >
          {notice.text}
        </div>
      )}

      {createdLink && (
        <ControlCard className="border-emerald-200 bg-emerald-50/70">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <p className="text-[12px] font-bold uppercase tracking-wider text-[#15966B]">
                Provisioned Workplace {createdWorkplaceId || ''} &amp; Onboarding Link Ready
              </p>
              <p className="typo-tech text-[#172B46] break-all">{createdLink}</p>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void copyToClipboard(createdLink, 'Staff invite link')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1265C8] hover:bg-[#102B50] text-white typo-button cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" /> Copy Link
              </button>
              <a
                href={buildWhatsAppShareUrl(
                  createdLink,
                  staffName || 'Team Member',
                  deptMeta.label,
                  roleTitle
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#15966B] hover:bg-[#117e59] text-white typo-button"
              >
                <MessageCircle className="w-3.5 h-3.5" /> Share on WhatsApp
              </a>
            </div>
          </div>
          {copiedMsg && <p className="text-[12px] text-[#15966B] mt-2">{copiedMsg}</p>}
        </ControlCard>
      )}

      <ControlCard>
        <div className="flex items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="typo-card-heading text-[#172B46]">
              Invite Staff &amp; Auto-Provision Workplace
            </h3>
            <p className="typo-meta text-[#75869D]">
              Immediately provisions a scoped Department Workplace and single-use invitation link locked to the invited email.
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void refreshAll()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-[12px] font-semibold text-[#42556F] hover:text-[#172B46] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>

        <form onSubmit={handleCreateInvite} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3.5">
            <div>
              <label className="block typo-label text-[#42556F] mb-1">Staff Full Name</label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={staffName}
                onChange={(e) => setStaffName(e.target.value)}
                placeholder="e.g., Grace Wanjiku"
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className="block typo-label text-[#42556F] mb-1">Staff Email Address</label>
              <input
                type="email"
                required
                value={staffEmail}
                onChange={(e) => setStaffEmail(e.target.value)}
                placeholder="staff@example.com"
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className="block typo-label text-[#42556F] mb-1">
                Staff Phone (Optional)
              </label>
              <input
                type="tel"
                maxLength={24}
                value={staffPhone}
                onChange={(e) => setStaffPhone(e.target.value)}
                placeholder="+2547..."
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className="block typo-label text-[#42556F] mb-1">
                Primary Department Workplace
              </label>
              <select
                value={department}
                onChange={(e) => handleSelectDept(e.target.value as DepartmentId)}
                className={INPUT_CLASS}
              >
                {DEPARTMENTS_CATALOG.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block typo-label text-[#42556F] mb-1">
                Staff Code (Optional)
              </label>
              <input
                type="text"
                maxLength={32}
                value={staffCode}
                onChange={(e) => setStaffCode(e.target.value)}
                placeholder="e.g., SWAS-FIN-04"
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5">
            <div className="md:col-span-2">
              <label className="block typo-label text-[#42556F] mb-1">Role Title</label>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={roleTitle}
                  onChange={(e) => setRoleTitle(e.target.value)}
                  className="flex-1 min-w-[180px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-[13px] text-[#172B46] focus:border-[#1265C8] focus:outline-none"
                />
                <div className="flex flex-wrap gap-1.5 items-center">
                  {toArray(deptMeta?.roleTitles).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setRoleTitle(preset)}
                      className="px-2.5 py-1 rounded-md bg-[#E9F2FF] border border-[#1265C8]/20 text-[11px] font-medium text-[#1265C8] hover:bg-[#dcebff] cursor-pointer"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div>
              <label className="block typo-label text-[#42556F] mb-1">Assigned Role</label>
              <input
                type="text"
                maxLength={60}
                value={assignedRole}
                onChange={(e) => setAssignedRole(e.target.value)}
                placeholder="e.g., Department Reviewer"
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className="block typo-label text-[#42556F] mb-1">Expiry Window (Days)</label>
              <input
                type="number"
                min={1}
                max={30}
                value={expiresInDays}
                onChange={(e) => setExpiresInDays(Number(e.target.value) || 7)}
                className={`${INPUT_CLASS} tabular-nums`}
              />
            </div>
          </div>

          <div>
            <label className="block typo-label text-[#42556F] mb-1">
              Workplace Notes / Onboarding Instructions (Optional)
            </label>
            <input
              type="text"
              maxLength={300}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional instructions visible in Control Centre & workplace summary..."
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label className="block typo-label text-[#42556F] mb-1.5">
              Authorized Actions in Department
            </label>
            <div className="flex flex-wrap gap-2">
              {ALL_STAFF_PERMISSIONS.map((p) => {
                const checked = permissions.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => togglePermission(p.id)}
                    className={`px-2.5 py-1.5 rounded-lg border text-[12px] font-medium cursor-pointer ${
                      checked
                        ? 'bg-[#E9F2FF] border-[#1265C8] text-[#1265C8]'
                        : 'bg-[#F3F6FA] border-slate-200 text-[#42556F]'
                    }`}
                  >
                    {checked ? '✓ ' : ''}
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block typo-label text-[#42556F] mb-1.5">
              Additional Departments (Optional)
            </label>
            <div className="flex flex-wrap gap-2">
              {DEPARTMENTS_CATALOG.filter((d) => d.id !== department).map((d) => {
                const active = additionalDepartments.includes(d.id);
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => toggleExtraDept(d.id)}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer ${
                      active
                        ? 'bg-[#E9F2FF] border-[#1265C8] text-[#1265C8]'
                        : 'bg-white border-slate-200 text-[#75869D]'
                    }`}
                  >
                    {active ? '✓ ' : '+ '}
                    {d.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2 text-[12px] text-[#42556F] cursor-pointer">
              <input
                type="checkbox"
                checked={sendEmail}
                onChange={(e) => setSendEmail(e.target.checked)}
                className="rounded"
              />
              Dispatch branded onboarding email via {OFFICIAL_EMAIL_IDENTITY.officialEmail}
            </label>
            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#1265C8] hover:bg-[#102B50] text-white typo-button disabled:opacity-60 cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              {creating ? 'Provisioning Workplace...' : 'Create Staff Invitation & Provision Workplace'}
            </button>
          </div>
        </form>
      </ControlCard>

      {/* Immediate Pre-Provisioned & Active Staff Workplaces */}
      <ControlCard>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="typo-card-heading text-[#172B46]">
              Provisioned Staff Workplaces ({workplaces.length})
            </h3>
            <p className="typo-meta text-[#75869D]">
              Created automatically upon invitation issuance. Preview modules, edit permissions, share invite links, or manage activation before and after registration.
            </p>
          </div>
          {copiedMsg && <span className="text-[12px] font-semibold text-[#15966B]">{copiedMsg}</span>}
        </div>

        {workplaces.length === 0 ? (
          <p className="typo-body text-[#75869D]">
            No staff workplaces provisioned yet. Issuing a staff invitation immediately provisions one here.
          </p>
        ) : (
          <div className="space-y-3">
            {workplaces.map((wp) => {
              const linkedInvite = inviteById.get(wp.invitationId);
              const shareUrl = linkedInvite?.shareablePath
                ? `${window.location.origin}${linkedInvite.shareablePath}`
                : '';
              const tone =
                wp.status === 'ACTIVE'
                  ? 'emerald'
                  : wp.status === 'INVITED' || wp.status === 'WORKPLACE_PENDING_ACTIVATION'
                    ? 'amber'
                    : 'rose';
              const wpPerms = toArray(wp.permissions);
              const wpModules = toArray(wp.enabledModules);
              const canDelete = !wp.occupied && wp.status !== 'ACTIVE';
              const busy = actionBusyKey === `wp:${wp.id}` || actionBusyKey === `inv:${wp.invitationId}`;

              return (
                <div key={wp.id} className={`p-4 ${SUB_PANEL_CLASS} space-y-2.5`}>
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-[14px] font-bold text-[#172B46]">{wp.workplaceTitle}</p>
                        <StatusPill label={wp.status} tone={tone} />
                        <StatusPill label={wp.departmentLabel} tone="blue" />
                        {wp.staffCode && (
                          <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[11px] font-mono text-[#42556F]">
                            {wp.staffCode}
                          </span>
                        )}
                      </div>
                      <p className="typo-meta text-[#75869D]">
                        <strong className="text-[#172B46]">{wp.staffName}</strong> ({wp.staffEmail}) · Role:{' '}
                        <strong className="text-[#172B46]">{wp.roleTitle}</strong>
                        {wp.assignedRole ? ` (${wp.assignedRole})` : ''} · Workplace ID:{' '}
                        <span className="font-mono text-[#172B46]">{wp.id}</span>
                      </p>
                      <p className="text-[11px] text-[#5B6D85]">
                        Occupation:{' '}
                        <strong className="text-[#172B46]">
                          {wp.occupied && wp.linkedUid
                            ? `Linked UID ${wp.linkedUid}`
                            : 'Unoccupied (Pre-provisioned for invited email)'}
                        </strong>{' '}
                        · Permissions: {wpPerms.join(', ') || 'view'} · Modules: {wpModules.length}
                      </p>
                      {wp.notes && (
                        <p className="text-[11px] text-[#42556F] italic">Note: {wp.notes}</p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPreviewWorkplace(wp)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#E9F2FF] border border-[#1265C8]/25 text-[#1265C8] hover:bg-[#dcebff] text-[11px] font-semibold cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" /> Preview Workplace
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(wp)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-[#172B46] hover:bg-slate-50 text-[11px] font-semibold cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" /> Edit Role / Dept / Perms
                      </button>
                      {shareUrl && (
                        <>
                          <button
                            type="button"
                            onClick={() => void copyToClipboard(shareUrl, 'Invite link')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-[#1265C8] hover:bg-[#E9F2FF] text-[11px] font-semibold cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" /> Copy Invite
                          </button>
                          <a
                            href={buildWhatsAppShareUrl(
                              shareUrl,
                              wp.staffName,
                              wp.departmentLabel,
                              wp.roleTitle
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#15966B]/10 border border-[#15966B]/30 text-[#15966B] hover:bg-[#15966B]/20 text-[11px] font-semibold"
                          >
                            <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
                          </a>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleResendInvite(wp.invitationId)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-[#42556F] hover:text-[#172B46] text-[11px] font-semibold disabled:opacity-60 cursor-pointer"
                          >
                            <Mail className="w-3.5 h-3.5" /> Resend Email
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleExtendInvite(wp.invitationId)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-[#42556F] hover:text-[#172B46] text-[11px] font-semibold disabled:opacity-60 cursor-pointer"
                          >
                            <Timer className="w-3.5 h-3.5" /> +7d Expiry
                          </button>
                        </>
                      )}

                      {wp.status === 'WORKPLACE_PENDING_ACTIVATION' && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleWorkplaceTransition(wp, 'approve')}
                            className="px-2.5 py-1.5 rounded-lg bg-[#15966B] hover:bg-[#117e59] text-white text-[11px] font-semibold disabled:opacity-60 cursor-pointer"
                          >
                            Approve &amp; Activate
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleWorkplaceTransition(wp, 'reject')}
                            className="px-2.5 py-1.5 rounded-lg bg-[#D34552] hover:bg-[#b53340] text-white text-[11px] font-semibold disabled:opacity-60 cursor-pointer"
                          >
                            Reject
                          </button>
                        </>
                      )}

                      {wp.status === 'ACTIVE' && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleWorkplaceTransition(wp, 'suspend')}
                            className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold disabled:opacity-60 cursor-pointer"
                          >
                            Suspend
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleWorkplaceTransition(wp, 'deactivate')}
                            className="px-2.5 py-1.5 rounded-lg bg-[#D34552] hover:bg-[#b53340] text-white text-[11px] font-semibold disabled:opacity-60 cursor-pointer"
                          >
                            Deactivate
                          </button>
                        </>
                      )}

                      {(wp.status === 'SUSPENDED' || wp.status === 'REVOKED') && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleWorkplaceTransition(wp, 'reactivate')}
                          className="px-2.5 py-1.5 rounded-lg bg-[#1265C8] hover:bg-[#102B50] text-white text-[11px] font-semibold disabled:opacity-60 cursor-pointer"
                        >
                          Reactivate
                        </button>
                      )}

                      {wp.status === 'INVITED' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRevokeInvite(wp.invitationId)}
                          className="px-2.5 py-1.5 rounded-lg bg-red-50 border border-red-200 text-[#D34552] hover:bg-red-100 text-[11px] font-semibold disabled:opacity-60 cursor-pointer"
                        >
                          Revoke
                        </button>
                      )}

                      {canDelete && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeletePendingWorkplace(wp)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-red-200 text-[#D34552] hover:bg-red-50 text-[11px] font-semibold disabled:opacity-60 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Delete
                        </button>
                      )}
                    </div>
                  </div>

                  {wp.status !== 'REVOKED' && wp.status !== 'EXPIRED' && (
                    <input
                      type="text"
                      value={reasonDrafts[wp.id] || ''}
                      onChange={(e) =>
                        setReasonDrafts((prev) => ({ ...prev, [wp.id]: e.target.value }))
                      }
                      placeholder="Audit note / required reason for Reject, Suspend, or Deactivate..."
                      className={INPUT_CLASS}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </ControlCard>

      <ControlCard>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="typo-card-heading text-[#172B46]">
            Staff Directory &amp; Access Activation ({members.length})
          </h3>
          <button
            type="button"
            disabled={loading}
            onClick={() => void refreshAll()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-[12px] font-semibold text-[#42556F] hover:text-[#172B46] disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Loading...' : 'Reload Staff'}
          </button>
        </div>

        {loadError && (
          <div className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-[13px] text-[#D34552]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Unable to load registered staff directory</p>
                <p className="text-[12px] text-[#7F232C] mt-0.5">{loadError}</p>
              </div>
            </div>
            <button
              type="button"
              disabled={loading}
              onClick={() => void refreshAll()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#D34552] hover:bg-[#b53340] text-white text-[12px] font-semibold shrink-0 disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Retry Loading Staff
            </button>
          </div>
        )}

        {loading && members.length === 0 ? (
          <p className="typo-body text-[#75869D] py-2">Loading registered staff directory...</p>
        ) : loadError && members.length === 0 ? null : members.length === 0 ? (
          <p className="typo-body text-[#75869D]">No staff members registered yet.</p>
        ) : (
          <div className="space-y-3">
            {members.map((m) => {
              const deptLabel = getDepartmentDefinition(m.department).label;
              const memberPermissions = toArray(m.permissions);
              const tone =
                m.status === 'ACTIVE'
                  ? 'emerald'
                  : m.status === 'PENDING_VERIFICATION' || m.status === 'INVITED'
                    ? 'amber'
                    : 'rose';
              return (
                <div key={m.uid} className={`p-4 ${SUB_PANEL_CLASS} space-y-2.5`}>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-[14px] font-bold text-[#172B46]">{m.displayName}</p>
                        <StatusPill label={m.status} tone={tone} />
                        <StatusPill label={deptLabel} tone="blue" />
                        {m.workplaceId && (
                          <span className="text-[11px] font-mono text-[#5B6D85]">
                            {m.workplaceId}
                          </span>
                        )}
                      </div>
                      <p className="typo-meta text-[#75869D] mt-0.5">
                        {m.email} · {m.roleTitle} · Permissions:{' '}
                        {memberPermissions.length > 0 ? memberPermissions.join(', ') : 'view'}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {m.status === 'PENDING_VERIFICATION' && (
                        <button
                          type="button"
                          disabled={actionBusyKey === `staff:${m.uid}`}
                          onClick={() => void handleStaffAction(m.uid, 'activate')}
                          className="px-3 py-1.5 rounded-lg bg-[#15966B] hover:bg-[#117e59] text-white text-[12px] font-semibold cursor-pointer"
                        >
                          Activate Staff
                        </button>
                      )}
                      {m.status === 'ACTIVE' && (
                        <button
                          type="button"
                          disabled={actionBusyKey === `staff:${m.uid}`}
                          onClick={() => void handleStaffAction(m.uid, 'suspend')}
                          className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[12px] font-semibold cursor-pointer"
                        >
                          Suspend
                        </button>
                      )}
                      {(m.status === 'SUSPENDED' || m.status === 'REVOKED') && (
                        <button
                          type="button"
                          disabled={actionBusyKey === `staff:${m.uid}`}
                          onClick={() => void handleStaffAction(m.uid, 'reactivate')}
                          className="px-3 py-1.5 rounded-lg bg-[#1265C8] hover:bg-[#102B50] text-white text-[12px] font-semibold cursor-pointer"
                        >
                          Reactivate
                        </button>
                      )}
                      {!m.uid.startsWith('pending_') && (
                        <button
                          type="button"
                          disabled={actionBusyKey === `session:${m.uid}`}
                          onClick={() => void handleRevokeStaffSession(m.uid)}
                          className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-[#42556F] hover:text-[#172B46] text-[12px] font-semibold cursor-pointer"
                        >
                          Revoke Session
                        </button>
                      )}
                      {m.status !== 'REVOKED' && (
                        <button
                          type="button"
                          disabled={actionBusyKey === `staff:${m.uid}`}
                          onClick={() => void handleStaffAction(m.uid, 'revoke')}
                          className="px-3 py-1.5 rounded-lg bg-[#D34552] hover:bg-[#b53340] text-white text-[12px] font-semibold cursor-pointer"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  </div>
                  {m.status !== 'REVOKED' && m.status !== 'INVITED' && (
                    <input
                      type="text"
                      value={reasonDrafts[m.uid] || ''}
                      onChange={(e) =>
                        setReasonDrafts((prev) => ({ ...prev, [m.uid]: e.target.value }))
                      }
                      placeholder="Optional note / required reason before Suspend or Revoke..."
                      className={INPUT_CLASS}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </ControlCard>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <ControlCard>
          <h3 className="typo-card-heading text-[#172B46] mb-3">
            Staff Invitations ({invites.length})
          </h3>
          {invites.length === 0 ? (
            <p className="typo-body text-[#75869D]">No invitations issued yet.</p>
          ) : (
            <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
              {invites.map((inv) => {
                const isClaimable =
                  inv.status === 'INVITED' ||
                  inv.status === 'PENDING' ||
                  inv.status === 'REGISTRATION_PENDING';
                const invUrl = inv.shareablePath
                  ? `${window.location.origin}${inv.shareablePath}`
                  : '';
                return (
                  <div key={inv.id} className={`p-3.5 ${SUB_PANEL_CLASS} space-y-1.5`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[#172B46]">
                        {inv.staffEmail}
                      </span>
                      <StatusPill
                        label={inv.status}
                        tone={
                          inv.status === 'ACTIVE' || inv.status === 'ACTIVATED'
                            ? 'emerald'
                            : isClaimable ||
                                inv.status === 'WORKPLACE_PENDING_ACTIVATION' ||
                                inv.status === 'CLAIMED_PENDING_APPROVAL'
                              ? 'amber'
                              : 'rose'
                        }
                      />
                    </div>
                    <p className="typo-meta text-[#75869D]">
                      {getDepartmentDefinition(inv.department).label} · {inv.roleTitle}
                      {inv.workplaceId ? ` · Workplace: ${inv.workplaceId}` : ''}
                    </p>
                    {isClaimable && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {invUrl && (
                          <>
                            <button
                              type="button"
                              onClick={() => void copyToClipboard(invUrl, 'Invite URL')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#E9F2FF] text-[#1265C8] text-[11px] font-semibold cursor-pointer"
                            >
                              <Copy className="w-3 h-3" /> Copy Link
                            </button>
                            <a
                              href={buildWhatsAppShareUrl(
                                invUrl,
                                inv.staffName,
                                getDepartmentDefinition(inv.department).label,
                                inv.roleTitle
                              )}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#15966B]/10 text-[#15966B] text-[11px] font-semibold"
                            >
                              <MessageCircle className="w-3 h-3" /> WhatsApp
                            </a>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleResendInvite(inv.id)}
                          className="px-2.5 py-1 rounded-md bg-white border border-slate-300 text-[#42556F] text-[11px] font-semibold cursor-pointer"
                        >
                          Resend
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleExtendInvite(inv.id)}
                          className="px-2.5 py-1 rounded-md bg-white border border-slate-300 text-[#42556F] text-[11px] font-semibold cursor-pointer"
                        >
                          +7d Expiry
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRevokeInvite(inv.id)}
                          className="px-2.5 py-1 rounded-md bg-red-50 border border-red-200 text-[#D34552] text-[11px] font-semibold cursor-pointer"
                        >
                          Revoke
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </ControlCard>

        <ControlCard>
          <h3 className="typo-card-heading text-[#172B46] mb-3">
            Staff &amp; Admin Login History ({history.length})
          </h3>
          {history.length === 0 ? (
            <p className="typo-body text-[#75869D]">No administrative login events recorded yet.</p>
          ) : (
            <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
              {history.map((h) => (
                <div
                  key={h.id}
                  className={`p-3 ${SUB_PANEL_CLASS} flex items-center justify-between gap-3 text-[12px]`}
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-[#172B46] truncate">{h.email}</p>
                    <p className="text-[#75869D] truncate">
                      {h.department} · {h.portal} {h.ipHint ? `· ${h.ipHint}` : ''}
                    </p>
                  </div>
                  <span className="typo-tech text-[#75869D] shrink-0">
                    {new Date(h.createdAtMs).toLocaleString('en-KE')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </ControlCard>
      </div>

      {/* Staff & Workplace Audit Trail */}
      <ControlCard>
        <h3 className="typo-card-heading text-[#172B46] mb-3">
          Staff Provisioning &amp; Access Audit Trail ({staffAuditLogs.length})
        </h3>
        {staffAuditLogs.length === 0 ? (
          <p className="typo-body text-[#75869D]">No staff provisioning or lifecycle audit events recorded yet.</p>
        ) : (
          <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
            {staffAuditLogs.slice(0, 40).map((log) => (
              <div
                key={log.id}
                className={`p-3 ${SUB_PANEL_CLASS} flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[12px]`}
              >
                <div className="min-w-0">
                  <p className="font-semibold text-[#172B46]">
                    {log.action} · <span className="font-mono text-[#1265C8]">{log.entityId}</span>
                  </p>
                  <p className="text-[#42556F]">{log.details}</p>
                </div>
                <span className="typo-tech text-[#75869D] shrink-0">
                  {log.actorEmail} · {new Date(log.createdAtMs).toLocaleString('en-KE')}
                </span>
              </div>
            ))}
          </div>
        )}
      </ControlCard>

      {/* Preview Provisioned Workplace Modal */}
      {previewWorkplace && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="max-w-lg w-full rounded-xl bg-white border border-slate-200 shadow-lg p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#1265C8]">
                  Workplace Provisioning Preview
                </p>
                <h4 className="typo-section-heading text-[#172B46]">
                  {previewWorkplace.workplaceTitle}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setPreviewWorkplace(null)}
                aria-label="Close preview"
                className="w-8 h-8 rounded-lg bg-[#F3F6FA] text-[#42556F] hover:text-[#172B46] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-lg bg-[#F3F6FA] border border-slate-200 space-y-1.5 text-[12px]">
              <div className="flex justify-between gap-2">
                <span className="text-[#75869D]">Workplace ID</span>
                <span className="font-mono font-semibold text-[#172B46]">{previewWorkplace.id}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#75869D]">Assigned Staff</span>
                <span className="font-semibold text-[#172B46]">
                  {previewWorkplace.staffName} ({previewWorkplace.staffEmail})
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#75869D]">Status</span>
                <span className="font-bold text-[#1265C8]">{previewWorkplace.status}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#75869D]">Department / Role</span>
                <span className="font-semibold text-[#172B46]">
                  {previewWorkplace.departmentLabel} · {previewWorkplace.roleTitle}
                </span>
              </div>
            </div>

            <div>
              <p className="typo-label text-[#42556F] mb-1.5">Enabled Control Modules</p>
              <div className="flex flex-wrap gap-1.5">
                {toArray(previewWorkplace.enabledModules).map((mod) => (
                  <span
                    key={mod}
                    className="px-2.5 py-1 rounded-md bg-[#E9F2FF] text-[#1265C8] text-[11px] font-semibold"
                  >
                    {mod}
                  </span>
                ))}
              </div>
            </div>

            <div>
              <p className="typo-label text-[#42556F] mb-1.5">Authorized Action Permissions</p>
              <div className="flex flex-wrap gap-1.5">
                {toArray(previewWorkplace.permissions).map((perm) => (
                  <span
                    key={perm}
                    className="px-2.5 py-1 rounded-md bg-[#EAF8F2] text-[#15966B] text-[11px] font-semibold"
                  >
                    {perm}
                  </span>
                ))}
              </div>
            </div>

            {previewWorkplace.notes && (
              <div className="p-3 rounded-lg bg-[#F9FBFE] border border-slate-200 text-[12px] text-[#42556F]">
                <strong>Notes:</strong> {previewWorkplace.notes}
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setPreviewWorkplace(null)}
                className="px-4 py-2 rounded-lg bg-[#102B50] text-white typo-button hover:bg-[#1265C8] cursor-pointer"
              >
                Close Preview
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Provisioned Workplace Modal */}
      {editingWorkplace && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveWorkplaceEdit}
            className="max-w-lg w-full rounded-xl bg-white border border-slate-200 shadow-lg p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#1265C8]">
                  Edit Provisioned Workplace
                </p>
                <h4 className="typo-section-heading text-[#172B46]">
                  {editingWorkplace.staffName} ({editingWorkplace.id})
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setEditingWorkplace(null)}
                aria-label="Close edit"
                className="w-8 h-8 rounded-lg bg-[#F3F6FA] text-[#42556F] hover:text-[#172B46] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block typo-label text-[#42556F] mb-1">Primary Department</label>
              <select
                value={editDept}
                onChange={(e) => {
                  const next = e.target.value as DepartmentId;
                  setEditDept(next);
                  setEditExtraDepts((prev) => prev.filter((d) => d !== next));
                }}
                className={INPUT_CLASS}
              >
                {DEPARTMENTS_CATALOG.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block typo-label text-[#42556F] mb-1">Role Title</label>
                <input
                  type="text"
                  required
                  value={editRoleTitle}
                  onChange={(e) => setEditRoleTitle(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className="block typo-label text-[#42556F] mb-1">Staff Code</label>
                <input
                  type="text"
                  value={editStaffCode}
                  onChange={(e) => setEditStaffCode(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div>
              <label className="block typo-label text-[#42556F] mb-1">Assigned Role</label>
              <input
                type="text"
                value={editAssignedRole}
                onChange={(e) => setEditAssignedRole(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>

            <div>
              <label className="block typo-label text-[#42556F] mb-1.5">Permissions</label>
              <div className="flex flex-wrap gap-1.5">
                {ALL_STAFF_PERMISSIONS.map((p) => {
                  const active = editPermissions.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        setEditPermissions((prev) => {
                          if (p.id === 'view') return prev;
                          return prev.includes(p.id)
                            ? prev.filter((x) => x !== p.id)
                            : [...prev, p.id];
                        })
                      }
                      className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold cursor-pointer ${
                        active
                          ? 'bg-[#E9F2FF] border-[#1265C8] text-[#1265C8]'
                          : 'bg-[#F3F6FA] border-slate-200 text-[#42556F]'
                      }`}
                    >
                      {active ? '✓ ' : ''}
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block typo-label text-[#42556F] mb-1">Notes</label>
              <input
                type="text"
                maxLength={300}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingWorkplace(null)}
                className="px-4 py-2 rounded-lg bg-white border border-slate-300 text-[#42556F] typo-button cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={editBusy}
                className="px-4 py-2 rounded-lg bg-[#1265C8] hover:bg-[#102B50] text-white typo-button disabled:opacity-60 cursor-pointer"
              >
                {editBusy ? 'Saving...' : 'Save Workplace Changes'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

// =========================================================================
// 3. USER & CLIENT MANAGEMENT MODULE
// =========================================================================

export function UserAndClientManagementModule({
  registeredUsers: rawUsers = [],
  accountApplications: rawApps = [],
  supportTickets: rawTickets = [],
  mode,
  canEdit = true,
  canApprove = true,
  canSuspend = true,
}: {
  registeredUsers: UserPrivate[];
  accountApplications: AccountApplicationRecord[];
  supportTickets: SupportTicket[];
  mode: 'all_users' | 'clients_only';
  canEdit?: boolean;
  canApprove?: boolean;
  canSuspend?: boolean;
}) {
  const registeredUsers = toArray(rawUsers);
  const accountApplications = toArray(rawApps);
  const supportTickets = toArray(rawTickets);
  const { firebaseUser } = useAuth();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [reasonDrafts, setReasonDrafts] = useState<Record<string, string>>({});
  const [rowOverrides, setRowOverrides] = useState<Record<string, Partial<UserPrivate>>>({});
  const [confirmTarget, setConfirmTarget] = useState<{
    uid: string;
    label: string;
    nextStatus: 'REJECTED' | 'SUSPENDED' | 'RESTRICTED' | 'CLOSED';
  } | null>(null);
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [ticketReplies, setTicketReplies] = useState<Record<string, string>>({});

  const mergedRows = useMemo(() => {
    const map = new Map<string, UserPrivate>();
    registeredUsers.forEach((u) => {
      const ov = rowOverrides[u.uid];
      map.set(u.uid, ov ? { ...u, ...ov } : u);
    });
    accountApplications.forEach((app) => {
      if (!map.has(app.userId)) {
        const base: UserPrivate = {
          uid: app.userId,
          email: app.email,
          displayName: app.displayName || app.username || app.email,
          username: app.username,
          role: app.role || 'worker',
          accountStatus: app.accountStatus,
          statusReason: app.statusReason,
          country: 'KE',
          preferredCurrency: 'KES',
        };
        const ov = rowOverrides[app.userId];
        map.set(app.userId, ov ? { ...base, ...ov } : base);
      }
    });
    return Array.from(map.values()).filter((u) => {
      if (mode === 'clients_only' && u.role !== 'client') return false;
      const st = u.accountStatus || 'PENDING_ADMIN_APPROVAL';
      if (statusFilter !== 'ALL' && st !== statusFilter) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hay = `${u.displayName} ${u.email} ${u.username || ''} ${u.businessName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [registeredUsers, accountApplications, rowOverrides, mode, statusFilter, search]);

  const executeStatusChange = async (
    uid: string,
    status: 'ACTIVE' | 'REJECTED' | 'SUSPENDED' | 'RESTRICTED' | 'CLOSED',
    verifyOnly = false
  ) => {
    if (!firebaseUser) return;
    const targetUser = mergedRows.find((u) => u.uid === uid);
    const userLabel = targetUser?.displayName || targetUser?.email || uid;
    const draftedReason = reasonDrafts[uid]?.trim() || '';

    if (!verifyOnly && status !== 'ACTIVE' && draftedReason.length < 3) {
      setNotice({
        ok: false,
        text: `Provide an audit reason (3+ characters) before setting ${userLabel} to ${status}.`,
      });
      return;
    }

    setBusyUid(uid);
    setNotice(null);
    setConfirmTarget(null);
    try {
      const reason =
        draftedReason ||
        (verifyOnly
          ? 'Identity and email verified in Control Centre.'
          : status === 'ACTIVE'
            ? 'Verified and activated in Control Centre.'
            : `Account set to ${status} by Control Centre.`);
      const result = await adminUpdateUserStatus(
        firebaseUser,
        uid,
        verifyOnly ? '' : status,
        reason,
        verifyOnly ? { action: 'verify', verifyOnly: true } : undefined
      );
      setRowOverrides((prev) => ({
        ...prev,
        [uid]: {
          ...(result.accountStatus ? { accountStatus: result.accountStatus as UserPrivate['accountStatus'] } : {}),
          ...(result.statusReason ? { statusReason: result.statusReason } : {}),
          ...(result.emailVerified !== undefined ? { emailVerified: result.emailVerified } : {}),
          ...(result.identityVerified !== undefined
            ? { identityVerified: result.identityVerified }
            : {}),
        },
      }));
      setNotice({
        ok: true,
        text: verifyOnly
          ? `Verified account for ${userLabel}.`
          : `Updated ${userLabel} to ${result.accountStatus || status}.`,
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to update user status.',
      });
    } finally {
      setBusyUid(null);
    }
  };

  const handleResolveTicket = async (ticketId: string, status: 'in_progress' | 'resolved') => {
    if (!firebaseUser) return;
    try {
      await controlResolveTicket(firebaseUser, ticketId, {
        status,
        resolutionNote: ticketReplies[ticketId] || `Ticket updated to ${status}.`,
      });
      if (status === 'resolved') {
        setTicketReplies((prev) => {
          const copy = { ...prev };
          delete copy[ticketId];
          return copy;
        });
      }
      setNotice({ ok: true, text: `Support ticket updated to ${status}.` });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to update ticket.',
      });
    }
  };

  return (
    <div className="space-y-6">
      {notice && (
        <div
          className={`p-3.5 rounded-lg border text-[13px] ${
            notice.ok
              ? 'bg-emerald-50 border-emerald-200 text-[#15966B]'
              : 'bg-red-50 border-red-200 text-[#D34552]'
          }`}
        >
          {notice.text}
        </div>
      )}

      <ControlCard>
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="typo-card-heading text-[#172B46]">
              {mode === 'clients_only' ? 'Client Accounts Directory' : 'All Marketplace Users'} (
              {mergedRows.length})
            </h3>
            <p className="typo-meta text-[#75869D]">
              Review registration approvals, verify identities, unsuspend, restrict, or deactivate accounts with audit trails.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#75869D] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, email, business..."
                className="pl-8 pr-3 py-1.5 rounded-lg bg-white border border-slate-300 text-[12px] text-[#172B46] focus:border-[#1265C8] focus:outline-none"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-[12px] text-[#172B46] focus:border-[#1265C8] focus:outline-none"
            >
              <option value="ALL">All Statuses</option>
              <option value="PENDING_ADMIN_APPROVAL">Pending Approval</option>
              <option value="EMAIL_VERIFICATION_PENDING">Email Verification Pending</option>
              <option value="ACTIVE">Active</option>
              <option value="RESTRICTED">Restricted</option>
              <option value="SUSPENDED">Suspended</option>
              <option value="REJECTED">Rejected</option>
              <option value="CLOSED">Deactivated (Closed)</option>
            </select>
          </div>
        </div>

        {mergedRows.length === 0 ? (
          <p className="typo-body text-[#75869D]">No matching accounts found.</p>
        ) : (
          <div className="space-y-3">
            {mergedRows.map((u) => {
              const status = u.accountStatus || 'PENDING_ADMIN_APPROVAL';
              const isVerified = Boolean(u.identityVerified || u.emailVerified);
              const tone =
                status === 'ACTIVE'
                  ? 'emerald'
                  : status === 'PENDING_ADMIN_APPROVAL' || status === 'EMAIL_VERIFICATION_PENDING'
                    ? 'amber'
                    : 'rose';
              const isSuspendedOrClosed =
                status === 'SUSPENDED' || status === 'RESTRICTED' || status === 'CLOSED';
              const isConfirming = confirmTarget?.uid === u.uid;

              return (
                <div key={u.uid} className={`p-4 ${SUB_PANEL_CLASS} space-y-2.5`}>
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-[14px] font-bold text-[#172B46]">{u.displayName}</p>
                        <StatusPill label={u.role} tone="blue" />
                        <StatusPill label={status} tone={tone} />
                        {isVerified && <StatusPill label="Verified" tone="emerald" />}
                      </div>
                      <p className="typo-meta text-[#75869D] mt-0.5">
                        {u.email}
                        {u.username ? ` · @${u.username}` : ''}
                        {u.businessName ? ` · Business: ${u.businessName}` : ''}
                        {u.country ? ` · ${u.country}` : ''}
                      </p>
                      {u.statusReason && (
                        <p className="text-[12px] text-[#42556F] mt-1">
                          <strong>Reason:</strong> {u.statusReason}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {(canEdit || canApprove) && !u.identityVerified && (
                        <button
                          type="button"
                          disabled={busyUid === u.uid}
                          onClick={() => void executeStatusChange(u.uid, 'ACTIVE', true)}
                          className="px-3 py-1.5 rounded-lg bg-[#E9F2FF] hover:bg-[#dcebff] text-[#1265C8] text-[12px] font-semibold cursor-pointer disabled:opacity-60"
                        >
                          Verify Account
                        </button>
                      )}
                      {canApprove && status !== 'ACTIVE' && (
                        <button
                          type="button"
                          disabled={busyUid === u.uid}
                          onClick={() => void executeStatusChange(u.uid, 'ACTIVE')}
                          className="px-3 py-1.5 rounded-lg bg-[#15966B] hover:bg-[#117e59] text-white text-[12px] font-semibold cursor-pointer disabled:opacity-60"
                        >
                          {isSuspendedOrClosed ? 'Unsuspend / Reactivate' : 'Approve / Activate'}
                        </button>
                      )}
                      {canApprove &&
                        (status === 'PENDING_ADMIN_APPROVAL' ||
                          status === 'EMAIL_VERIFICATION_PENDING') && (
                          <button
                            type="button"
                            disabled={busyUid === u.uid}
                            onClick={() =>
                              setConfirmTarget({
                                uid: u.uid,
                                label: u.displayName || u.email,
                                nextStatus: 'REJECTED',
                              })
                            }
                            className="px-3 py-1.5 rounded-lg bg-[#D34552] hover:bg-[#b53340] text-white text-[12px] font-semibold cursor-pointer disabled:opacity-60"
                          >
                            Reject
                          </button>
                        )}
                      {canSuspend && status === 'ACTIVE' && (
                        <button
                          type="button"
                          disabled={busyUid === u.uid}
                          onClick={() =>
                            setConfirmTarget({
                              uid: u.uid,
                              label: u.displayName || u.email,
                              nextStatus: 'RESTRICTED',
                            })
                          }
                          className="px-3 py-1.5 rounded-lg bg-[#fff8ec] border border-amber-200 text-amber-800 hover:bg-amber-100 text-[12px] font-semibold cursor-pointer disabled:opacity-60"
                        >
                          Restrict
                        </button>
                      )}
                      {canSuspend && (status === 'ACTIVE' || status === 'RESTRICTED') && (
                        <button
                          type="button"
                          disabled={busyUid === u.uid}
                          onClick={() =>
                            setConfirmTarget({
                              uid: u.uid,
                              label: u.displayName || u.email,
                              nextStatus: 'SUSPENDED',
                            })
                          }
                          className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[12px] font-semibold cursor-pointer disabled:opacity-60"
                        >
                          Suspend
                        </button>
                      )}
                      {canSuspend && status !== 'CLOSED' && (
                        <button
                          type="button"
                          disabled={busyUid === u.uid}
                          onClick={() =>
                            setConfirmTarget({
                              uid: u.uid,
                              label: u.displayName || u.email,
                              nextStatus: 'CLOSED',
                            })
                          }
                          className="px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-800 text-white text-[12px] font-semibold cursor-pointer disabled:opacity-60"
                        >
                          Deactivate
                        </button>
                      )}
                    </div>
                  </div>
                  {(canApprove || canSuspend || canEdit) && (
                    <input
                      type="text"
                      value={reasonDrafts[u.uid] || ''}
                      onChange={(e) =>
                        setReasonDrafts((prev) => ({ ...prev, [u.uid]: e.target.value }))
                      }
                      placeholder="Audit reason (required 3+ chars for Suspend, Restrict, Reject, or Deactivate)..."
                      className={INPUT_CLASS}
                    />
                  )}
                  {isConfirming && confirmTarget && (
                    <div className="p-3 rounded-lg bg-red-50 border border-red-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-[12px] text-[#7a1d26]">
                      <span>
                        Confirm setting <strong>{confirmTarget.label}</strong> to{' '}
                        <strong>{confirmTarget.nextStatus}</strong>? Active sessions will be blocked immediately.
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busyUid === u.uid}
                          onClick={() =>
                            void executeStatusChange(u.uid, confirmTarget.nextStatus)
                          }
                          className="px-3 py-1.5 rounded-lg bg-[#D34552] hover:bg-[#b53340] text-white font-semibold cursor-pointer"
                        >
                          Confirm {confirmTarget.nextStatus}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmTarget(null)}
                          className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-[#42556F] font-semibold cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </ControlCard>

      {mode === 'clients_only' && (
        <ControlCard>
          <h3 className="typo-card-heading text-[#172B46] mb-3">
            Client &amp; Member Support Tickets ({supportTickets.length})
          </h3>
          {supportTickets.length === 0 ? (
            <p className="typo-body text-[#75869D]">No support tickets queued.</p>
          ) : (
            <div className="space-y-3">
              {supportTickets.map((t) => (
                <div key={t.id} className={`p-4 ${SUB_PANEL_CLASS} space-y-2`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-bold text-[#172B46]">
                      {t.subject}{' '}
                      <span className="text-[#75869D] font-normal">({t.senderName})</span>
                    </span>
                    <StatusPill
                      label={t.status}
                      tone={t.status === 'resolved' ? 'emerald' : 'amber'}
                    />
                  </div>
                  <p className="typo-body text-[#42556F]">{t.message}</p>
                  {canEdit && t.status !== 'resolved' && (
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <input
                        type="text"
                        value={ticketReplies[t.id] || ''}
                        onChange={(e) =>
                          setTicketReplies((prev) => ({ ...prev, [t.id]: e.target.value }))
                        }
                        placeholder="Resolution response..."
                        className={INPUT_CLASS}
                      />
                      <button
                        type="button"
                        onClick={() => void handleResolveTicket(t.id, 'resolved')}
                        className="px-3.5 py-1.5 rounded-lg bg-[#1265C8] hover:bg-[#102B50] text-white text-[12px] font-semibold shrink-0 cursor-pointer"
                      >
                        Mark Resolved
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </ControlCard>
      )}
    </div>
  );
}

// =========================================================================
// 4. BIDS, ASSIGNMENTS & DISPUTES RESOLUTION MODULE
// =========================================================================

export function BidsAssignmentsDisputesModule({
  bids: initialBids = [],
  assignments: initialAssignments = [],
  disputes: initialDisputes = [],
  supportTickets: initialTickets = [],
  canEdit = true,
}: {
  bids: Bid[];
  assignments: Assignment[];
  disputes: DisputeRecord[];
  supportTickets: SupportTicket[];
  canEdit?: boolean;
}) {
  const { firebaseUser } = useAuth();
  const [bids, setBids] = useState<Bid[]>(() => toArray(initialBids));
  const [assignments, setAssignments] = useState<Assignment[]>(() => toArray(initialAssignments));
  const [disputes, setDisputes] = useState<DisputeRecord[]>(() => toArray(initialDisputes));
  const [tickets, setTickets] = useState<SupportTicket[]>(() => toArray(initialTickets));
  const [subTab, setSubTab] = useState<'disputes' | 'bids' | 'assignments' | 'tickets'>('disputes');
  const [resolutionDrafts, setResolutionDrafts] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => setBids(toArray(initialBids)), [initialBids]);
  useEffect(() => setAssignments(toArray(initialAssignments)), [initialAssignments]);
  useEffect(() => setDisputes(toArray(initialDisputes)), [initialDisputes]);
  useEffect(() => setTickets(toArray(initialTickets)), [initialTickets]);

  const refreshData = async () => {
    if (!firebaseUser) return;
    try {
      const [ba, dp] = await Promise.all([
        fetchControlBidsAssignments(firebaseUser),
        fetchDisputes(firebaseUser),
      ]);
      setBids(toArray(ba?.bids));
      setAssignments(toArray(ba?.assignments));
      setTickets(toArray(ba?.supportTickets));
      setDisputes(toArray(dp?.disputes));
    } catch {
      // Fallback Firestore subscriptions remain live
    }
  };

  useEffect(() => {
    void refreshData();
  }, [firebaseUser?.uid]);

  const handleResolveDispute = async (
    disputeId: string,
    status: 'under_review' | 'resolved' | 'escalated' | 'closed'
  ) => {
    if (!firebaseUser) return;
    setNotice(null);
    try {
      const note = resolutionDrafts[disputeId] || `Case moved to ${status}.`;
      await controlResolveDispute(firebaseUser, disputeId, {
        status,
        resolutionNote: note,
      });
      setNotice({ ok: true, text: `Dispute updated to ${status}.` });
      await refreshData();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to update dispute.',
      });
    }
  };

  const handleResolveTicket = async (ticketId: string, status: 'in_progress' | 'resolved') => {
    if (!firebaseUser) return;
    try {
      await controlResolveTicket(firebaseUser, ticketId, {
        status,
        resolutionNote: resolutionDrafts[ticketId] || `Support ticket marked ${status}.`,
      });
      setNotice({ ok: true, text: `Support ticket updated to ${status}.` });
      await refreshData();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to update ticket.',
      });
    }
  };

  return (
    <div className="space-y-5">
      {notice && (
        <div
          className={`p-3 rounded-lg border text-[13px] ${
            notice.ok
              ? 'bg-emerald-50 border-emerald-200 text-[#15966B]'
              : 'bg-red-50 border-red-200 text-[#D34552]'
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'disputes', label: `Disputes (${disputes.length})` },
            { id: 'bids', label: `Bids (${bids.length})` },
            { id: 'assignments', label: `Assignments (${assignments.length})` },
            { id: 'tickets', label: `Support Tickets (${tickets.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id)}
            className={`px-3.5 py-2 rounded-lg text-[12px] font-semibold cursor-pointer ${
              subTab === tab.id
                ? 'bg-[#1265C8] text-white'
                : 'bg-white border border-slate-200 text-[#42556F] hover:text-[#172B46]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {subTab === 'disputes' && (
        <ControlCard>
          <h3 className="typo-card-heading text-[#172B46] mb-3">Dispute &amp; Escalation Cases</h3>
          {disputes.length === 0 ? (
            <p className="typo-body text-[#75869D]">No disputes filed yet.</p>
          ) : (
            <div className="space-y-3">
              {disputes.map((d) => (
                <div key={d.id} className={`p-4 ${SUB_PANEL_CLASS} space-y-2.5`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-[14px] font-bold text-[#172B46]">{d.subject}</p>
                      <p className="typo-meta text-[#75869D]">
                        {d.raisedByName} ({d.raisedByRole}) · {(d.category || 'general').replace(/_/g, ' ')}
                        {d.amountKes ? ` · ${formatKes(d.amountKes)}` : ''}
                      </p>
                    </div>
                    <StatusPill
                      label={d.status}
                      tone={
                        d.status === 'resolved'
                          ? 'emerald'
                          : d.status === 'escalated'
                            ? 'rose'
                            : 'amber'
                      }
                    />
                  </div>
                  <p className="typo-body text-[#42556F]">{d.description}</p>
                  {canEdit && (
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <input
                        type="text"
                        value={resolutionDrafts[d.id] || d.resolutionNote || ''}
                        onChange={(e) =>
                          setResolutionDrafts((prev) => ({ ...prev, [d.id]: e.target.value }))
                        }
                        placeholder="Enter resolution summary / ruling..."
                        className={INPUT_CLASS}
                      />
                      <button
                        type="button"
                        onClick={() => void handleResolveDispute(d.id, 'under_review')}
                        className="px-3 py-1.5 rounded-lg bg-[#E9F2FF] text-[#1265C8] text-[12px] font-semibold cursor-pointer"
                      >
                        Review
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleResolveDispute(d.id, 'resolved')}
                        className="px-3 py-1.5 rounded-lg bg-[#15966B] text-white text-[12px] font-semibold cursor-pointer"
                      >
                        Resolve
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleResolveDispute(d.id, 'escalated')}
                        className="px-3 py-1.5 rounded-lg bg-[#D34552] text-white text-[12px] font-semibold cursor-pointer"
                      >
                        Escalate
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </ControlCard>
      )}

      {subTab === 'bids' && (
        <ControlCard>
          <h3 className="typo-card-heading text-[#172B46] mb-3">Marketplace Bids</h3>
          {bids.length === 0 ? (
            <p className="typo-body text-[#75869D]">No bids recorded.</p>
          ) : (
            <div className="space-y-2.5">
              {bids.map((b) => (
                <div
                  key={b.id}
                  className={`p-3.5 ${SUB_PANEL_CLASS} flex flex-col sm:flex-row sm:items-center justify-between gap-2`}
                >
                  <div>
                    <p className="text-[13px] font-bold text-[#172B46]">{b.taskTitle}</p>
                    <p className="typo-meta text-[#75869D]">
                      Worker: {b.workerName} · Client: {b.clientName} · {b.deliveryDays} days
                    </p>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span className="typo-tech font-bold text-[#15966B]">
                      {formatKes(b.amountKes)}
                    </span>
                    <StatusPill
                      label={b.status}
                      tone={
                        b.status === 'accepted'
                          ? 'emerald'
                          : b.status === 'pending'
                            ? 'amber'
                            : 'neutral'
                      }
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </ControlCard>
      )}

      {subTab === 'assignments' && (
        <ControlCard>
          <h3 className="typo-card-heading text-[#172B46] mb-3">
            Active &amp; Completed Assignments
          </h3>
          {assignments.length === 0 ? (
            <p className="typo-body text-[#75869D]">No assignments created yet.</p>
          ) : (
            <div className="space-y-2.5">
              {assignments.map((a) => (
                <div
                  key={a.id}
                  className={`p-3.5 ${SUB_PANEL_CLASS} flex flex-col sm:flex-row sm:items-center justify-between gap-2`}
                >
                  <div>
                    <p className="text-[13px] font-bold text-[#172B46]">{a.taskTitle}</p>
                    <p className="typo-meta text-[#75869D]">
                      Worker: {a.workerName} · Client: {a.clientName} · Due {a.deadline}
                    </p>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span className="typo-tech font-bold text-[#15966B]">
                      {formatKes(a.agreedKes)}
                    </span>
                    <StatusPill
                      label={a.status}
                      tone={
                        a.status === 'completed'
                          ? 'emerald'
                          : a.status === 'submitted'
                            ? 'blue'
                            : 'amber'
                      }
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </ControlCard>
      )}

      {subTab === 'tickets' && (
        <ControlCard>
          <h3 className="typo-card-heading text-[#172B46] mb-3">Support Tickets Queue</h3>
          {tickets.length === 0 ? (
            <p className="typo-body text-[#75869D]">No support tickets logged.</p>
          ) : (
            <div className="space-y-3">
              {tickets.map((t) => (
                <div key={t.id} className={`p-4 ${SUB_PANEL_CLASS} space-y-2`}>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[13px] font-bold text-[#172B46]">
                      {t.subject} ({t.senderName})
                    </p>
                    <StatusPill
                      label={t.status}
                      tone={t.status === 'resolved' ? 'emerald' : 'amber'}
                    />
                  </div>
                  <p className="typo-body text-[#42556F]">{t.message}</p>
                  {canEdit && t.status !== 'resolved' && (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={resolutionDrafts[t.id] || ''}
                        onChange={(e) =>
                          setResolutionDrafts((prev) => ({ ...prev, [t.id]: e.target.value }))
                        }
                        placeholder="Resolution message..."
                        className={INPUT_CLASS}
                      />
                      <button
                        type="button"
                        onClick={() => void handleResolveTicket(t.id, 'resolved')}
                        className="px-3.5 py-1.5 rounded-lg bg-[#1265C8] hover:bg-[#102B50] text-white text-[12px] font-semibold shrink-0 cursor-pointer"
                      >
                        Resolve Ticket
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </ControlCard>
      )}
    </div>
  );
}

// =========================================================================
// 5. API MANAGEMENT, CONNECTED APPS & WEBHOOKS
// =========================================================================

export function ApiAndAppsManagementModule({
  connectedApps: initialApps = [],
  apiKeys: initialKeys = [],
  webhookEndpoints: initialHooks = [],
  apiRequestLogs: initialReqLogs = [],
  webhookLogs: initialHookLogs = [],
  canCreate = true,
  canRevoke = true,
}: {
  connectedApps: ConnectedAppRecord[];
  apiKeys: ApiKeyRecord[];
  webhookEndpoints: WebhookEndpointRecord[];
  apiRequestLogs: ApiRequestLogRecord[];
  webhookLogs: WebhookLogRecord[];
  canCreate?: boolean;
  canRevoke?: boolean;
}) {
  const { firebaseUser } = useAuth();
  const [apps, setApps] = useState<ConnectedAppRecord[]>(() => toArray(initialApps));
  const [keys, setKeys] = useState<ApiKeyRecord[]>(() => toArray(initialKeys));
  const [hooks, setHooks] = useState<WebhookEndpointRecord[]>(() => toArray(initialHooks));
  const [reqLogs, setReqLogs] = useState<ApiRequestLogRecord[]>(() => toArray(initialReqLogs));
  const [hookLogs, setHookLogs] = useState<WebhookLogRecord[]>(() => toArray(initialHookLogs));
  const [oneTimeSecret, setOneTimeSecret] = useState<{ label: string; value: string } | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const [keyName, setKeyName] = useState('');
  const [keyRateLimit, setKeyRateLimit] = useState(120);
  const [keyScopes, setKeyScopes] = useState<string[]>([
    'public:config:read',
    'tasks:read',
    'payouts:read',
  ]);

  const [appName, setAppName] = useState('');
  const [appUrl, setAppUrl] = useState('');
  const [appEnv, setAppEnv] = useState<'production' | 'staging' | 'partner'>('production');
  const [appDesc, setAppDesc] = useState('');

  const [hookName, setHookName] = useState('');
  const [hookUrl, setHookUrl] = useState('');

  useEffect(() => setApps(toArray(initialApps)), [initialApps]);
  useEffect(() => setKeys(toArray(initialKeys)), [initialKeys]);
  useEffect(() => setHooks(toArray(initialHooks)), [initialHooks]);
  useEffect(() => setReqLogs(toArray(initialReqLogs)), [initialReqLogs]);
  useEffect(() => setHookLogs(toArray(initialHookLogs)), [initialHookLogs]);

  const reload = async () => {
    if (!firebaseUser) return;
    try {
      const res = await fetchApiManagementData(firebaseUser);
      setApps(toArray(res?.connectedApps));
      setKeys(toArray(res?.apiKeys));
      setHooks(toArray(res?.webhookEndpoints));
      setReqLogs(toArray(res?.apiRequestLogs));
      setHookLogs(toArray(res?.webhookLogs));
    } catch {
      // keep live subscription snapshot
    }
  };

  useEffect(() => {
    void reload();
  }, [firebaseUser?.uid]);

  const handleIssueKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setNotice(null);
    try {
      const res = await createControlApiKey(firebaseUser, {
        name: keyName,
        scopes: keyScopes,
        rateLimitPerMinute: keyRateLimit,
      });
      setOneTimeSecret({ label: `API Key "${keyName}" (Shown Once)`, value: res.plaintextKey });
      setKeyName('');
      await reload();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to issue API key.',
      });
    }
  };

  const handleKeyAction = async (id: string, action: 'revoke' | 'rotate') => {
    if (!firebaseUser) return;
    try {
      const res = await actionControlApiKey(firebaseUser, id, action);
      if (res.plaintextKey) {
        setOneTimeSecret({ label: 'Rotated API Key (Shown Once)', value: res.plaintextKey });
      }
      setNotice({ ok: true, text: `API key ${action}d.` });
      await reload();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to update API key.',
      });
    }
  };

  const handleRegisterApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    try {
      await createControlConnectedApp(firebaseUser, {
        name: appName,
        appUrl,
        environment: appEnv,
        scopes: ['public:config:read'],
        description: appDesc,
      });
      setAppName('');
      setAppUrl('');
      setAppDesc('');
      setNotice({ ok: true, text: 'Connected application registered.' });
      await reload();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to register application.',
      });
    }
  };

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    try {
      const res = await createControlWebhook(firebaseUser, {
        name: hookName,
        targetUrl: hookUrl,
        events: ['withdrawal.updated', 'payout.requested', 'submission.reviewed', 'task.published'],
      });
      setOneTimeSecret({
        label: `Webhook Signing Secret "${hookName}" (Shown Once)`,
        value: res.signingSecret,
      });
      setHookName('');
      setHookUrl('');
      await reload();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to create webhook.',
      });
    }
  };

  return (
    <div className="space-y-6">
      {notice && (
        <div
          className={`p-3 rounded-lg border text-[13px] ${
            notice.ok
              ? 'bg-emerald-50 border-emerald-200 text-[#15966B]'
              : 'bg-red-50 border-red-200 text-[#D34552]'
          }`}
        >
          {notice.text}
        </div>
      )}

      {oneTimeSecret && (
        <ControlCard className="border-emerald-200 bg-emerald-50/70">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <p className="text-[12px] font-bold uppercase tracking-wider text-[#15966B]">
                {oneTimeSecret.label}
              </p>
              <p className="typo-tech text-[#172B46] break-all">{oneTimeSecret.value}</p>
              <p className="typo-meta text-[#42556F]">
                Only the SHA-256 hash is stored in Firestore. Copy this secret now — it will never be displayed again.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void navigator.clipboard.writeText(oneTimeSecret.value)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1265C8] hover:bg-[#102B50] text-white text-[12px] font-semibold shrink-0 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" /> Copy Secret
            </button>
          </div>
        </ControlCard>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <ControlCard className="space-y-4">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#1265C8]" />
            <h3 className="typo-card-heading text-[#172B46]">Scoped API Keys ({keys.length})</h3>
          </div>
          {canCreate && (
            <form onSubmit={handleIssueKey} className={`space-y-3 p-4 ${SUB_PANEL_CLASS}`}>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  minLength={2}
                  value={keyName}
                  onChange={(e) => setKeyName(e.target.value)}
                  placeholder="Key label (e.g., Partner Payout App)"
                  className={INPUT_CLASS}
                />
                <input
                  type="number"
                  min={10}
                  max={10000}
                  value={keyRateLimit}
                  onChange={(e) => setKeyRateLimit(Number(e.target.value) || 120)}
                  placeholder="Rate limit / min"
                  className={`${INPUT_CLASS} tabular-nums`}
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {API_SCOPES_CATALOG.map((scope) => {
                  const on = keyScopes.includes(scope);
                  return (
                    <button
                      key={scope}
                      type="button"
                      onClick={() =>
                        setKeyScopes((prev) =>
                          prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
                        )
                      }
                      className={`px-2 py-0.5 rounded-md border typo-tech cursor-pointer ${
                        on
                          ? 'bg-[#E9F2FF] border-[#1265C8] text-[#1265C8]'
                          : 'bg-white border-slate-200 text-[#75869D]'
                      }`}
                    >
                      {scope}
                    </button>
                  );
                })}
              </div>
              <button
                type="submit"
                className="px-3.5 py-2 rounded-lg bg-[#1265C8] hover:bg-[#102B50] text-white text-[12px] font-semibold cursor-pointer"
              >
                Issue Hashed API Key
              </button>
            </form>
          )}

          <div className="space-y-2.5">
            {keys.length === 0 ? (
              <p className="typo-meta text-[#75869D]">No API keys issued.</p>
            ) : (
              keys.map((k) => (
                <div
                  key={k.id}
                  className={`p-3 ${SUB_PANEL_CLASS} flex flex-col sm:flex-row sm:items-center justify-between gap-2`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold text-[#172B46]">{k.name}</span>
                      <StatusPill
                        label={k.status}
                        tone={k.status === 'active' ? 'emerald' : 'rose'}
                      />
                    </div>
                    <p className="typo-tech text-[#75869D] mt-0.5">
                      {k.keyPrefix} · {k.rateLimitPerMinute}/min · {toArray(k.scopes).join(', ')}
                    </p>
                  </div>
                  {canRevoke && k.status === 'active' && (
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleKeyAction(k.id, 'rotate')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#E9F2FF] text-[#1265C8] text-[11px] font-semibold cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" /> Rotate
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleKeyAction(k.id, 'revoke')}
                        className="px-2.5 py-1 rounded-md bg-red-50 border border-red-200 text-[#D34552] text-[11px] font-semibold cursor-pointer"
                      >
                        Revoke
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </ControlCard>

        <ControlCard className="space-y-4">
          <div className="flex items-center gap-2">
            <Link2 className="w-4 h-4 text-[#1265C8]" />
            <h3 className="typo-card-heading text-[#172B46]">
              Connected Applications ({apps.length})
            </h3>
          </div>
          {canCreate && (
            <form onSubmit={handleRegisterApp} className={`space-y-2.5 p-4 ${SUB_PANEL_CLASS}`}>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  value={appName}
                  onChange={(e) => setAppName(e.target.value)}
                  placeholder="App name (e.g., SWAS TASKS Public Site)"
                  className={INPUT_CLASS}
                />
                <select
                  value={appEnv}
                  onChange={(e) => setAppEnv(e.target.value as 'production' | 'staging' | 'partner')}
                  className={INPUT_CLASS}
                >
                  <option value="production">Production</option>
                  <option value="staging">Staging</option>
                  <option value="partner">Partner</option>
                </select>
              </div>
              <input
                type="url"
                required
                value={appUrl}
                onChange={(e) => setAppUrl(e.target.value)}
                placeholder="https://swas-tasks-org.vercel.app"
                className={INPUT_CLASS}
              />
              <button
                type="submit"
                className="px-3.5 py-2 rounded-lg bg-[#1265C8] hover:bg-[#102B50] text-white text-[12px] font-semibold cursor-pointer"
              >
                Register Connected App
              </button>
            </form>
          )}

          <div className="space-y-2.5">
            {apps.length === 0 ? (
              <p className="typo-meta text-[#75869D]">No connected applications registered yet.</p>
            ) : (
              apps.map((app) => (
                <div
                  key={app.id}
                  className={`p-3 ${SUB_PANEL_CLASS} flex items-center justify-between gap-2`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold text-[#172B46]">{app.name}</span>
                      <StatusPill label={app.environment} tone="blue" />
                      <StatusPill
                        label={app.status}
                        tone={app.status === 'active' ? 'emerald' : 'rose'}
                      />
                    </div>
                    <p className="typo-tech text-[#75869D] truncate">{app.appUrl}</p>
                  </div>
                  {canRevoke && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (!firebaseUser) return;
                        try {
                          const nextStatus = app.status === 'active' ? 'paused' : 'active';
                          await updateControlConnectedApp(firebaseUser, app.id, nextStatus);
                          await reload();
                          setNotice({
                            ok: true,
                            text: `Connected app "${app.name}" set to ${nextStatus}.`,
                          });
                        } catch (err) {
                          setNotice({
                            ok: false,
                            text:
                              err instanceof Error
                                ? err.message
                                : 'Unable to update connected app status.',
                          });
                        }
                      }}
                      className="px-2.5 py-1 rounded-md bg-white border border-slate-300 text-[#42556F] text-[11px] font-semibold cursor-pointer"
                    >
                      {app.status === 'active' ? 'Pause' : 'Activate'}
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </ControlCard>
      </div>

      {/* External Connected Apps Payout API Documentation */}
      <ControlCard className="space-y-3">
        <div className="flex items-center gap-2">
          <Wallet className="w-4 h-4 text-[#1265C8]" />
          <h3 className="typo-card-heading text-[#172B46]">
            External Connected Apps Payout API Reference
          </h3>
        </div>
        <p className="typo-body text-[#42556F]">
          Authorized connected applications with <span className="typo-tech text-[#1265C8]">payouts:create</span> and{' '}
          <span className="typo-tech text-[#1265C8]">payouts:read</span> scopes can submit idempotent payout requests and inspect payout status using{' '}
          <span className="typo-tech text-[#172B46]">X-API-Key</span> and{' '}
          <span className="typo-tech text-[#172B46]">Idempotency-Key</span> headers. Webhook payloads are signed via{' '}
          <span className="typo-tech text-[#172B46]">X-SWAS-Signature: sha256=...</span> (HMAC-SHA256 keyed by the endpoint&apos;s stored signing hash).
        </p>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className={`p-3.5 ${SUB_PANEL_CLASS} space-y-1.5`}>
            <p className="typo-tech font-semibold text-[#1265C8]">POST /api/v1/payouts</p>
            <pre className="typo-tech text-[#172B46] whitespace-pre-wrap leading-relaxed">
{`Headers:
  X-API-Key: swas_live_...
  Idempotency-Key: unique-partner-request-id
Body (JSON):
  { "amountKes": 1500, "institutionId": "mpesa", "accountNumber": "254712345678", "accountName": "Recipient Name", "externalReference": "ORD-902" }`}
            </pre>
          </div>
          <div className={`p-3.5 ${SUB_PANEL_CLASS} space-y-1.5`}>
            <p className="typo-tech font-semibold text-[#1265C8]">GET /api/v1/payouts/:id</p>
            <pre className="typo-tech text-[#172B46] whitespace-pre-wrap leading-relaxed">
{`Headers:
  X-API-Key: swas_live_...
Returns:
  { "ok": true, "payout": { "id": "...", "status": "PENDING_ADMIN_APPROVAL", "amountKes": 1500, "institutionId": "mpesa", ... } }`}
            </pre>
          </div>
        </div>
      </ControlCard>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <ControlCard className="space-y-4">
          <div className="flex items-center gap-2">
            <Webhook className="w-4 h-4 text-[#B7791F]" />
            <h3 className="typo-card-heading text-[#172B46]">
              Webhook Endpoints ({hooks.length})
            </h3>
          </div>
          {canCreate && (
            <form onSubmit={handleCreateWebhook} className={`space-y-2.5 p-4 ${SUB_PANEL_CLASS}`}>
              <input
                type="text"
                required
                value={hookName}
                onChange={(e) => setHookName(e.target.value)}
                placeholder="Webhook endpoint label"
                className={INPUT_CLASS}
              />
              <input
                type="url"
                required
                value={hookUrl}
                onChange={(e) => setHookUrl(e.target.value)}
                placeholder="https://hooks.partner.example/swas"
                className={INPUT_CLASS}
              />
              <button
                type="submit"
                className="px-3.5 py-2 rounded-lg bg-[#1265C8] hover:bg-[#102B50] text-white text-[12px] font-semibold cursor-pointer"
              >
                Create Webhook Endpoint
              </button>
            </form>
          )}
          <div className="space-y-2">
            {hooks.map((h) => (
              <div
                key={h.id}
                className={`p-3 ${SUB_PANEL_CLASS} flex items-center justify-between gap-2`}
              >
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-[#172B46]">{h.name}</p>
                  <p className="typo-tech text-[#75869D] truncate">{h.targetUrl}</p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    if (!firebaseUser) return;
                    try {
                      await updateControlWebhook(firebaseUser, h.id, !h.enabled);
                      await reload();
                      setNotice({
                        ok: true,
                        text: `Webhook "${h.name}" ${!h.enabled ? 'enabled' : 'disabled'}.`,
                      });
                    } catch (err) {
                      setNotice({
                        ok: false,
                        text: err instanceof Error ? err.message : 'Unable to update webhook status.',
                      });
                    }
                  }}
                  className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold cursor-pointer ${
                    h.enabled
                      ? 'bg-emerald-50 border-emerald-200 text-[#15966B]'
                      : 'bg-red-50 border-red-200 text-[#D34552]'
                  }`}
                >
                  {h.enabled ? 'Enabled' : 'Disabled'}
                </button>
              </div>
            ))}
          </div>
        </ControlCard>

        <ControlCard className="space-y-3">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-[#15966B]" />
            <h3 className="typo-card-heading text-[#172B46]">
              API &amp; Webhook Telemetry ({reqLogs.length + hookLogs.length})
            </h3>
          </div>
          {reqLogs.length === 0 && hookLogs.length === 0 ? (
            <p className="typo-body text-[#75869D]">
              No external API or webhook delivery events recorded yet.
            </p>
          ) : (
            <div className="space-y-2 max-h-[320px] overflow-y-auto">
              {reqLogs.map((l) => (
                <div
                  key={l.id}
                  className={`p-2.5 ${SUB_PANEL_CLASS} typo-tech flex justify-between`}
                >
                  <span className="text-[#172B46]">
                    {l.method} {l.path}
                  </span>
                  <span className="text-[#15966B] font-semibold">{l.statusCode}</span>
                </div>
              ))}
              {hookLogs.map((l) => (
                <div
                  key={l.id}
                  className={`p-2.5 ${SUB_PANEL_CLASS} text-[12px] flex justify-between items-center`}
                >
                  <span className="text-[#172B46]">
                    {l.webhookName} · {l.eventType}
                  </span>
                  <StatusPill
                    label={l.status}
                    tone={l.status === 'delivered' ? 'emerald' : 'rose'}
                  />
                </div>
              ))}
            </div>
          )}
        </ControlCard>
      </div>
    </div>
  );
}

// =========================================================================
// 6. FILE & DOCUMENT REGISTRY MODULE
// =========================================================================

export function FileDocumentRegistryModule({
  submissions: rawSubmissions = [],
  tasks: rawTasks = [],
}: {
  submissions: TaskSubmission[];
  tasks: MarketplaceTask[];
}) {
  const { firebaseUser } = useAuth();
  const submissions = toArray(rawSubmissions);
  const tasks = toArray(rawTasks);
  const [registeredAssets, setRegisteredAssets] = useState<FileAssetRecord[]>([]);
  const [loadingAssets, setLoadingAssets] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const loadAssets = async () => {
    if (!firebaseUser) return;
    setLoadingAssets(true);
    try {
      const items = await fetchRegisteredFileAssets(firebaseUser);
      setRegisteredAssets(items);
    } catch {
      // ignore fallback silently
    } finally {
      setLoadingAssets(false);
    }
  };

  useEffect(() => {
    void loadAssets();
  }, [firebaseUser?.uid]);

  const handleDeleteAsset = async (assetId: string) => {
    if (!firebaseUser) return;
    setDeletingId(assetId);
    setNotice(null);
    try {
      await deleteRegisteredFileAsset(firebaseUser, assetId);
      setRegisteredAssets((prev) => prev.filter((item) => item.id !== assetId));
      setNotice({ ok: true, text: 'Removed file asset record and cleaned up Storage object.' });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to delete file asset.',
      });
    } finally {
      setDeletingId(null);
    }
  };

  const deliverableDocs = useMemo(() => {
    const list: Array<{
      id: string;
      assetId?: string;
      source: string;
      title: string;
      owner: string;
      storagePath?: string;
      url: string;
      status: string;
    }> = [];
    const seenUrls = new Set<string>();

    registeredAssets.forEach((asset) => {
      if (!asset.downloadUrl) return;
      seenUrls.add(asset.downloadUrl);
      list.push({
        id: `asset_${asset.id}`,
        assetId: asset.id,
        source: asset.category.replace(/_/g, ' '),
        title: `${asset.fileName} (${Math.max(1, Math.round(asset.sizeBytes / 1024))} KB)`,
        owner: asset.uploadedByEmail || asset.uploadedBy,
        storagePath: asset.storagePath,
        url: asset.downloadUrl,
        status: asset.visibility || 'workspace',
      });
    });

    submissions.forEach((s) => {
      if (s.deliverableUrl && !seenUrls.has(s.deliverableUrl)) {
        list.push({
          id: `sub_${s.id}`,
          source: 'Submission',
          title: `${s.taskTitle} (v${s.version})`,
          owner: s.userEmail || s.userName,
          url: s.deliverableUrl,
          status: s.status,
        });
      }
      toArray(s.attachments).forEach((att, idx) => {
        if (att.downloadUrl && !seenUrls.has(att.downloadUrl)) {
          list.push({
            id: `att_${s.id}_${idx}`,
            source: 'Submission Attachment',
            title: `${att.fileName} — ${s.taskTitle}`,
            owner: s.userEmail || s.userName,
            storagePath: att.storagePath,
            url: att.downloadUrl,
            status: s.status,
          });
        }
      });
    });

    tasks.forEach((t) => {
      if (t.attachmentUrl && !seenUrls.has(t.attachmentUrl)) {
        list.push({
          id: `tsk_${t.id}`,
          source: 'Task Brief',
          title: t.title,
          owner: t.clientName,
          url: t.attachmentUrl,
          status: t.status,
        });
      }
    });

    return list;
  }, [registeredAssets, submissions, tasks]);

  return (
    <ControlCard>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h3 className="typo-card-heading text-[#172B46]">
            File &amp; Deliverable Registry ({deliverableDocs.length})
          </h3>
          <p className="typo-meta text-[#75869D]">
            Firebase Storage files &amp; Firestore asset metadata across branding, avatars, task briefs, and deliverables.
          </p>
        </div>
        <button
          type="button"
          disabled={loadingAssets}
          onClick={() => void loadAssets()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-[12px] font-semibold text-[#42556F] hover:text-[#172B46] cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingAssets ? 'animate-spin' : ''}`} />
          Refresh Registry
        </button>
      </div>

      {notice && (
        <div
          className={`mb-4 p-3 rounded-lg border text-[12px] ${
            notice.ok
              ? 'bg-emerald-50 border-emerald-200 text-[#15966B]'
              : 'bg-red-50 border-red-200 text-[#D34552]'
          }`}
        >
          {notice.text}
        </div>
      )}

      {deliverableDocs.length === 0 ? (
        <p className="typo-body text-[#75869D]">No files or deliverable links uploaded yet.</p>
      ) : (
        <div className="space-y-2.5">
          {deliverableDocs.map((docItem) => (
            <div
              key={docItem.id}
              className={`p-3.5 ${SUB_PANEL_CLASS} flex flex-col sm:flex-row sm:items-center justify-between gap-2`}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusPill label={docItem.source} tone="blue" />
                  <p className="text-[13px] font-semibold text-[#172B46] truncate">
                    {docItem.title}
                  </p>
                </div>
                <p className="typo-meta text-[#75869D] truncate mt-0.5">
                  Owner: {docItem.owner} · Status: {docItem.status}
                  {docItem.storagePath ? ` · ${docItem.storagePath}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={docItem.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E9F2FF] hover:bg-[#dcebff] text-[#1265C8] text-[12px] font-semibold"
                >
                  Inspect <ExternalLink className="w-3.5 h-3.5" />
                </a>
                {docItem.assetId && (
                  <button
                    type="button"
                    disabled={deletingId === docItem.assetId}
                    onClick={() => void handleDeleteAsset(docItem.assetId!)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-50 border border-red-200 text-[#D34552] hover:bg-red-100 text-[12px] font-semibold disabled:opacity-60 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </ControlCard>
  );
}

// =========================================================================
// 7. INSTITUTION MONITORING MODULE (16 OFFICIAL LOGOS)
// =========================================================================

export function InstitutionMonitoringModule({
  financialConfig,
  allWithdrawals: rawWithdrawals = [],
}: {
  financialConfig: FinancialPlatformConfig;
  allWithdrawals: WithdrawalRequest[];
}) {
  const allWithdrawals = toArray(rawWithdrawals);
  const institutions = toArray(financialConfig?.institutions);
  const countries = toArray(financialConfig?.countries);
  const [countryFilter, setCountryFilter] = useState<string>('ALL');
  const filteredInstitutions = useMemo(() => {
    return institutions.filter((inst) =>
      countryFilter === 'ALL' ? true : toArray(inst.countries).includes(countryFilter)
    );
  }, [institutions, countryFilter]);

  return (
    <ControlCard>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
        <div>
          <h3 className="typo-card-heading text-[#172B46]">
            Financial Institutions &amp; Payout Rails ({filteredInstitutions.length})
          </h3>
          <p className="typo-meta text-[#75869D]">
            Live regional payout rails with official institution branding and real withdrawal volume tracking.
          </p>
        </div>
        <select
          value={countryFilter}
          onChange={(e) => setCountryFilter(e.target.value)}
          className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-[12px] text-[#172B46] focus:border-[#1265C8] focus:outline-none"
        >
          <option value="ALL">All Supported Countries</option>
          {countries.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name} ({c.code})
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
        {filteredInstitutions.map((inst) => {
          const count = allWithdrawals.filter((w) => w.institutionId === inst.id).length;
          return (
            <div key={inst.id} className={`p-4 ${SUB_PANEL_CLASS} flex items-center gap-3.5`}>
              <InstitutionLogo
                institutionId={inst.id}
                institutionName={inst.name}
                category={inst.category}
                size="md"
              />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-bold text-[#172B46] truncate">{inst.name}</p>
                <p className="typo-meta text-[#75869D] truncate">
                  {FINANCIAL_CATEGORY_LABELS[inst.category]} · {toArray(inst.currencies).join(', ')}
                </p>
                <div className="flex items-center gap-2 mt-1.5">
                  <StatusPill
                    label={inst.availabilityStatus}
                    tone={
                      inst.availabilityStatus === 'connected' ||
                      inst.availabilityStatus === 'automated' ||
                      inst.availabilityStatus === 'manual_payout'
                        ? 'emerald'
                        : inst.availabilityStatus === 'listed'
                          ? 'amber'
                          : 'rose'
                    }
                  />
                  <span className="typo-tech text-[#75869D]">{count} payouts</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </ControlCard>
  );
}

// =========================================================================
// 8. ACTIVITY & SECURITY LOGS MODULE
// =========================================================================

export function ActivityLogsModule({
  operationalAuditLogs: rawOps = [],
  financialAuditLogs: rawFinance = [],
  securityEvents: rawSecurity = [],
  emailLogs: rawEmail = [],
  staffLoginHistory: rawLogins = [],
}: {
  operationalAuditLogs: OperationalAuditLog[];
  financialAuditLogs: FinancialAuditLog[];
  securityEvents: SecurityEvent[];
  emailLogs: EmailDeliveryLog[];
  staffLoginHistory: StaffLoginHistoryEntry[];
}) {
  const operationalAuditLogs = toArray(rawOps);
  const financialAuditLogs = toArray(rawFinance);
  const securityEvents = toArray(rawSecurity);
  const emailLogs = toArray(rawEmail);
  const staffLoginHistory = toArray(rawLogins);
  const [stream, setStream] = useState<'ops' | 'finance' | 'security' | 'email' | 'logins'>('ops');

  return (
    <ControlCard className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="typo-card-heading text-[#172B46]">
            Immutable Activity &amp; Security Logs
          </h3>
          <p className="typo-meta text-[#75869D]">
            Chronological operational, financial, security, email, and staff access audit logs.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'ops', label: `Operations (${operationalAuditLogs.length})` },
              { id: 'finance', label: `Finance (${financialAuditLogs.length})` },
              { id: 'security', label: `Security (${securityEvents.length})` },
              { id: 'email', label: `Email (${emailLogs.length})` },
              { id: 'logins', label: `Staff Logins (${staffLoginHistory.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setStream(t.id)}
              className={`px-3 py-1.5 rounded-lg text-[12px] font-semibold cursor-pointer ${
                stream === t.id
                  ? 'bg-[#1265C8] text-white'
                  : 'bg-[#F3F6FA] border border-slate-200 text-[#42556F]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
        {stream === 'ops' &&
          (operationalAuditLogs.length === 0 ? (
            <p className="typo-body text-[#75869D]">No operational audit records yet.</p>
          ) : (
            operationalAuditLogs.map((l) => (
              <div key={l.id} className={`p-3 ${SUB_PANEL_CLASS} text-[12px]`}>
                <div className="flex justify-between gap-2">
                  <span className="font-semibold text-[#15966B]">{l.action}</span>
                  <span className="typo-tech text-[#75869D]">
                    {l.createdAtMs ? new Date(l.createdAtMs).toLocaleString('en-KE') : ''}
                  </span>
                </div>
                <p className="text-[#42556F] mt-0.5">{l.details}</p>
              </div>
            ))
          ))}

        {stream === 'finance' &&
          (financialAuditLogs.length === 0 ? (
            <p className="typo-body text-[#75869D]">No financial audit records yet.</p>
          ) : (
            financialAuditLogs.map((l) => (
              <div key={l.id} className={`p-3 ${SUB_PANEL_CLASS} text-[12px]`}>
                <span className="font-semibold text-[#1265C8]">{l.action}</span>
                <p className="text-[#42556F] mt-0.5">{l.details}</p>
              </div>
            ))
          ))}

        {stream === 'security' &&
          (securityEvents.length === 0 ? (
            <p className="typo-body text-[#75869D]">No security events logged yet.</p>
          ) : (
            securityEvents.map((s) => (
              <div key={s.id} className={`p-3 ${SUB_PANEL_CLASS} text-[12px]`}>
                <div className="flex justify-between gap-2">
                  <span className="font-semibold text-[#B7791F]">{s.eventType}</span>
                  <span className="typo-tech text-[#75869D]">
                    {s.createdAtMs ? new Date(s.createdAtMs).toLocaleString('en-KE') : ''}
                  </span>
                </div>
                <p className="text-[#42556F] mt-0.5">{s.description}</p>
              </div>
            ))
          ))}

        {stream === 'email' &&
          (emailLogs.length === 0 ? (
            <p className="typo-body text-[#75869D]">No email delivery logs yet.</p>
          ) : (
            emailLogs.map((e) => (
              <div key={e.id} className={`p-3 ${SUB_PANEL_CLASS} text-[12px]`}>
                <div className="flex justify-between gap-2">
                  <span className="font-semibold text-[#172B46]">{e.subject}</span>
                  <StatusPill label={e.status} tone={e.status === 'sent' ? 'emerald' : 'rose'} />
                </div>
                <p className="text-[#75869D] mt-0.5">To: {e.recipientEmail}</p>
              </div>
            ))
          ))}

        {stream === 'logins' &&
          (staffLoginHistory.length === 0 ? (
            <p className="typo-body text-[#75869D]">No staff portal login events yet.</p>
          ) : (
            staffLoginHistory.map((h) => (
              <div
                key={h.id}
                className={`p-3 ${SUB_PANEL_CLASS} text-[12px] flex justify-between gap-2`}
              >
                <span className="text-[#172B46] font-medium">
                  {h.email} · {h.department} ({h.portal})
                </span>
                <span className="typo-tech text-[#75869D]">
                  {new Date(h.createdAtMs).toLocaleString('en-KE')}
                </span>
              </div>
            ))
          ))}
      </div>
    </ControlCard>
  );
}

// =========================================================================
// 9. REPORTS & EXPORT CENTRE MODULE
// =========================================================================

export function ReportsExportModule({
  registeredUsers: rawUsers = [],
  allTasks: rawTasks = [],
  submissions: rawSubmissions = [],
  allWithdrawals: rawWithdrawals = [],
  auditLogsCount,
}: {
  registeredUsers: UserPrivate[];
  allTasks: MarketplaceTask[];
  submissions: TaskSubmission[];
  allWithdrawals: WithdrawalRequest[];
  auditLogsCount?: number;
}) {
  const registeredUsers = toArray(rawUsers);
  const allTasks = toArray(rawTasks);
  const submissions = toArray(rawSubmissions);
  const allWithdrawals = toArray(rawWithdrawals);
  const { firebaseUser } = useAuth();
  const [busyType, setBusyType] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const exportTypes = [
    { id: 'users', label: 'Users & Accounts CSV', count: registeredUsers.length },
    { id: 'tasks', label: 'Tasks & GWENO Sources CSV', count: allTasks.length },
    { id: 'submissions', label: '90-Min Submissions CSV', count: submissions.length },
    { id: 'withdrawals', label: 'Withdrawals & Payouts CSV', count: allWithdrawals.length },
    {
      id: 'auto_approvals',
      label: 'Verified Earnings & Auto-Approvals CSV',
      count: submissions.filter((s) => s.status === 'APPROVED' || s.status === 'AUTO_APPROVED').length,
    },
    { id: 'ledger', label: 'Atomic Wallet Ledger CSV', count: undefined },
    { id: 'corrections', label: 'Correction Requests CSV', count: undefined },
    { id: 'audit_logs', label: 'Operational Audit Logs CSV', count: auditLogsCount },
  ];

  const handleDownload = async (type: string) => {
    if (!firebaseUser) return;
    setBusyType(type);
    setError(null);
    setNotice(null);
    try {
      await downloadAdminCsvReport(firebaseUser, type);
      setNotice(`Exported swas-${type}-report.csv successfully.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export CSV report.');
    } finally {
      setBusyType(null);
    }
  };

  return (
    <ControlCard className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="typo-card-heading text-[#172B46]">Reports &amp; Export Centre</h3>
          <p className="typo-meta text-[#75869D]">
            Export authoritative CSV datasets or print current executive operations summaries.
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-[#172B46] text-[12px] font-semibold hover:bg-slate-50 cursor-pointer"
        >
          <Printer className="w-3.5 h-3.5" /> Print Summary
        </button>
      </div>

      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-[12px] text-[#15966B]">
          {notice}
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-[12px] text-[#D34552]">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {exportTypes.map((r) => (
          <div
            key={r.id}
            className={`p-4 ${SUB_PANEL_CLASS} flex flex-col justify-between gap-3`}
          >
            <div>
              <p className="text-[14px] font-bold text-[#172B46]">{r.label}</p>
              {typeof r.count === 'number' && (
                <p className="typo-meta text-[#75869D] mt-0.5 tabular-nums">
                  {r.count} live records available
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={busyType === r.id}
              onClick={() => void handleDownload(r.id)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#1265C8] hover:bg-[#102B50] text-white text-[12px] font-semibold disabled:opacity-60 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {busyType === r.id ? 'Exporting...' : 'Download CSV'}
            </button>
          </div>
        ))}
      </div>
    </ControlCard>
  );
}

// =========================================================================
// 10. PLATFORM GLOBAL SETTINGS MODULE (DEVICE FILE UPLOAD + THEME + LIVE CONTROL)
// =========================================================================

export function PlatformGlobalSettingsModule({
  platformSettings,
  canEdit = true,
  onSettingsUpdated,
}: {
  platformSettings: PlatformGlobalSettings;
  canEdit?: boolean;
  onSettingsUpdated: (next: PlatformGlobalSettings) => void;
}) {
  const { firebaseUser } = useAuth();
  const [form, setForm] = useState<PlatformGlobalSettings>(platformSettings);
  const [saving, setSaving] = useState(false);
  const [uploadingKind, setUploadingKind] = useState<'logo' | 'background' | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const bgInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setForm(platformSettings);
  }, [platformSettings]);

  useEffect(() => {
    if (!firebaseUser) return;
    let cancelled = false;
    void adminFetchPlatformSettings(firebaseUser)
      .then((fresh) => {
        if (!cancelled) {
          setForm(fresh);
          onSettingsUpdated(fresh);
        }
      })
      .catch(() => {
        // Keep subscribed snapshot settings if backend probe is unavailable
      });
    return () => {
      cancelled = true;
    };
  }, [firebaseUser]);

  const handleUploadAsset = async (file: File | undefined, kind: 'logo' | 'background') => {
    if (!file || !canEdit) return;
    setUploadingKind(kind);
    setNotice(null);
    try {
      const downloadUrl = await uploadBrandingAsset(file, kind);
      setForm((prev) =>
        kind === 'logo'
          ? { ...prev, logoUrl: downloadUrl }
          : { ...prev, backgroundUrl: downloadUrl }
      );
      setNotice({
        ok: true,
        text: `${kind === 'logo' ? 'Brand logo' : 'Background image'} uploaded to Firebase Storage. Click "Save & Apply Live Settings" to publish.`,
      });
    } catch (err) {
      setNotice({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : `Unable to upload ${kind}. Verify Firebase Storage bucket rules or paste an HTTPS URL.`,
      });
    } finally {
      setUploadingKind(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setSaving(true);
    setNotice(null);
    try {
      const res = await adminSavePlatformSettings(firebaseUser, form);
      setForm(res.settings);
      onSettingsUpdated(res.settings);
      setNotice({
        ok: true,
        text: 'Global platform settings saved and applied live to the public SWAS TASKS website.',
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to save platform settings.',
      });
    } finally {
      setSaving(false);
    }
  };

  const theme = form.themeSettings || { accentColor: 'royal', compactMode: false };

  return (
    <ControlCard>
      <div className="mb-5">
        <h3 className="typo-card-heading text-[#172B46]">
          Live Public Website, Branding &amp; Platform Governance Settings
        </h3>
        <p className="typo-meta text-[#75869D]">
          Changes published here take effect immediately across the public SWAS TASKS website, branding assets, commission rules, and maintenance mode.
        </p>
      </div>

      {notice && (
        <div
          className={`mb-4 p-3 rounded-lg border text-[13px] ${
            notice.ok
              ? 'bg-emerald-50 border-emerald-200 text-[#15966B]'
              : 'bg-red-50 border-red-200 text-[#D34552]'
          }`}
        >
          {notice.text}
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block typo-label text-[#42556F] mb-1">
              Website / Platform Name
            </label>
            <input
              type="text"
              required
              disabled={!canEdit}
              value={form.siteName}
              onChange={(e) => setForm({ ...form, siteName: e.target.value })}
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label className="block typo-label text-[#42556F] mb-1">Public Tagline</label>
            <input
              type="text"
              disabled={!canEdit}
              value={form.tagline}
              onChange={(e) => setForm({ ...form, tagline: e.target.value })}
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label className="block typo-label text-[#42556F] mb-1">Official Contact Email</label>
            <input
              type="email"
              required
              disabled={!canEdit}
              value={form.officialEmail}
              onChange={(e) => setForm({ ...form, officialEmail: e.target.value })}
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label className="block typo-label text-[#42556F] mb-1">Support Phone</label>
            <input
              type="text"
              disabled={!canEdit}
              value={form.supportPhone}
              onChange={(e) => setForm({ ...form, supportPhone: e.target.value })}
              className={INPUT_CLASS}
            />
          </div>
        </div>

        {/* Brand Logo & Background Upload Controls */}
        <div className={`p-4 ${SUB_PANEL_CLASS} space-y-4`}>
          <div className="flex items-center gap-2">
            <ImageIcon className="w-4 h-4 text-[#1265C8]" />
            <p className="text-[13px] font-bold text-[#172B46]">
              Brand Logo &amp; Background Wallpaper Upload
            </p>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="typo-label text-[#172B46]">Platform Logo</span>
                {canEdit && (
                  <>
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => void handleUploadAsset(e.target.files?.[0], 'logo')}
                    />
                    <button
                      type="button"
                      disabled={uploadingKind === 'logo'}
                      onClick={() => logoInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E9F2FF] hover:bg-[#dcebff] text-[#1265C8] text-[12px] font-semibold cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {uploadingKind === 'logo' ? 'Uploading...' : 'Upload Logo from Device'}
                    </button>
                  </>
                )}
              </div>
              <div className="flex items-center gap-3">
                <img
                  src={form.logoUrl || '/swas-logo.png'}
                  alt="Platform Logo Preview"
                  className="w-12 h-12 rounded-lg object-contain border border-slate-200 bg-slate-50 p-1 shrink-0"
                />
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.logoUrl}
                  onChange={(e) => setForm({ ...form, logoUrl: e.target.value })}
                  placeholder="/swas-logo.png or https://..."
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="typo-label text-[#172B46]">Hero Background / Wallpaper</span>
                {canEdit && (
                  <>
                    <input
                      ref={bgInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => void handleUploadAsset(e.target.files?.[0], 'background')}
                    />
                    <button
                      type="button"
                      disabled={uploadingKind === 'background'}
                      onClick={() => bgInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E9F2FF] hover:bg-[#dcebff] text-[#1265C8] text-[12px] font-semibold cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {uploadingKind === 'background' ? 'Uploading...' : 'Upload Background'}
                    </button>
                  </>
                )}
              </div>
              <div className="flex items-center gap-3">
                {form.backgroundUrl ? (
                  <img
                    src={form.backgroundUrl}
                    alt="Hero Wallpaper Preview"
                    className="w-16 h-12 rounded-lg object-cover border border-slate-200 shrink-0"
                  />
                ) : (
                  <div className="w-16 h-12 rounded-lg bg-[#102B50] text-white/70 text-[10px] flex items-center justify-center shrink-0">
                    Default
                  </div>
                )}
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.backgroundUrl || ''}
                  onChange={(e) => setForm({ ...form, backgroundUrl: e.target.value })}
                  placeholder="Optional custom hero wallpaper HTTPS URL"
                  className={INPUT_CLASS}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Theme & Layout Preferences */}
        <div className={`p-4 ${SUB_PANEL_CLASS} space-y-3`}>
          <div className="flex items-center gap-2">
            <Palette className="w-4 h-4 text-[#1265C8]" />
            <p className="text-[13px] font-bold text-[#172B46]">Theme &amp; Display Preferences</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
            <div>
              <label className="block typo-label text-[#42556F] mb-1">Primary Accent Palette</label>
              <select
                disabled={!canEdit}
                value={theme.accentColor}
                onChange={(e) =>
                  setForm({
                    ...form,
                    themeSettings: {
                      ...theme,
                      accentColor: e.target.value as 'royal' | 'navy' | 'emerald',
                    },
                  })
                }
                className={INPUT_CLASS}
              >
                <option value="royal">Royal Blue (#1265C8 · Default Control Theme)</option>
                <option value="navy">Deep Navy (#102B50)</option>
                <option value="emerald">Operational Emerald (#15966B)</option>
              </select>
            </div>
            <label className="inline-flex items-center gap-2 text-[13px] font-medium text-[#172B46] cursor-pointer md:pt-5">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={Boolean(theme.compactMode)}
                onChange={(e) =>
                  setForm({
                    ...form,
                    themeSettings: {
                      ...theme,
                      compactMode: e.target.checked,
                    },
                  })
                }
              />
              Enable compact table &amp; card spacing across workspace views
            </label>
          </div>
        </div>

        {/* Finance & Registration Controls */}
        <div className={`p-4 ${SUB_PANEL_CLASS} space-y-4`}>
          <p className="text-[13px] font-bold text-[#172B46]">
            Commission &amp; Registration Controls
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            <div>
              <label className="block typo-label text-[#42556F] mb-1">
                Platform Commission (%)
              </label>
              <input
                type="number"
                min={0}
                max={50}
                step={0.5}
                disabled={!canEdit}
                value={form.financeSettings.platformCommissionPercent}
                onChange={(e) =>
                  setForm({
                    ...form,
                    financeSettings: {
                      ...form.financeSettings,
                      platformCommissionPercent: Number(e.target.value) || 0,
                    },
                  })
                }
                className={`${INPUT_CLASS} tabular-nums`}
              />
            </div>
            <div>
              <label className="block typo-label text-[#42556F] mb-1">
                Minimum Withdrawal (KES)
              </label>
              <input
                type="number"
                min={10}
                disabled={!canEdit}
                value={form.financeSettings.minWithdrawalKes}
                onChange={(e) =>
                  setForm({
                    ...form,
                    financeSettings: {
                      ...form.financeSettings,
                      minWithdrawalKes: Number(e.target.value) || 100,
                    },
                  })
                }
                className={`${INPUT_CLASS} tabular-nums`}
              />
            </div>
            <div>
              <label className="block typo-label text-[#42556F] mb-1">Default Currency</label>
              <input
                type="text"
                disabled={!canEdit}
                value={form.financeSettings.defaultCurrency}
                onChange={(e) =>
                  setForm({
                    ...form,
                    financeSettings: {
                      ...form.financeSettings,
                      defaultCurrency: e.target.value.toUpperCase(),
                    },
                  })
                }
                className={INPUT_CLASS}
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-5 pt-1 text-[13px]">
            <label className="inline-flex items-center gap-2 text-[#42556F] cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={form.registrationSettings.allowWorkerSignup}
                onChange={(e) =>
                  setForm({
                    ...form,
                    registrationSettings: {
                      ...form.registrationSettings,
                      allowWorkerSignup: e.target.checked,
                    },
                  })
                }
              />
              Allow New Worker Signups
            </label>
            <label className="inline-flex items-center gap-2 text-[#42556F] cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={form.registrationSettings.allowClientSignup}
                onChange={(e) =>
                  setForm({
                    ...form,
                    registrationSettings: {
                      ...form.registrationSettings,
                      allowClientSignup: e.target.checked,
                    },
                  })
                }
              />
              Allow New Client Signups
            </label>
            <label className="inline-flex items-center gap-2 text-[#42556F] cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={form.registrationSettings.requireAdminApproval}
                onChange={(e) =>
                  setForm({
                    ...form,
                    registrationSettings: {
                      ...form.registrationSettings,
                      requireAdminApproval: e.target.checked,
                    },
                  })
                }
              />
              Require Admin Approval for New Accounts
            </label>
            <label className="inline-flex items-center gap-2 text-[#42556F] cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={form.registrationSettings.allowTaskPosting !== false}
                onChange={(e) =>
                  setForm({
                    ...form,
                    registrationSettings: {
                      ...form.registrationSettings,
                      allowTaskPosting: e.target.checked,
                    },
                  })
                }
              />
              Allow Clients to Post New Tasks
            </label>
          </div>
        </div>

        {/* Maintenance Mode Controls */}
        <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[13px] font-bold text-[#172B46]">
                Public Website Maintenance Mode
              </p>
              <p className="typo-meta text-[#75869D]">
                When enabled, public visitors and marketplace users see the maintenance notice while Super Admins and authorized Staff can still access Sign In.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#172B46] cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={form.maintenanceMode.enabled}
                onChange={(e) =>
                  setForm({
                    ...form,
                    maintenanceMode: { ...form.maintenanceMode, enabled: e.target.checked },
                  })
                }
              />
              {form.maintenanceMode.enabled ? 'ENABLED' : 'OFF'}
            </label>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input
              type="text"
              disabled={!canEdit}
              value={form.maintenanceMode.headline}
              onChange={(e) =>
                setForm({
                  ...form,
                  maintenanceMode: { ...form.maintenanceMode, headline: e.target.value },
                })
              }
              placeholder="Maintenance Headline"
              className={INPUT_CLASS}
            />
            <input
              type="text"
              disabled={!canEdit}
              value={form.maintenanceMode.estimatedReturn}
              onChange={(e) =>
                setForm({
                  ...form,
                  maintenanceMode: { ...form.maintenanceMode, estimatedReturn: e.target.value },
                })
              }
              placeholder="Estimated return window"
              className={INPUT_CLASS}
            />
          </div>
          <textarea
            disabled={!canEdit}
            value={form.maintenanceMode.message}
            onChange={(e) =>
              setForm({
                ...form,
                maintenanceMode: { ...form.maintenanceMode, message: e.target.value },
              })
            }
            placeholder="Maintenance notice shown to public visitors..."
            className={`${INPUT_CLASS} min-h-[80px]`}
          />
        </div>

        {canEdit && (
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1265C8] hover:bg-[#102B50] text-white typo-button disabled:opacity-60 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Publishing Settings...' : 'Save & Apply Live Settings'}
          </button>
        )}
      </form>
    </ControlCard>
  );
}

// =========================================================================
// 11. SECURITY & PERMISSIONS MANAGEMENT MODULE
// =========================================================================

export function SecurityManagementModule({
  staffMembers: rawStaffMembers = [],
  securityEvents: rawSecurityEvents = [],
  apiKeys: rawApiKeys = [],
  onOpenSection,
}: {
  staffMembers: StaffMemberRecord[];
  securityEvents: SecurityEvent[];
  apiKeys: ApiKeyRecord[];
  onOpenSection: (sectionId: string) => void;
}) {
  const staffMembers = toArray(rawStaffMembers);
  const securityEvents = toArray(rawSecurityEvents);
  const apiKeys = toArray(rawApiKeys);
  const [severityFilter, setSeverityFilter] = useState<'ALL' | 'info' | 'warning' | 'critical'>(
    'ALL'
  );

  const activeStaff = staffMembers.filter((s) => s.status === 'ACTIVE').length;
  const pendingStaff = staffMembers.filter((s) => s.status === 'PENDING_VERIFICATION').length;
  const suspendedOrRevoked = staffMembers.filter(
    (s) => s.status === 'SUSPENDED' || s.status === 'REVOKED'
  ).length;
  const activeApiKeys = apiKeys.filter((k) => k.status === 'active').length;

  const filteredEvents = useMemo(() => {
    if (severityFilter === 'ALL') return securityEvents;
    return securityEvents.filter((ev) => ev.severity === severityFilter);
  }, [securityEvents, severityFilter]);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <ControlCard className="p-4 md:p-5">
          <div className="flex items-center justify-between">
            <span className="typo-label text-[#75869D]">Active Staff Seats</span>
            <ShieldCheck className="w-4 h-4 text-[#15966B]" />
          </div>
          <p className="text-[22px] font-bold text-[#172B46] tabular-nums mt-2">{activeStaff}</p>
          <p className="typo-meta text-[#75869D] mt-0.5">
            {pendingStaff} pending verification
          </p>
        </ControlCard>
        <ControlCard className="p-4 md:p-5">
          <div className="flex items-center justify-between">
            <span className="typo-label text-[#75869D]">Restricted Staff</span>
            <Lock className="w-4 h-4 text-[#D34552]" />
          </div>
          <p className="text-[22px] font-bold text-[#172B46] tabular-nums mt-2">
            {suspendedOrRevoked}
          </p>
          <p className="typo-meta text-[#75869D] mt-0.5">Suspended or revoked seats</p>
        </ControlCard>
        <ControlCard className="p-4 md:p-5">
          <div className="flex items-center justify-between">
            <span className="typo-label text-[#75869D]">Active API Keys</span>
            <KeyRound className="w-4 h-4 text-[#1265C8]" />
          </div>
          <p className="text-[22px] font-bold text-[#172B46] tabular-nums mt-2">{activeApiKeys}</p>
          <button
            type="button"
            onClick={() => onOpenSection('api')}
            className="typo-meta text-[#1265C8] font-semibold mt-0.5 hover:underline cursor-pointer"
          >
            Manage keys &amp; scopes
          </button>
        </ControlCard>
        <ControlCard className="p-4 md:p-5">
          <div className="flex items-center justify-between">
            <span className="typo-label text-[#75869D]">Security Alerts</span>
            <ShieldAlert className="w-4 h-4 text-[#B7791F]" />
          </div>
          <p className="text-[22px] font-bold text-[#172B46] tabular-nums mt-2">
            {securityEvents.filter((s) => s.severity !== 'info').length}
          </p>
          <p className="typo-meta text-[#75869D] mt-0.5">Warning &amp; critical events</p>
        </ControlCard>
      </div>

      {/* Department Access & Permission Matrix */}
      <ControlCard className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="typo-card-heading text-[#172B46]">
              Department RBAC &amp; Permission Matrix
            </h3>
            <p className="typo-meta text-[#75869D]">
              Least-privilege isolation across all 8 SWAS TASKS administrative departments.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenSection('staff')}
            className="px-3.5 py-2 rounded-lg bg-[#1265C8] hover:bg-[#102B50] text-white text-[12px] font-semibold cursor-pointer"
          >
            Manage Staff Seats
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse typo-table">
            <thead>
              <tr className="border-b border-slate-200 text-[#75869D]">
                <th className="py-2.5 pr-4 font-semibold">Department Workplace</th>
                <th className="py-2.5 pr-4 font-semibold">Default Scopes</th>
                <th className="py-2.5 pr-4 font-semibold">Active Seats</th>
                <th className="py-2.5 font-semibold">Pending Verification</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {DEPARTMENTS_CATALOG.map((dept) => {
                const deptActive = staffMembers.filter(
                  (m) =>
                    m.status === 'ACTIVE' &&
                    (m.department === dept.id || m.additionalDepartments?.includes(dept.id))
                ).length;
                const deptPending = staffMembers.filter(
                  (m) =>
                    m.status === 'PENDING_VERIFICATION' &&
                    (m.department === dept.id || m.additionalDepartments?.includes(dept.id))
                ).length;
                return (
                  <tr key={dept.id}>
                    <td className="py-2.5 pr-4">
                      <p className="font-semibold text-[#172B46]">{dept.label}</p>
                      <p className="typo-meta text-[#75869D]">{dept.workplaceTitle}</p>
                    </td>
                    <td className="py-2.5 pr-4">
                      <div className="flex flex-wrap gap-1">
                        {dept.defaultPermissions.map((perm) => (
                          <span
                            key={perm}
                            className="px-2 py-0.5 rounded bg-[#E9F2FF] text-[#1265C8] typo-tech"
                          >
                            {perm}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-2.5 pr-4 typo-tech font-semibold text-[#15966B]">
                      {deptActive}
                    </td>
                    <td className="py-2.5 typo-tech text-[#B7791F]">{deptPending}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </ControlCard>

      {/* Filterable Security Events Feed */}
      <ControlCard className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="typo-card-heading text-[#172B46]">
              Security Events Audit Stream ({filteredEvents.length})
            </h3>
            <p className="typo-meta text-[#75869D]">
              Live security triggers, staff onboarding claims, account status changes, and rate-limit events.
            </p>
          </div>
          <div className="flex gap-1.5">
            {(['ALL', 'info', 'warning', 'critical'] as const).map((sev) => (
              <button
                key={sev}
                type="button"
                onClick={() => setSeverityFilter(sev)}
                className={`px-3 py-1.5 rounded-lg text-[12px] font-semibold uppercase cursor-pointer ${
                  severityFilter === sev
                    ? 'bg-[#1265C8] text-white'
                    : 'bg-[#F3F6FA] border border-slate-200 text-[#42556F]'
                }`}
              >
                {sev}
              </button>
            ))}
          </div>
        </div>

        {filteredEvents.length === 0 ? (
          <p className="typo-body text-[#75869D]">No security events match this severity filter.</p>
        ) : (
          <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
            {filteredEvents.map((ev) => (
              <div key={ev.id} className={`p-3 ${SUB_PANEL_CLASS} space-y-1`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <StatusPill
                      label={ev.severity}
                      tone={
                        ev.severity === 'critical'
                          ? 'rose'
                          : ev.severity === 'warning'
                            ? 'amber'
                            : 'blue'
                      }
                    />
                    <span className="typo-tech font-semibold text-[#172B46]">{ev.eventType}</span>
                  </div>
                  <span className="typo-tech text-[#75869D]">
                    {ev.createdAtMs ? new Date(ev.createdAtMs).toLocaleString('en-KE') : ''}
                  </span>
                </div>
                <p className="typo-body text-[#42556F]">{ev.description}</p>
              </div>
            ))}
          </div>
        )}
      </ControlCard>
    </div>
  );
}

// =========================================================================
// 12. REAL SYSTEM HEALTH DIAGNOSTICS MODULE (NO FAKE GREEN DOTS)
// =========================================================================

export function SystemHealthModule({ onOpenSection }: { onOpenSection: (sectionId: string) => void }) {
  const { firebaseUser } = useAuth();
  const [report, setReport] = useState<SystemHealthReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [sweepBusy, setSweepBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sweepNotice, setSweepNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const clientDiag = useMemo(() => getFirebaseConfigDiagnostics(), []);

  const loadDiagnostics = async (verifyWrite = true) => {
    if (!firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchSystemHealth(firebaseUser, verifyWrite);
      setReport(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch system health report.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDiagnostics(false);
  }, [firebaseUser?.uid]);

  const handleManualSweep = async () => {
    if (!firebaseUser) return;
    setSweepBusy(true);
    setSweepNotice(null);
    try {
      const summary = await adminRunTimersSweep(firebaseUser);
      setSweepNotice({
        ok: !summary.blockedByPermissions,
        text: summary.blockedByPermissions
          ? summary.error || 'Sweep blocked by backend Firestore IAM permissions.'
          : `Sweep completed: ${summary.autoApprovedCount} auto-approved, ${summary.timersChecked} timers checked, ${summary.expiredReservations} expired reservations.`,
      });
      await loadDiagnostics(true);
    } catch (err) {
      setSweepNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to trigger 90-minute sweep.',
      });
    } finally {
      setSweepBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <ControlCard>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="typo-card-heading text-[#172B46]">
              Live Infrastructure &amp; System Health Diagnostics
            </h3>
            <p className="typo-meta text-[#75869D]">
              Real-time server-side health probing Firebase Admin IAM, Firestore read/write, Storage bucket accessibility, Staff API, SMTP email, and payment providers.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={sweepBusy}
              onClick={() => void handleManualSweep()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1265C8] hover:bg-[#102B50] text-white text-[12px] font-semibold disabled:opacity-60 cursor-pointer"
            >
              <Timer className={`w-3.5 h-3.5 ${sweepBusy ? 'animate-spin' : ''}`} />
              {sweepBusy ? 'Running Sweep...' : 'Run 90-Min Sweep Now'}
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadDiagnostics(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-[#172B46] text-[12px] font-semibold hover:bg-slate-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh Probes
            </button>
          </div>
        </div>

        {error && (
          <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-[13px] text-[#D34552]">
            {error}
          </div>
        )}

        {sweepNotice && (
          <div
            className={`mt-4 p-3 rounded-lg border text-[13px] ${
              sweepNotice.ok
                ? 'bg-emerald-50 border-emerald-200 text-[#15966B]'
                : 'bg-amber-50 border-amber-200 text-[#B7791F]'
            }`}
          >
            {sweepNotice.text}
          </div>
        )}
      </ControlCard>

      {loading && !report ? (
        <ControlCard>
          <div className="py-8 text-center typo-body text-[#75869D]">
            Probing server diagnostics...
          </div>
        </ControlCard>
      ) : (
        report && (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
              {/* Firebase Admin SDK */}
              <ControlCard className="p-4 md:p-5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="typo-label text-[#75869D] inline-flex items-center gap-1.5">
                    <Database className="w-4 h-4 text-[#1265C8]" /> Firebase Admin SDK
                  </span>
                  <StatusPill
                    label={report.firebaseAdmin.status}
                    tone={
                      report.firebaseAdmin.status === 'connected'
                        ? 'emerald'
                        : report.firebaseAdmin.status === 'permission_denied'
                          ? 'amber'
                          : 'rose'
                    }
                  />
                </div>
                <p className="typo-tech font-semibold text-[#172B46]">
                  Project: {report.firebaseAdmin.activeProjectId}
                </p>
                <p className="typo-meta text-[#75869D] leading-relaxed">
                  {report.firebaseAdmin.detail}
                  {typeof report.firebaseAdmin.firestoreWritable === 'boolean' && (
                    <span className="block mt-1 font-semibold">
                      Write probe: {report.firebaseAdmin.firestoreWritable ? 'Writable' : 'Blocked'} · Staff API:{' '}
                      {report.staffApi?.available ? 'Ready' : 'Unavailable'}
                    </span>
                  )}
                </p>
              </ControlCard>

              {/* Firebase Storage */}
              <ControlCard className="p-4 md:p-5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="typo-label text-[#75869D] inline-flex items-center gap-1.5">
                    <HardDrive className="w-4 h-4 text-[#1265C8]" /> Storage Bucket
                  </span>
                  <StatusPill
                    label={
                      report.storage.accessible === true
                        ? 'connected'
                        : report.storage.accessible === false
                          ? 'unreachable'
                          : report.storage.status
                    }
                    tone={
                      report.storage.accessible === true
                        ? 'emerald'
                        : report.storage.accessible === false
                          ? 'amber'
                          : report.storage.configured
                            ? 'emerald'
                            : 'rose'
                    }
                  />
                </div>
                <p className="typo-tech font-semibold text-[#172B46] truncate">
                  {report.storage.bucketName || 'Not configured'}
                </p>
                <p className="typo-meta text-[#75869D]">
                  Used for branding, avatars, task briefs, receipts &amp; submission attachments.
                </p>
              </ControlCard>

              {/* SMTP Email Service */}
              <ControlCard className="p-4 md:p-5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="typo-label text-[#75869D] inline-flex items-center gap-1.5">
                    <Mail className="w-4 h-4 text-[#1265C8]" /> SMTP Relay
                  </span>
                  <StatusPill
                    label={report.emailService.status}
                    tone={report.emailService.configured ? 'emerald' : 'amber'}
                  />
                </div>
                <p className="typo-tech font-semibold text-[#172B46]">
                  {report.emailService.host}
                </p>
                <p className="typo-meta text-[#75869D]">
                  Identity: {report.emailService.officialEmail}
                </p>
              </ControlCard>

              {/* 90-Min Review Engine */}
              <ControlCard className="p-4 md:p-5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="typo-label text-[#75869D] inline-flex items-center gap-1.5">
                    <Timer className="w-4 h-4 text-[#1265C8]" /> 90-Min Engine
                  </span>
                  <StatusPill
                    label={
                      report.reviewEngine.lastSweep?.blockedByPermissions
                        ? 'blocked_iam'
                        : report.reviewEngine.lastSweep?.ok
                          ? 'running'
                          : 'pending'
                    }
                    tone={
                      report.reviewEngine.lastSweep?.blockedByPermissions
                        ? 'amber'
                        : report.reviewEngine.lastSweep?.ok
                          ? 'emerald'
                          : 'neutral'
                    }
                  />
                </div>
                <p className="typo-tech text-[#172B46]">
                  {report.reviewEngine.lastSweep
                    ? `${report.reviewEngine.lastSweep.timersChecked} checked · ${report.reviewEngine.lastSweep.autoApprovedCount} auto-approved`
                    : 'No sweep run recorded yet'}
                </p>
                <p className="typo-meta text-[#75869D]">
                  {report.reviewEngine.lastSweep?.ranAt
                    ? `Last: ${new Date(report.reviewEngine.lastSweep.ranAt).toLocaleString('en-KE')}`
                    : 'Click Run 90-Min Sweep Now to execute check.'}
                </p>
              </ControlCard>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
              {/* Firebase Authentication */}
              <ControlCard className="p-4 md:p-5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="typo-label text-[#75869D] inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-[#1265C8]" /> Firebase Auth
                  </span>
                  <StatusPill
                    label={report.firebaseAuth?.available ? 'connected' : 'error'}
                    tone={report.firebaseAuth?.available ? 'emerald' : 'rose'}
                  />
                </div>
                <p className="typo-meta text-[#42556F]">
                  {report.firebaseAuth?.detail || 'Auth probe status pending.'}
                </p>
              </ControlCard>

              {/* Core Backend API Routes */}
              <ControlCard className="p-4 md:p-5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="typo-label text-[#75869D] inline-flex items-center gap-1.5">
                    <Server className="w-4 h-4 text-[#1265C8]" /> Core Admin APIs
                  </span>
                  <StatusPill
                    label={
                      report.staffApi?.available && report.userApi?.available && report.financeApi?.available
                        ? 'operational'
                        : 'degraded'
                    }
                    tone={
                      report.staffApi?.available && report.userApi?.available && report.financeApi?.available
                        ? 'emerald'
                        : 'amber'
                    }
                  />
                </div>
                <p className="typo-meta text-[#42556F] space-y-0.5">
                  <span className="block">Staff API: {report.staffApi?.available ? 'Ready' : 'Blocked'}</span>
                  <span className="block">Users API: {report.userApi?.available ? 'Ready' : 'Blocked'}</span>
                  <span className="block">Finance API: {report.financeApi?.available ? 'Ready' : 'Blocked'}</span>
                </p>
              </ControlCard>

              {/* Department RBAC Enforcement */}
              <ControlCard className="p-4 md:p-5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="typo-label text-[#75869D] inline-flex items-center gap-1.5">
                    <Lock className="w-4 h-4 text-[#1265C8]" /> Department RBAC
                  </span>
                  <StatusPill
                    label={report.departmentAuthorization?.enforced ? 'enforced' : 'unverified'}
                    tone={report.departmentAuthorization?.enforced ? 'emerald' : 'amber'}
                  />
                </div>
                <p className="typo-meta text-[#42556F]">
                  Active staff seats: {report.departmentAuthorization?.activeStaffCount ?? report.operationsTelemetry.activeStaffCount}
                </p>
                <p className="typo-meta text-[#75869D]">
                  Server RBAC middleware + Firestore rules active across all 8 departments.
                </p>
              </ControlCard>

              {/* Vercel & Env Config Readiness */}
              <ControlCard className="p-4 md:p-5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="typo-label text-[#75869D] inline-flex items-center gap-1.5">
                    <Activity className="w-4 h-4 text-[#1265C8]" /> Deployment &amp; Env
                  </span>
                  <StatusPill
                    label={
                      (report.vercelDeployment?.missingServerEnv?.length || 0) === 0 &&
                      clientDiag.missingViteVars.length === 0
                        ? 'complete'
                        : 'action_needed'
                    }
                    tone={
                      (report.vercelDeployment?.missingServerEnv?.length || 0) === 0 &&
                      clientDiag.missingViteVars.length === 0
                        ? 'emerald'
                        : 'amber'
                    }
                  />
                </div>
                <p className="typo-tech text-[#172B46]">
                  Env: {report.vercelDeployment?.environment || 'local'} ({report.vercelDeployment?.region || 'local'})
                </p>
                <p className="typo-meta text-[#75869D]">
                  {(report.vercelDeployment?.missingServerEnv?.length || 0) > 0
                    ? `Missing server: ${report.vercelDeployment?.missingServerEnv.join(', ')}`
                    : 'All core server env vars configured.'}
                  {clientDiag.missingViteVars.length > 0 && (
                    <span className="block mt-1">
                      Missing client: {clientDiag.missingViteVars.join(', ')}
                    </span>
                  )}
                </p>
              </ControlCard>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Payment Provider Connections */}
              <ControlCard className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="typo-card-heading text-[#172B46]">
                    Payment Provider Integrations
                  </h3>
                  <button
                    type="button"
                    onClick={() => onOpenSection('institutions')}
                    className="text-[12px] font-semibold text-[#1265C8] hover:underline cursor-pointer"
                  >
                    View Institutions
                  </button>
                </div>
                <div className="space-y-2.5">
                  {toArray(report.paymentProviders).map((prov) => (
                    <div
                      key={prov.id}
                      className={`p-3.5 ${SUB_PANEL_CLASS} flex items-center justify-between gap-3`}
                    >
                      <div className="min-w-0">
                        <p className="text-[13px] font-bold text-[#172B46]">{prov.name}</p>
                        <p className="typo-meta text-[#75869D] truncate">{prov.detail}</p>
                      </div>
                      <StatusPill
                        label={prov.statusLabel}
                        tone={prov.connected ? 'emerald' : prov.configured ? 'amber' : 'rose'}
                      />
                    </div>
                  ))}
                </div>
              </ControlCard>

              {/* Operations & Security Telemetry */}
              <ControlCard className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="typo-card-heading text-[#172B46]">
                    Live Operations &amp; Security Telemetry
                  </h3>
                  <StatusPill
                    label={report.maintenanceModeEnabled ? 'MAINTENANCE ON' : 'SITE LIVE'}
                    tone={report.maintenanceModeEnabled ? 'amber' : 'emerald'}
                  />
                </div>
                {!report.operationsTelemetry.readable ? (
                  <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-[13px] text-[#785116]">
                    Firestore Admin telemetry could not read live operational counters because backend IAM credentials lack read access on{' '}
                    <span className="typo-tech">{report.firebaseAdmin.activeProjectId}</span>.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    <div className={`p-3 ${SUB_PANEL_CLASS}`}>
                      <p className="typo-meta text-[#75869D]">Webhooks Enabled / Total</p>
                      <p className="typo-tech text-[16px] font-bold text-[#172B46] mt-0.5">
                        {report.operationsTelemetry.webhookEndpointsEnabled} /{' '}
                        {report.operationsTelemetry.webhookEndpointsTotal}
                      </p>
                    </div>
                    <div className={`p-3 ${SUB_PANEL_CLASS}`}>
                      <p className="typo-meta text-[#75869D]">Webhook Failures (24h)</p>
                      <p
                        className={`typo-tech text-[16px] font-bold mt-0.5 ${
                          report.operationsTelemetry.webhookFailures24h > 0
                            ? 'text-[#D34552]'
                            : 'text-[#15966B]'
                        }`}
                      >
                        {report.operationsTelemetry.webhookFailures24h}
                      </p>
                    </div>
                    <div className={`p-3 ${SUB_PANEL_CLASS}`}>
                      <p className="typo-meta text-[#75869D]">Failed Withdrawals</p>
                      <p
                        className={`typo-tech text-[16px] font-bold mt-0.5 ${
                          report.operationsTelemetry.failedWithdrawalsCount > 0
                            ? 'text-[#D34552]'
                            : 'text-[#172B46]'
                        }`}
                      >
                        {report.operationsTelemetry.failedWithdrawalsCount}
                      </p>
                    </div>
                    <div className={`p-3 ${SUB_PANEL_CLASS}`}>
                      <p className="typo-meta text-[#75869D]">Security Warnings</p>
                      <p
                        className={`typo-tech text-[16px] font-bold mt-0.5 ${
                          report.operationsTelemetry.securityWarningsCount > 0
                            ? 'text-[#B7791F]'
                            : 'text-[#172B46]'
                        }`}
                      >
                        {report.operationsTelemetry.securityWarningsCount}
                      </p>
                    </div>
                    <div className={`p-3 ${SUB_PANEL_CLASS}`}>
                      <p className="typo-meta text-[#75869D]">Active API Keys</p>
                      <p className="typo-tech text-[16px] font-bold text-[#1265C8] mt-0.5">
                        {report.operationsTelemetry.activeApiKeysCount}
                      </p>
                    </div>
                    <div className={`p-3 ${SUB_PANEL_CLASS}`}>
                      <p className="typo-meta text-[#75869D]">Active Staff Seats</p>
                      <p className="typo-tech text-[16px] font-bold text-[#15966B] mt-0.5">
                        {report.operationsTelemetry.activeStaffCount}
                      </p>
                    </div>
                  </div>
                )}
                <p className="typo-meta text-[#75869D] pt-1">
                  Checked at: <span className="typo-tech">{new Date(report.checkedAt).toLocaleString('en-KE')}</span>
                </p>
              </ControlCard>
            </div>
          </>
        )
      )}
    </div>
  );
}
