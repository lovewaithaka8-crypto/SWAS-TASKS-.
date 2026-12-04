import { type Unsubscribe, collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import type { User } from 'firebase/auth';
import { auth, db, storage } from './firebase';
import { buildDefaultPlatformSettings } from './controlCentreCatalog';
import { extractApiErrorMessage, safeJsonFetch } from './apiClient';
import { uploadAndRegisterFile } from './storageService';
import type {
  ApiKeyRecord,
  ApiRequestLogRecord,
  Assignment,
  Bid,
  ConnectedAppRecord,
  DepartmentId,
  DisputeRecord,
  OperationalAuditLog,
  PlatformGlobalSettings,
  SessionContextResponse,
  StaffInvitationRecord,
  StaffLoginHistoryEntry,
  StaffMemberRecord,
  StaffPermissionAction,
  StaffWorkplaceRecord,
  SupportTicket,
  SystemHealthReport,
  WebhookEndpointRecord,
  WebhookLogRecord,
} from '../types/marketplace';

async function authedFetch<T>(
  user: User,
  url: string,
  options: { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown } = {}
): Promise<T> {
  const token = await user.getIdToken();
  return safeJsonFetch<T>(url, {
    method: options.method || 'GET',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
}

// --- Authenticated Session & Login Audit ---

export function fetchSessionContext(user: User) {
  return authedFetch<SessionContextResponse>(user, '/api/auth/session-context');
}

export function bootstrapSuperAdminIdentity(
  user: User,
  payload: { targetUid?: string; targetEmail?: string; displayName?: string } = {}
) {
  return authedFetch<{ ok: boolean; uid: string; email: string; emailVerified: boolean }>(
    user,
    '/api/admin/bootstrap-super-admin',
    { method: 'POST', body: payload }
  );
}

export function recordAuthenticatedLogin(user: User) {
  return authedFetch<{ ok: boolean; skippedIam?: boolean }>(user, '/api/auth/record-login', {
    method: 'POST',
  });
}

export function fetchSystemHealth(user: User, verifyWrite = false) {
  return authedFetch<SystemHealthReport>(
    user,
    `/api/control/system-health${verifyWrite ? '?write=true' : ''}`
  );
}

export async function uploadBrandingAsset(
  file: File,
  kind: 'logo' | 'background'
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Only image files (PNG, JPG, WebP, SVG) are allowed.');
  }
  const maxBytes = kind === 'logo' ? 2 * 1024 * 1024 : 5 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error(
      `File exceeds the ${kind === 'logo' ? '2 MB' : '5 MB'} upload limit for ${kind} branding.`
    );
  }
  if (auth.currentUser) {
    const asset = await uploadAndRegisterFile({
      user: auth.currentUser,
      file,
      category: kind === 'logo' ? 'branding_logo' : 'branding_background',
      relatedEntityType: 'platformSettings',
      relatedEntityId: 'global',
      visibility: 'public',
    });
    return asset.downloadUrl;
  }
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64) || `${kind}.png`;
  const storageRef = ref(storage, `branding/${kind}_${Date.now()}_${safeName}`);
  await uploadBytes(storageRef, file, { contentType: file.type });
  return getDownloadURL(storageRef);
}

// --- Global Platform Settings ---

export async function fetchPublicPlatformSettings(): Promise<PlatformGlobalSettings> {
  const defaults = buildDefaultPlatformSettings();
  try {
    const res = await fetch('/api/public/platform-settings');
    if (!res.ok) return defaults;
    const data = (await res.json()) as { settings?: Partial<PlatformGlobalSettings> };
    if (!data.settings) return defaults;
    return {
      ...defaults,
      ...data.settings,
      themeSettings: {
        ...(defaults.themeSettings || { accentColor: 'royal', compactMode: false }),
        ...(data.settings.themeSettings || {}),
      },
      maintenanceMode: {
        ...defaults.maintenanceMode,
        ...(data.settings.maintenanceMode || {}),
      },
      financeSettings: {
        ...defaults.financeSettings,
        ...(data.settings.financeSettings || {}),
      },
      registrationSettings: {
        ...defaults.registrationSettings,
        ...(data.settings.registrationSettings || {}),
      },
    };
  } catch {
    return defaults;
  }
}

export async function adminFetchPlatformSettings(
  user: User
): Promise<PlatformGlobalSettings> {
  const defaults = buildDefaultPlatformSettings();
  const raw = await authedFetch<{
    ok?: boolean;
    settings?: Partial<PlatformGlobalSettings>;
    data?: { settings?: Partial<PlatformGlobalSettings> };
  }>(user, '/api/admin/platform-settings');
  const incoming = raw?.data?.settings || raw?.settings || {};
  return {
    ...defaults,
    ...incoming,
    id: 'global',
    themeSettings: {
      ...(defaults.themeSettings || { accentColor: 'royal', compactMode: false }),
      ...(incoming.themeSettings || {}),
    },
    maintenanceMode: {
      ...defaults.maintenanceMode,
      ...(incoming.maintenanceMode || {}),
    },
    financeSettings: {
      ...defaults.financeSettings,
      ...(incoming.financeSettings || {}),
    },
    registrationSettings: {
      ...defaults.registrationSettings,
      ...(incoming.registrationSettings || {}),
    },
  };
}

export async function adminSavePlatformSettings(
  user: User,
  settings: Partial<PlatformGlobalSettings>
): Promise<{ ok: boolean; settings: PlatformGlobalSettings }> {
  const res = await authedFetch<{
    ok?: boolean;
    success?: boolean;
    settings?: PlatformGlobalSettings;
    data?: { settings?: PlatformGlobalSettings };
  }>(user, '/api/admin/platform-settings', {
    method: 'PUT',
    body: settings,
  });
  const saved = (res.data?.settings || res.settings || settings) as PlatformGlobalSettings;
  return {
    ok: Boolean(res.ok ?? res.success ?? true),
    settings: saved,
  };
}

export function subscribePlatformGlobalSettings(
  onData: (settings: PlatformGlobalSettings) => void
): Unsubscribe {
  const defaults = buildDefaultPlatformSettings();
  return onSnapshot(
    doc(db, 'platformSettings', 'global'),
    (snap) => {
      if (!snap.exists()) {
        onData(defaults);
        return;
      }
      const raw = snap.data() as Partial<PlatformGlobalSettings>;
      onData({
        ...defaults,
        ...raw,
        id: 'global',
        themeSettings: {
          ...(defaults.themeSettings || { accentColor: 'royal', compactMode: false }),
          ...(raw.themeSettings || {}),
        },
        maintenanceMode: {
          ...defaults.maintenanceMode,
          ...(raw.maintenanceMode || {}),
        },
        financeSettings: {
          ...defaults.financeSettings,
          ...(raw.financeSettings || {}),
        },
        registrationSettings: {
          ...defaults.registrationSettings,
          ...(raw.registrationSettings || {}),
        },
      });
    },
    () => {
      // Fallback to public API if client rules restrict read in a preview environment
      void fetchPublicPlatformSettings().then(onData);
    }
  );
}

// --- Staff & Shareable Invitations ---

interface StaffApiPayload {
  ok?: boolean;
  success?: boolean;
  staff?: StaffMemberRecord[];
  total?: number;
  limit?: number;
  offset?: number;
  page?: number;
  staffMembers?: StaffMemberRecord[];
  staffInvitations?: StaffInvitationRecord[];
  staffWorkplaces?: StaffWorkplaceRecord[];
  loginHistory?: StaffLoginHistoryEntry[];
  staffAuditLogs?: OperationalAuditLog[];
  data?: StaffApiPayload;
}

export async function adminFetchStaffData(
  user: User,
  options: {
    limit?: number;
    offset?: number;
    page?: number;
    status?: string;
    department?: string;
    search?: string;
  } = {}
) {
  const params = new URLSearchParams();
  if (options.limit !== undefined) params.set('limit', String(options.limit));
  if (options.offset !== undefined) params.set('offset', String(options.offset));
  if (options.page !== undefined) params.set('page', String(options.page));
  if (options.status) params.set('status', options.status);
  if (options.department) params.set('department', options.department);
  if (options.search) params.set('search', options.search);
  const qs = params.toString();
  const url = `/api/admin/staff${qs ? `?${qs}` : ''}`;

  const raw = await authedFetch<StaffApiPayload>(user, url);
  const res = raw?.data && typeof raw.data === 'object' ? raw.data : raw;
  const fallbackPerms: StaffPermissionAction[] = ['view'];
  const rawMembers = Array.isArray(res?.staffMembers)
    ? res.staffMembers
    : Array.isArray(res?.staff)
      ? res.staff
      : [];

  return {
    ok: Boolean(raw?.ok ?? raw?.success ?? true),
    total: typeof res?.total === 'number' ? res.total : rawMembers.length,
    staffMembers: rawMembers.map((m) => ({
      ...m,
      permissions: Array.isArray(m.permissions) ? m.permissions : fallbackPerms,
      additionalDepartments: Array.isArray(m.additionalDepartments) ? m.additionalDepartments : [],
    })),
    staffInvitations: Array.isArray(res?.staffInvitations)
      ? res.staffInvitations.map((inv) => ({
          ...inv,
          permissions: Array.isArray(inv.permissions) ? inv.permissions : fallbackPerms,
          additionalDepartments: Array.isArray(inv.additionalDepartments) ? inv.additionalDepartments : [],
        }))
      : [],
    staffWorkplaces: Array.isArray(res?.staffWorkplaces)
      ? res.staffWorkplaces.map((wp) => ({
          ...wp,
          permissions: Array.isArray(wp.permissions) ? wp.permissions : fallbackPerms,
          additionalDepartments: Array.isArray(wp.additionalDepartments) ? wp.additionalDepartments : [],
          enabledModules: Array.isArray(wp.enabledModules) ? wp.enabledModules : [],
        }))
      : [],
    loginHistory: Array.isArray(res?.loginHistory) ? res.loginHistory : [],
    staffAuditLogs: Array.isArray(res?.staffAuditLogs) ? res.staffAuditLogs : [],
  };
}

export function adminCreateStaffInvitation(
  user: User,
  payload: {
    staffEmail: string;
    staffName: string;
    staffPhone?: string;
    department: DepartmentId;
    additionalDepartments?: DepartmentId[];
    roleTitle: string;
    assignedRole?: string;
    staffCode?: string;
    notes?: string;
    permissions: StaffPermissionAction[];
    expiresInDays?: number;
    sendEmail?: boolean;
  }
) {
  return authedFetch<{
    ok: boolean;
    invitationId: string;
    workplaceId: string;
    staffRecordId: string;
    workplace: StaffWorkplaceRecord;
    shareablePath: string;
    emailSent: boolean;
    emailStatus?: string;
    emailLogId?: string;
    emailReason?: string;
  }>(user, '/api/admin/staff/invitations', {
    method: 'POST',
    body: payload,
  });
}

export interface VerifyInvitationResponse {
  valid: boolean;
  invitationId?: string;
  workplaceId?: string;
  status?: string;
  staffName?: string;
  staffEmail?: string;
  staffPhone?: string;
  department?: DepartmentId;
  departmentLabel?: string;
  roleTitle?: string;
  expiresAtMs?: number;
  error?: string;
}

export async function verifyStaffInvitationToken(
  token: string
): Promise<VerifyInvitationResponse> {
  const url = `/api/invitations/verify?token=${encodeURIComponent(token)}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const text = await res.text();
  if (contentType.includes('text/html') || text.trimStart().toLowerCase().startsWith('<!doctype')) {
    return {
      valid: false,
      error: `Unable to verify invitation link: unexpected HTML response (HTTP ${res.status}).`,
    };
  }
  let raw: Record<string, unknown> = {};
  try {
    raw = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    return {
      valid: false,
      error: `Unexpected non-JSON response from ${url}`,
    };
  }
  const data = (raw.data && typeof raw.data === 'object' ? raw.data : raw) as VerifyInvitationResponse;
  return {
    ...data,
    error: !res.ok || raw.error ? extractApiErrorMessage(raw, 'Unable to verify invitation link.') : undefined,
  };
}

export function claimStaffInvitation(
  user: User,
  payload: { token: string; displayName?: string; phone?: string }
) {
  return authedFetch<{ ok: boolean; status: string; workplaceId?: string }>(
    user,
    '/api/invitations/claim',
    {
      method: 'POST',
      body: payload,
    }
  );
}

export function adminUpdateStaffStatus(
  user: User,
  uid: string,
  payload: {
    action: 'activate' | 'suspend' | 'revoke' | 'reactivate' | 'update_permissions';
    department?: DepartmentId;
    additionalDepartments?: DepartmentId[];
    roleTitle?: string;
    permissions?: StaffPermissionAction[];
    reason?: string;
  }
) {
  return authedFetch<{ ok: boolean; uid: string; status: string; workplaceId?: string }>(
    user,
    `/api/admin/staff/${encodeURIComponent(uid)}/status`,
    { method: 'POST', body: payload }
  );
}

export function adminRevokeStaffSession(user: User, uid: string) {
  return authedFetch<{ ok: boolean; uid: string; sessionRevoked: boolean; revokedAtMs: number }>(
    user,
    `/api/admin/staff/${encodeURIComponent(uid)}/revoke-session`,
    { method: 'POST' }
  );
}

export function adminUpdateStaffWorkplace(
  user: User,
  workplaceId: string,
  payload: {
    department?: DepartmentId;
    additionalDepartments?: DepartmentId[];
    roleTitle?: string;
    assignedRole?: string;
    staffCode?: string;
    notes?: string;
    permissions?: StaffPermissionAction[];
  }
) {
  return authedFetch<{ ok: boolean; workplace: StaffWorkplaceRecord }>(
    user,
    `/api/admin/staff/workplaces/${encodeURIComponent(workplaceId)}`,
    { method: 'PATCH', body: payload }
  );
}

export function adminTransitionWorkplaceStatus(
  user: User,
  workplaceId: string,
  action: 'approve' | 'reject' | 'activate' | 'deactivate' | 'suspend' | 'reactivate',
  reason?: string
) {
  return authedFetch<{ ok: boolean; workplaceId: string; status: string }>(
    user,
    `/api/admin/staff/workplaces/${encodeURIComponent(workplaceId)}/status`,
    { method: 'POST', body: { action, reason } }
  );
}

export function adminDeletePendingWorkplace(user: User, workplaceId: string) {
  return authedFetch<{ ok: boolean; deletedWorkplaceId: string }>(
    user,
    `/api/admin/staff/workplaces/${encodeURIComponent(workplaceId)}`,
    { method: 'DELETE' }
  );
}

export function adminResendStaffInvitation(user: User, invitationId: string) {
  return authedFetch<{
    ok: boolean;
    emailSent: boolean;
    emailStatus?: string;
    emailLogId?: string;
    emailReason?: string;
    shareablePath: string;
  }>(user, `/api/admin/staff/invitations/${encodeURIComponent(invitationId)}/resend`, {
    method: 'POST',
  });
}

export function adminExtendStaffInvitation(
  user: User,
  invitationId: string,
  additionalDays = 7
) {
  return authedFetch<{ ok: boolean; expiresAtMs: number }>(
    user,
    `/api/admin/staff/invitations/${encodeURIComponent(invitationId)}/extend`,
    { method: 'POST', body: { additionalDays } }
  );
}

export function adminRevokeStaffInvitation(user: User, invitationId: string) {
  return authedFetch<{ ok: boolean }>(
    user,
    `/api/admin/staff/invitations/${encodeURIComponent(invitationId)}/revoke`,
    { method: 'POST' }
  );
}

export function subscribeAllStaffWorkplaces(
  onData: (rows: StaffWorkplaceRecord[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'staffWorkplaces'),
    (snap) => {
      const rows = snap.docs
        .map((d) => {
          const data = d.data() as Partial<StaffWorkplaceRecord>;
          return {
            id: d.id,
            ...data,
            permissions: Array.isArray(data.permissions) ? data.permissions : ['view'],
            additionalDepartments: Array.isArray(data.additionalDepartments)
              ? data.additionalDepartments
              : [],
            enabledModules: Array.isArray(data.enabledModules) ? data.enabledModules : [],
          } as StaffWorkplaceRecord;
        })
        .sort((a, b) => Number(b.updatedAtMs || b.createdAtMs || 0) - Number(a.updatedAtMs || a.createdAtMs || 0));
      onData(rows);
    },
    () => onData([])
  );
}

export function subscribeMyStaffProfile(
  uid: string,
  onData: (staff: StaffMemberRecord | null) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'staffMembers', uid),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const data = snap.data() as Partial<StaffMemberRecord>;
      onData({
        uid: snap.id,
        ...data,
        permissions: Array.isArray(data.permissions) ? data.permissions : ['view'],
        additionalDepartments: Array.isArray(data.additionalDepartments)
          ? data.additionalDepartments
          : [],
      } as StaffMemberRecord);
    },
    () => onData(null)
  );
}

export function subscribeAllStaffMembers(
  onData: (rows: StaffMemberRecord[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'staffMembers'),
    (snap) => {
      const rows = snap.docs
        .map((d) => {
          const data = d.data() as Partial<StaffMemberRecord>;
          return {
            uid: d.id,
            ...data,
            permissions: Array.isArray(data.permissions) ? data.permissions : ['view'],
            additionalDepartments: Array.isArray(data.additionalDepartments)
              ? data.additionalDepartments
              : [],
          } as StaffMemberRecord;
        })
        .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));
      onData(rows);
    },
    () => onData([])
  );
}

export function subscribeAllStaffInvitations(
  onData: (rows: StaffInvitationRecord[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'staffInvitations'),
    (snap) => {
      const rows = snap.docs
        .map((d) => {
          const data = d.data() as Partial<StaffInvitationRecord>;
          return {
            id: d.id,
            ...data,
            permissions: Array.isArray(data.permissions) ? data.permissions : ['view'],
            additionalDepartments: Array.isArray(data.additionalDepartments)
              ? data.additionalDepartments
              : [],
          } as StaffInvitationRecord;
        })
        .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));
      onData(rows);
    },
    () => onData([])
  );
}

export function subscribeStaffLoginHistory(
  onData: (rows: StaffLoginHistoryEntry[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'staffLoginHistory'),
    (snap) => {
      const rows = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as StaffLoginHistoryEntry)
        .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));
      onData(rows);
    },
    () => onData([])
  );
}

// --- Bids, Assignments, Moderation & Support/Disputes ---

export async function fetchControlBidsAssignments(user: User) {
  const res = await authedFetch<{
    ok: boolean;
    bids?: Bid[];
    assignments?: Assignment[];
    supportTickets?: SupportTicket[];
  }>(user, '/api/control/bids-assignments');
  return {
    ok: Boolean(res?.ok),
    bids: Array.isArray(res?.bids) ? res.bids : [],
    assignments: Array.isArray(res?.assignments) ? res.assignments : [],
    supportTickets: Array.isArray(res?.supportTickets) ? res.supportTickets : [],
  };
}

export function controlModerateTask(
  user: User,
  taskId: string,
  payload: { action: 'approve_open' | 'pause' | 'close' | 'flag'; note?: string }
) {
  return authedFetch<{ ok: boolean }>(
    user,
    `/api/control/tasks/${encodeURIComponent(taskId)}/moderate`,
    { method: 'POST', body: payload }
  );
}

export async function fetchDisputes(user: User) {
  const res = await authedFetch<{ ok: boolean; disputes?: DisputeRecord[] }>(user, '/api/disputes');
  return {
    ok: Boolean(res?.ok),
    disputes: Array.isArray(res?.disputes) ? res.disputes : [],
  };
}

export function submitDispute(
  user: User,
  payload: {
    category: DisputeRecord['category'];
    subject: string;
    description: string;
    taskId?: string;
    taskTitle?: string;
    assignmentId?: string;
    amountKes?: number;
  }
) {
  return authedFetch<{ ok: boolean; dispute: DisputeRecord }>(user, '/api/disputes', {
    method: 'POST',
    body: payload,
  });
}

export function controlResolveDispute(
  user: User,
  disputeId: string,
  payload: {
    status: 'under_review' | 'resolved' | 'escalated' | 'closed';
    resolutionNote: string;
  }
) {
  return authedFetch<{ ok: boolean }>(
    user,
    `/api/control/disputes/${encodeURIComponent(disputeId)}/resolve`,
    { method: 'POST', body: payload }
  );
}

export function controlResolveTicket(
  user: User,
  ticketId: string,
  payload: { status: 'open' | 'in_progress' | 'resolved'; resolutionNote: string }
) {
  return authedFetch<{ ok: boolean }>(
    user,
    `/api/control/tickets/${encodeURIComponent(ticketId)}/resolve`,
    { method: 'POST', body: payload }
  );
}

export function subscribeAllBidsAdmin(onData: (rows: Bid[]) => void): Unsubscribe {
  return onSnapshot(
    collection(db, 'bids'),
    (snap) => {
      onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Bid));
    },
    () => onData([])
  );
}

export function subscribeAllAssignmentsAdmin(
  onData: (rows: Assignment[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'assignments'),
    (snap) => {
      onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Assignment));
    },
    () => onData([])
  );
}

export function subscribeAllSupportTicketsAdmin(
  onData: (rows: SupportTicket[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'supportTickets'),
    (snap) => {
      onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SupportTicket));
    },
    () => onData([])
  );
}

export function subscribeAllDisputesAdmin(
  onData: (rows: DisputeRecord[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'disputes'),
    (snap) => {
      const rows = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as DisputeRecord)
        .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));
      onData(rows);
    },
    () => onData([])
  );
}

export function subscribeUserDisputes(
  uid: string,
  onData: (rows: DisputeRecord[]) => void
): Unsubscribe {
  const q = query(collection(db, 'disputes'), where('raisedByUid', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as DisputeRecord)
        .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));
      onData(rows);
    },
    () => onData([])
  );
}

// --- API Management, Connected Apps & Webhooks ---

export async function fetchApiManagementData(user: User) {
  const res = await authedFetch<{
    ok: boolean;
    connectedApps?: ConnectedAppRecord[];
    apiKeys?: ApiKeyRecord[];
    webhookEndpoints?: WebhookEndpointRecord[];
    apiRequestLogs?: ApiRequestLogRecord[];
    webhookLogs?: WebhookLogRecord[];
  }>(user, '/api/control/api-management');
  return {
    ok: Boolean(res?.ok),
    connectedApps: Array.isArray(res?.connectedApps)
      ? res.connectedApps.map((a) => ({ ...a, scopes: Array.isArray(a.scopes) ? a.scopes : [] }))
      : [],
    apiKeys: Array.isArray(res?.apiKeys)
      ? res.apiKeys.map((k) => ({ ...k, scopes: Array.isArray(k.scopes) ? k.scopes : [] }))
      : [],
    webhookEndpoints: Array.isArray(res?.webhookEndpoints)
      ? res.webhookEndpoints.map((w) => ({ ...w, events: Array.isArray(w.events) ? w.events : [] }))
      : [],
    apiRequestLogs: Array.isArray(res?.apiRequestLogs) ? res.apiRequestLogs : [],
    webhookLogs: Array.isArray(res?.webhookLogs) ? res.webhookLogs : [],
  };
}

export function createControlApiKey(
  user: User,
  payload: { name: string; scopes: string[]; rateLimitPerMinute: number }
) {
  return authedFetch<{ ok: boolean; id: string; keyPrefix: string; plaintextKey: string }>(
    user,
    '/api/control/api-keys',
    { method: 'POST', body: payload }
  );
}

export function actionControlApiKey(
  user: User,
  keyId: string,
  action: 'revoke' | 'rotate'
) {
  return authedFetch<{ ok: boolean; newId?: string; plaintextKey?: string }>(
    user,
    `/api/control/api-keys/${encodeURIComponent(keyId)}/action`,
    { method: 'POST', body: { action } }
  );
}

export function createControlConnectedApp(
  user: User,
  payload: {
    name: string;
    appUrl: string;
    environment: 'production' | 'staging' | 'partner';
    scopes: string[];
    description?: string;
  }
) {
  return authedFetch<{ ok: boolean; id: string }>(user, '/api/control/connected-apps', {
    method: 'POST',
    body: payload,
  });
}

export function updateControlConnectedApp(
  user: User,
  appId: string,
  status: 'active' | 'paused' | 'revoked'
) {
  return authedFetch<{ ok: boolean }>(
    user,
    `/api/control/connected-apps/${encodeURIComponent(appId)}`,
    { method: 'PATCH', body: { status } }
  );
}

export function createControlWebhook(
  user: User,
  payload: { name: string; targetUrl: string; events: string[] }
) {
  return authedFetch<{ ok: boolean; id: string; signingSecret: string }>(
    user,
    '/api/control/webhooks',
    { method: 'POST', body: payload }
  );
}

export function updateControlWebhook(
  user: User,
  webhookId: string,
  enabled: boolean
) {
  return authedFetch<{ ok: boolean }>(
    user,
    `/api/control/webhooks/${encodeURIComponent(webhookId)}`,
    { method: 'PATCH', body: { enabled } }
  );
}

export function subscribeConnectedAppsAdmin(
  onData: (rows: ConnectedAppRecord[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'connectedApps'),
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const data = d.data() as Partial<ConnectedAppRecord>;
          return {
            id: d.id,
            ...data,
            scopes: Array.isArray(data.scopes) ? data.scopes : [],
          } as ConnectedAppRecord;
        })
      );
    },
    () => onData([])
  );
}

export function subscribeApiKeysAdmin(onData: (rows: ApiKeyRecord[]) => void): Unsubscribe {
  return onSnapshot(
    collection(db, 'apiKeys'),
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const data = d.data() as Partial<ApiKeyRecord>;
          return {
            id: d.id,
            ...data,
            scopes: Array.isArray(data.scopes) ? data.scopes : [],
          } as ApiKeyRecord;
        })
      );
    },
    () => onData([])
  );
}

export function subscribeWebhookEndpointsAdmin(
  onData: (rows: WebhookEndpointRecord[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'webhookEndpoints'),
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const data = d.data() as Partial<WebhookEndpointRecord>;
          return {
            id: d.id,
            ...data,
            events: Array.isArray(data.events) ? data.events : [],
          } as WebhookEndpointRecord;
        })
      );
    },
    () => onData([])
  );
}

export function subscribeApiRequestLogsAdmin(
  onData: (rows: ApiRequestLogRecord[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'apiRequestLogs'),
    (snap) => {
      onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ApiRequestLogRecord));
    },
    () => onData([])
  );
}

export function subscribeWebhookLogsAdmin(
  onData: (rows: WebhookLogRecord[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'webhookLogs'),
    (snap) => {
      onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WebhookLogRecord));
    },
    () => onData([])
  );
}
