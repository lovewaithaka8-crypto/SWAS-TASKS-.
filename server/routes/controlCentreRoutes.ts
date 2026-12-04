import crypto from 'node:crypto';
import net from 'node:net';
import type { Express, Response } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { adminAuth, adminDb, checkAdminFirestoreHealth, isPermissionDeniedError } from '../lib/firebaseAdmin';
import { sendApiError, sendApiSuccess } from '../lib/apiResponse';
import {
  dispatchTemplatedEmail,
  getEmailIdentityConfig,
  readSmtpSettings,
} from '../lib/emailDispatch';
import { getLastSweepTelemetry } from '../cron/reviewEngine';
import { getAllProviderStatuses } from '../providers/index';
import {
  actorCanAccessDepartment,
  DEFAULT_SUPER_ADMIN_EMAIL,
  requireControlOrDepartment,
  requireRecentAuth,
  requireSuperAdminActor,
  requireVerifiedActor,
  resolveActorContext,
  VALID_DEPARTMENTS,
  type ControlRequest,
  type DepartmentId,
  type StaffPermissionAction,
} from '../lib/departments';
import { normalizeAndValidatePhone } from '../../shared/phone';

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

class ControlHttpError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function isServiceUnavailableError(err: unknown): boolean {
  const code = String((err as { code?: unknown })?.code || '').toLowerCase();
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    msg.includes('econnrefused') ||
    msg.includes('etimedout') ||
    msg.includes('service unavailable') ||
    msg.includes('network error')
  );
}

function handleControlError(
  res: Response,
  err: unknown,
  fallback: string,
  defaultStatus = 500
) {
  if (isPermissionDeniedError(err)) {
    sendApiError(
      res,
      503,
      'FIREBASE_ADMIN_IAM_REQUIRED',
      'Backend Firebase Admin SDK lacks Firestore permissions on swas-tasks-control-centre. Grant Cloud Datastore User (roles/datastore.user) to the runtime service account.',
      { detail: err instanceof Error ? err.message : String(err) }
    );
    return;
  }
  if (err instanceof ControlHttpError) {
    sendApiError(res, err.status, err.code, err.message);
    return;
  }
  if (isServiceUnavailableError(err)) {
    sendApiError(
      res,
      503,
      'SERVICE_UNAVAILABLE',
      err instanceof Error && err.message ? err.message : 'Backend service temporarily unavailable.'
    );
    return;
  }
  const msg = err instanceof Error && err.message ? err.message : fallback;
  const status = msg.toLowerCase().includes('not found') ? 404 : defaultStatus;
  const code =
    status === 404
      ? 'NOT_FOUND'
      : status >= 500
        ? 'INTERNAL_SERVER_ERROR'
        : 'REQUEST_FAILED';
  sendApiError(res, status, code, msg);
}

const VALID_ACTIONS = new Set<StaffPermissionAction>([
  'view',
  'create',
  'edit',
  'approve',
  'reject',
  'suspend',
  'revoke',
  'export',
  'manage',
]);

const DEPARTMENT_LABELS: Record<
  DepartmentId,
  { label: string; description: string; workplaceTitle: string; modules: string[] }
> = {
  user_management: {
    label: 'User Management',
    workplaceTitle: 'User Accounts & Security Workplace',
    description: 'Worker onboarding, account verification, approvals, and user security.',
    modules: ['users', 'support', 'logs'],
  },
  client_management: {
    label: 'Client Management',
    workplaceTitle: 'Client Operations & Enterprise Workplace',
    description: 'Client onboarding, business verification, and client support resolution.',
    modules: ['clients', 'support'],
  },
  task_monitoring: {
    label: 'Task Monitoring',
    workplaceTitle: 'Task Moderation & Sources Workplace',
    description: 'Task moderation, configurable categories, and GWENO HUB / partner imports.',
    modules: ['tasks', 'files'],
  },
  bids_assignments: {
    label: 'Bids & Assignments',
    workplaceTitle: 'Workforce Operations & 90-Min Review Workplace',
    description: 'Bids monitoring, active assignments, 90-minute review queue, and disputes.',
    modules: ['bids', 'support', 'files'],
  },
  finance_control: {
    label: 'Finance Control',
    workplaceTitle: 'SWAS Finance & Payouts Workplace',
    description: 'SWAS Finance wallets, transactions, withdrawals, institutions, and reconciliation.',
    modules: ['finance', 'institutions', 'reports'],
  },
  api_management: {
    label: 'API Management',
    workplaceTitle: 'API Keys & Integrations Workplace',
    description: 'Connected apps, scoped API keys, rate limits, and webhook endpoints.',
    modules: ['api', 'apps', 'health'],
  },
  activity_logs: {
    label: 'Activity Logs',
    workplaceTitle: 'Monitoring & Audit Records Workplace',
    description: 'Audit logs, security alerts, staff login history, and compliance exports.',
    modules: ['logs', 'reports', 'health'],
  },
  platform_settings: {
    label: 'Platform Settings',
    workplaceTitle: 'Platform Configuration & Governance Workplace',
    description: 'Site branding, commissions, maintenance mode, and governance policies.',
    modules: ['settings', 'communications', 'policies', 'health'],
  },
};

function computeEnabledModules(
  primary: DepartmentId,
  extras: DepartmentId[]
): string[] {
  const set = new Set<string>();
  const depts = [primary, ...extras];
  for (const d of depts) {
    const meta = DEPARTMENT_LABELS[d];
    if (meta) {
      meta.modules.forEach((m) => set.add(m));
    }
  }
  return Array.from(set);
}

const CLAIMABLE_INVITE_STATUSES = new Set(['INVITED', 'REGISTRATION_PENDING', 'PENDING']);

function timingSafeSecretEquals(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const resendInviteRateMap = new Map<string, number>();

function defaultPlatformSettingsPayload() {
  return {
    id: 'global',
    siteName: 'SWAS TASKS',
    tagline: 'Two-Sided Task Marketplace · Settled in Kenyan Shillings (KES)',
    logoUrl: '',
    backgroundUrl: '',
    officialEmail: 'swastaskorg@gmail.com',
    supportPhone: '+254 700 000 000',
    themeSettings: {
      accentColor: 'royal',
      compactMode: false,
    },
    maintenanceMode: {
      enabled: false,
      headline: 'Scheduled Platform Maintenance',
      message:
        'SWAS TASKS is performing a brief operational upgrade to ensure fast and reliable task settlement. Normal workspace access will resume shortly.',
      estimatedReturn: 'Less than 30 minutes',
    },
    financeSettings: {
      platformCommissionPercent: 10,
      minWithdrawalKes: 100,
      defaultCurrency: 'KES',
    },
    registrationSettings: {
      allowWorkerSignup: true,
      allowClientSignup: true,
      requireAdminApproval: true,
      allowTaskPosting: true,
    },
    updatedBy: 'system',
    updatedAtMs: 0,
  };
}

function isPrivateOrReservedHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !lower ||
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal'
  ) {
    return true;
  }
  const ipVer = net.isIP(lower);
  if (ipVer === 4) {
    const parts = lower.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  } else if (ipVer === 6) {
    if (lower === '::1' || lower === '::' || lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) {
      return true;
    }
  }
  return false;
}

function isValidHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    if (u.username || u.password) return false;
    if (isPrivateOrReservedHostname(u.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

const apiKeyRateBuckets = new Map<string, number[]>();

function checkApiRateLimit(keyId: string, limitPerMin: number): boolean {
  const now = Date.now();
  const windowStart = now - 60_000;
  const existing = (apiKeyRateBuckets.get(keyId) || []).filter((ts) => ts > windowStart);
  if (existing.length >= limitPerMin) {
    apiKeyRateBuckets.set(keyId, existing);
    return false;
  }
  existing.push(now);
  apiKeyRateBuckets.set(keyId, existing);
  return true;
}

async function dispatchSignedWebhooks(
  eventType: string,
  payload: Record<string, unknown>
): Promise<void> {
  try {
    const hooksSnap = await adminDb
      .collection('webhookEndpoints')
      .where('enabled', '==', true)
      .get();
    if (hooksSnap.empty) return;

    const bodyJson = JSON.stringify({
      event: eventType,
      timestamp: new Date().toISOString(),
      data: payload,
    });

    for (const hookDoc of hooksSnap.docs) {
      const hook = hookDoc.data() as Record<string, unknown>;
      const events = Array.isArray(hook.events) ? (hook.events as string[]) : [];
      if (events.length > 0 && !events.includes(eventType) && !events.includes('*')) {
        continue;
      }
      const targetUrl = String(hook.targetUrl || '').trim();
      if (!isValidHttpUrl(targetUrl)) continue;

      const sigKey = String(hook.signingSecretHash || hookDoc.id);
      const signature = crypto.createHmac('sha256', sigKey).update(bodyJson).digest('hex');

      let deliveryStatus: 'delivered' | 'failed' = 'failed';
      let statusCode = 0;
      let errorMessage = '';
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const resp = await fetch(targetUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-SWAS-Event': eventType,
            'X-SWAS-Signature': `sha256=${signature}`,
          },
          body: bodyJson,
          signal: controller.signal,
        });
        clearTimeout(timer);
        statusCode = resp.status;
        deliveryStatus = resp.ok ? 'delivered' : 'failed';
        if (!resp.ok) {
          errorMessage = `HTTP ${resp.status}`;
        }
      } catch (err) {
        errorMessage = err instanceof Error ? err.message : 'Webhook request failed';
      }

      await adminDb.collection('webhookLogs').doc(makeId('whl')).set({
        webhookId: hookDoc.id,
        webhookName: String(hook.name || 'Webhook'),
        eventType,
        status: deliveryStatus,
        ...(statusCode ? { statusCode } : {}),
        ...(errorMessage ? { errorMessage: errorMessage.slice(0, 300) } : {}),
        createdAtMs: Date.now(),
      });
    }
  } catch {
    // Best-effort webhook dispatch; never crash calling route
  }
}

export function registerControlCentreRoutes(app: Express) {
  // 0. Secure Operator / Super Admin Account Bootstrap & Organization Email Linking
  app.post('/api/admin/bootstrap-super-admin', async (req: ControlRequest, res: Response) => {
    try {
      const configuredSecret = (process.env.ADMIN_BOOTSTRAP_SECRET || '').trim();
      const providedSecret = String(req.headers['x-admin-bootstrap-secret'] || '').trim();
      const hasSecretAuth =
        Boolean(configuredSecret) && timingSafeSecretEquals(providedSecret, configuredSecret);

      let callerUid = 'bootstrap_operator';
      let callerEmail = 'bootstrap_operator';

      if (!hasSecretAuth) {
        const authHeader = req.headers.authorization || '';
        if (!authHeader.startsWith('Bearer ')) {
          res.status(403).json({
            ok: false,
            error:
              'Authorization denied. Requires valid ADMIN_BOOTSTRAP_SECRET header or an authenticated Super Admin with recent login.',
          });
          return;
        }
        const token = authHeader.slice(7).trim();
        let decoded;
        try {
          decoded = await adminAuth.verifyIdToken(token);
        } catch {
          res.status(401).json({ ok: false, error: 'Invalid Firebase ID token.' });
          return;
        }
        const actor = await resolveActorContext(decoded);
        if (!actor.isSuperAdmin || !actor.emailVerified) {
          res.status(403).json({ ok: false, error: 'Verified Super Admin privileges required.' });
          return;
        }
        const nowSec = Math.floor(Date.now() / 1000);
        if (typeof decoded.auth_time !== 'number' || nowSec - decoded.auth_time > 900) {
          res.status(403).json({
            ok: false,
            code: 'REAUTH_REQUIRED',
            error: 'Recent authentication (within 15 minutes) is required to link or verify a Super Admin account.',
          });
          return;
        }
        callerUid = actor.uid;
        callerEmail = actor.email;
      }

      const body = (req.body || {}) as {
        targetUid?: string;
        targetEmail?: string;
        displayName?: string;
        markEmailVerified?: boolean;
      };
      const targetEmail = String(body.targetEmail || DEFAULT_SUPER_ADMIN_EMAIL)
        .trim()
        .toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail) || targetEmail.length > 254) {
        res.status(400).json({ ok: false, error: 'Provide a valid organization Super Admin email.' });
        return;
      }

      const targetUidInput = String(body.targetUid || '').trim();
      let authUser = null;
      if (targetUidInput) {
        try {
          authUser = await adminAuth.getUser(targetUidInput);
        } catch {
          res.status(404).json({ ok: false, error: `Firebase Auth user UID "${targetUidInput}" not found.` });
          return;
        }
      } else {
        try {
          authUser = await adminAuth.getUserByEmail(targetEmail);
        } catch {
          res.status(404).json({
            ok: false,
            error: `No Firebase Auth account exists yet for ${targetEmail}. Create the user via Firebase Authentication / operator setup first (without duplicate accounts), then run bootstrap linking.`,
          });
          return;
        }
      }

      // Preserve existing UID: update email only when explicitly linking an existing UID
      const updatePayload: {
        email?: string;
        displayName?: string;
        emailVerified?: boolean;
      } = {};
      if ((authUser.email || '').toLowerCase() !== targetEmail) {
        updatePayload.email = targetEmail;
      }
      if (body.displayName && String(body.displayName).trim().length >= 2) {
        updatePayload.displayName = String(body.displayName).trim().slice(0, 80);
      }
      if (body.markEmailVerified === true || authUser.emailVerified) {
        updatePayload.emailVerified = true;
      }

      if (Object.keys(updatePayload).length > 0) {
        authUser = await adminAuth.updateUser(authUser.uid, updatePayload);
      }

      if (!authUser.emailVerified) {
        res.status(400).json({
          ok: false,
          error:
            'Super Admin email ownership is not verified yet. Complete Firebase email verification or authorize markEmailVerified=true via bootstrap secret.',
        });
        return;
      }

      await adminAuth.setCustomUserClaims(authUser.uid, {
        ...(authUser.customClaims || {}),
        superAdmin: true,
        role: 'super_admin',
      });

      const nowMs = Date.now();
      await adminDb.collection('admins').doc(authUser.uid).set(
        {
          uid: authUser.uid,
          email: targetEmail,
          displayName: authUser.displayName || body.displayName || 'SWAS TASKS Super Admin',
          role: 'super_admin',
          enabled: true,
          primary: targetEmail === DEFAULT_SUPER_ADMIN_EMAIL,
          emailVerified: true,
          linkedBy: callerUid,
          updatedAtMs: nowMs,
          createdAtMs: nowMs,
        },
        { merge: true }
      );

      const userRef = adminDb.collection('users').doc(authUser.uid);
      const userSnap = await userRef.get();
      if (userSnap.exists) {
        await userRef.set(
          {
            email: targetEmail,
            emailVerified: true,
            accountStatus: 'ACTIVE',
            statusReason: 'Verified Organization Super Administrator',
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }

      await Promise.all([
        adminDb.collection('auditLogs').doc(makeId('aud')).set({
          actorId: callerUid,
          actorEmail: callerEmail,
          action: 'bootstrap_super_admin',
          entityType: 'admin',
          entityId: authUser.uid,
          details: `Linked and verified Super Admin UID ${authUser.uid} with ${targetEmail}.`,
          createdAtMs: nowMs,
        }),
        adminDb.collection('securityEvents').doc(makeId('sec')).set({
          userId: authUser.uid,
          eventType: 'SUPER_ADMIN_LINKED',
          severity: 'warning',
          description: `Organization Super Admin identity verified & linked to ${targetEmail} (UID ${authUser.uid}).`,
          createdAtMs: nowMs,
        }),
      ]);

      void dispatchTemplatedEmail({
        templateId: 'security_alert',
        to: targetEmail,
        recipientUid: authUser.uid,
        recipientName: authUser.displayName || 'Super Administrator',
        surface: 'control_centre',
        eventType: 'super_admin_linked',
        actorId: callerUid,
        subject: '[SWAS TASKS CENTRAL CONTROL CENTRE] Super Admin Identity Verified',
        categoryLabel: 'Super Admin Security Notice',
        headline: 'Organization Super Admin Account Verified & Linked',
        introText:
          'Your Firebase Auth UID has been linked and verified as an authoritative Super Administrator for SWAS TASKS Central Control Centre.',
        details: [
          { label: 'Organization Email', value: targetEmail },
          { label: 'Preserved UID', value: authUser.uid },
          { label: 'Linked By', value: callerEmail },
        ],
        ctaLabel: 'Open Standard Login',
        ctaUrl: '/?page=login',
        securityWarning:
          'If you did not authorize this privilege update, inspect Firebase Authentication & admins records immediately.',
        relatedEntityType: 'admin',
        relatedEntityId: authUser.uid,
      });

      res.json({
        ok: true,
        uid: authUser.uid,
        email: targetEmail,
        emailVerified: true,
        isSuperAdmin: true,
      });
    } catch (err) {
      handleControlError(res, err, 'Failed to link Super Admin identity.');
    }
  });

  // 1. Unified UID + Role + Department Session Context
  app.get('/api/auth/session-context', async (req: ControlRequest, res: Response) => {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing Authorization Bearer token.' });
      return;
    }
    const token = authHeader.slice(7).trim();
    if (!token) {
      res.status(401).json({ error: 'Empty Authorization token.' });
      return;
    }

    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(token);
    } catch {
      res.status(401).json({ error: 'Invalid or expired Firebase ID token.' });
      return;
    }

    try {
      const actor = await resolveActorContext(decoded);

      const authorizedWorkspaces: Array<{
        id: 'control_centre' | 'department_workplace' | 'client' | 'worker';
        label: string;
        description: string;
        department?: DepartmentId;
      }> = [];

      if (actor.isSuperAdmin) {
        authorizedWorkspaces.push({
          id: 'control_centre',
          label: 'Central Control Centre',
          description: 'Private Super Administrator governance and platform operations console.',
        });
      }

      if (actor.staffProfile && actor.staffProfile.status === 'ACTIVE' && actor.emailVerified) {
        const deptInfo =
          DEPARTMENT_LABELS[actor.staffProfile.department] || DEPARTMENT_LABELS.user_management;
        authorizedWorkspaces.push({
          id: 'department_workplace',
          label: `${deptInfo.label} Workplace`,
          description: deptInfo.description,
          department: actor.staffProfile.department,
        });
      }

      const userRole =
        actor.userDoc?.role === 'client'
          ? 'client'
          : actor.userDoc?.role === 'worker'
            ? 'worker'
            : null;
      const accountStatus = actor.userDoc?.accountStatus
        ? (String(actor.userDoc.accountStatus) as
            | 'REGISTERED'
            | 'EMAIL_VERIFICATION_PENDING'
            | 'PENDING_ADMIN_APPROVAL'
            | 'ACTIVE'
            | 'RESTRICTED'
            | 'SUSPENDED'
            | 'REJECTED'
            | 'CLOSED')
        : null;

      const userRestricted =
        accountStatus === 'SUSPENDED' ||
        accountStatus === 'REJECTED' ||
        accountStatus === 'CLOSED';

      if (userRole && !userRestricted) {
        authorizedWorkspaces.push({
          id: userRole,
          label: userRole === 'client' ? 'Client Workspace' : 'Worker Workspace',
          description:
            userRole === 'client'
              ? 'Post tasks, evaluate bids, and approve completed work.'
              : 'Browse tasks, submit deliverables, and manage KES payouts.',
        });
      }

      let defaultWorkspace:
        | 'control_centre'
        | 'department_workplace'
        | 'client'
        | 'worker'
        | 'pending_staff'
        | 'restricted' = 'worker';
      let restrictionReason: string | undefined;

      if (actor.isSuperAdmin) {
        defaultWorkspace = 'control_centre';
      } else if (actor.staffProfile) {
        if (actor.staffProfile.status === 'ACTIVE') {
          defaultWorkspace = 'department_workplace';
        } else if (actor.staffProfile.status === 'PENDING_VERIFICATION') {
          defaultWorkspace = 'pending_staff';
        } else {
          defaultWorkspace = 'restricted';
          restrictionReason =
            actor.staffProfile.suspendedReason ||
            `Staff access status is ${actor.staffProfile.status}. Contact your Super Administrator.`;
        }
      } else if (userRestricted) {
        defaultWorkspace = 'restricted';
        restrictionReason = String(
          actor.userDoc?.suspendedReason ||
            actor.userDoc?.statusReason ||
            `Your account status is ${accountStatus}.`
        );
      } else if (userRole === 'client') {
        defaultWorkspace = 'client';
      } else {
        defaultWorkspace = 'worker';
      }

      res.json({
        authenticated: true,
        uid: actor.uid,
        email: actor.email,
        emailVerified: actor.emailVerified,
        isSuperAdmin: actor.isSuperAdmin,
        userRole,
        accountStatus,
        staffProfile: actor.staffProfile,
        authorizedWorkspaces,
        defaultWorkspace,
        ...(restrictionReason ? { restrictionReason } : {}),
        iamAvailable: actor.iamAvailable,
      });
    } catch (err) {
      handleControlError(res, err, 'Failed to resolve authenticated session context.');
    }
  });

  // 2. Record Authenticated Login Event
  app.post('/api/auth/record-login', requireVerifiedActor, async (req: ControlRequest, res: Response) => {
    try {
      const actor = req.actor!;
      if (!actor.iamAvailable) {
        res.json({ ok: true, skippedIam: true });
        return;
      }
      const nowMs = Date.now();
      const ua = String(req.headers['user-agent'] || '').slice(0, 240);
      const ipHint = String(req.headers['x-forwarded-for'] || req.ip || '')
        .split(',')[0]
        .trim()
        .slice(0, 64);

      if (actor.userDoc) {
        await adminDb.collection('users').doc(actor.uid).update({
          lastLoginAt: FieldValue.serverTimestamp(),
        });
      }

      if (actor.isSuperAdmin || actor.staffProfile?.status === 'ACTIVE') {
        if (actor.staffProfile) {
          await adminDb.collection('staffMembers').doc(actor.uid).update({
            lastLoginAtMs: nowMs,
            updatedAtMs: nowMs,
          });
        }
        await adminDb.collection('staffLoginHistory').doc(makeId('slg')).set({
          uid: actor.uid,
          email: actor.email,
          department: actor.isSuperAdmin
            ? 'super_admin'
            : actor.staffProfile?.department || 'general',
          portal: actor.isSuperAdmin ? 'control_centre' : 'department_workplace',
          ipHint,
          userAgent: ua,
          createdAtMs: nowMs,
        });
      }

      res.json({ ok: true });
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        res.json({ ok: true, skippedIam: true });
        return;
      }
      handleControlError(res, err, 'Unable to record login event.');
    }
  });

  // 3. Global Live Platform Settings (Public Read, Admin/Staff Read + Controlled Write)
  function mergePlatformSettingsPayload(
    data: Record<string, unknown> | undefined
  ): ReturnType<typeof defaultPlatformSettingsPayload> {
    const defaults = defaultPlatformSettingsPayload();
    if (!data) return defaults;
    return {
      ...defaults,
      ...data,
      id: 'global',
      themeSettings: {
        ...defaults.themeSettings,
        ...((data.themeSettings as Record<string, unknown>) || {}),
      },
      maintenanceMode: {
        ...defaults.maintenanceMode,
        ...((data.maintenanceMode as Record<string, unknown>) || {}),
      },
      financeSettings: {
        ...defaults.financeSettings,
        ...((data.financeSettings as Record<string, unknown>) || {}),
      },
      registrationSettings: {
        ...defaults.registrationSettings,
        ...((data.registrationSettings as Record<string, unknown>) || {}),
      },
    } as ReturnType<typeof defaultPlatformSettingsPayload>;
  }

  app.get(
    ['/api/public/platform-settings', '/api/v1/public/platform-settings'],
    async (_req, res: Response) => {
      const defaults = defaultPlatformSettingsPayload();
      try {
        const snap = await adminDb.collection('platformSettings').doc('global').get();
        const settings = mergePlatformSettingsPayload(
          snap.exists ? (snap.data() as Record<string, unknown>) : undefined
        );
        sendApiSuccess(res, { settings });
      } catch {
        sendApiSuccess(res, { settings: defaults });
      }
    }
  );

  app.get(
    ['/api/admin/platform-settings', '/api/v1/admin/platform-settings'],
    requireControlOrDepartment('platform_settings', 'view'),
    async (_req: ControlRequest, res: Response) => {
      try {
        const snap = await adminDb.collection('platformSettings').doc('global').get();
        const settings = mergePlatformSettingsPayload(
          snap.exists ? (snap.data() as Record<string, unknown>) : undefined
        );
        sendApiSuccess(
          res,
          { settings },
          { message: 'Platform settings retrieved successfully.' }
        );
      } catch (err) {
        handleControlError(res, err, 'Failed to read platform settings.', 500);
      }
    }
  );

  const handleSavePlatformSettings = async (req: ControlRequest, res: Response) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const existingSnap = await adminDb.collection('platformSettings').doc('global').get();
      const base = mergePlatformSettingsPayload(
        existingSnap.exists ? (existingSnap.data() as Record<string, unknown>) : undefined
      );
      const maint = (body.maintenanceMode || {}) as Record<string, unknown>;
      const fin = (body.financeSettings || {}) as Record<string, unknown>;
      const reg = (body.registrationSettings || {}) as Record<string, unknown>;
      const themeRaw = (body.themeSettings || {}) as Record<string, unknown>;

      const logoUrl = String(body.logoUrl ?? base.logoUrl ?? '').trim().slice(0, 500);
      if (logoUrl && !isValidHttpUrl(logoUrl) && !logoUrl.startsWith('/')) {
        sendApiError(
          res,
          400,
          'INVALID_LOGO_URL',
          'Logo URL must be a valid https:// URL or relative asset path.'
        );
        return;
      }
      const backgroundUrl = String(body.backgroundUrl ?? base.backgroundUrl ?? '')
        .trim()
        .slice(0, 500);
      if (backgroundUrl && !isValidHttpUrl(backgroundUrl) && !backgroundUrl.startsWith('/')) {
        sendApiError(
          res,
          400,
          'INVALID_BACKGROUND_URL',
          'Background URL must be a valid https:// URL or relative asset path.'
        );
        return;
      }

      const accentRaw = String(themeRaw.accentColor ?? base.themeSettings.accentColor ?? 'royal').trim();
      const accentColor =
        accentRaw === 'navy' || accentRaw === 'emerald' ? accentRaw : 'royal';

      const commission = Number(
        fin.platformCommissionPercent ?? base.financeSettings.platformCommissionPercent
      );
      const minWithdrawalKes = Number(
        fin.minWithdrawalKes ?? base.financeSettings.minWithdrawalKes
      );
      if (!Number.isFinite(commission) || commission < 0 || commission > 50) {
        sendApiError(
          res,
          400,
          'INVALID_COMMISSION_PERCENT',
          'Platform commission percentage must be between 0 and 50.'
        );
        return;
      }
      if (!Number.isFinite(minWithdrawalKes) || minWithdrawalKes < 10) {
        sendApiError(
          res,
          400,
          'INVALID_MIN_WITHDRAWAL',
          'Minimum withdrawal must be at least 10 KES.'
        );
        return;
      }

      const supportPhoneRaw = String(body.supportPhone ?? base.supportPhone ?? '').trim().slice(0, 40);
      const supportPhoneCheck = supportPhoneRaw
        ? normalizeAndValidatePhone(supportPhoneRaw, 'KE')
        : null;
      const supportPhone =
        supportPhoneCheck && supportPhoneCheck.valid ? supportPhoneCheck.e164 : supportPhoneRaw;

      const nowMs = Date.now();
      const nextSettings = {
        id: 'global',
        siteName:
          String(body.siteName ?? base.siteName).trim().slice(0, 60) || base.siteName,
        tagline: String(body.tagline ?? base.tagline).trim().slice(0, 160),
        logoUrl,
        backgroundUrl,
        officialEmail:
          String(body.officialEmail ?? base.officialEmail).trim().slice(0, 120) ||
          base.officialEmail,
        supportPhone,
        themeSettings: {
          accentColor,
          compactMode:
            themeRaw.compactMode !== undefined
              ? Boolean(themeRaw.compactMode)
              : Boolean(base.themeSettings.compactMode),
        },
        maintenanceMode: {
          enabled:
            maint.enabled !== undefined
              ? Boolean(maint.enabled)
              : Boolean(base.maintenanceMode.enabled),
          headline: String(maint.headline ?? base.maintenanceMode.headline)
            .trim()
            .slice(0, 140),
          message: String(maint.message ?? base.maintenanceMode.message)
            .trim()
            .slice(0, 600),
          estimatedReturn: String(
            maint.estimatedReturn ?? base.maintenanceMode.estimatedReturn
          )
            .trim()
            .slice(0, 80),
        },
        financeSettings: {
          platformCommissionPercent: Math.round(commission * 100) / 100,
          minWithdrawalKes: Math.round(minWithdrawalKes),
          defaultCurrency: String(fin.defaultCurrency ?? base.financeSettings.defaultCurrency ?? 'KES')
            .trim()
            .toUpperCase()
            .slice(0, 8),
        },
        registrationSettings: {
          allowWorkerSignup:
            reg.allowWorkerSignup !== undefined
              ? reg.allowWorkerSignup !== false
              : base.registrationSettings.allowWorkerSignup,
          allowClientSignup:
            reg.allowClientSignup !== undefined
              ? reg.allowClientSignup !== false
              : base.registrationSettings.allowClientSignup,
          requireAdminApproval:
            reg.requireAdminApproval !== undefined
              ? reg.requireAdminApproval !== false
              : base.registrationSettings.requireAdminApproval,
          allowTaskPosting:
            reg.allowTaskPosting !== undefined
              ? reg.allowTaskPosting !== false
              : base.registrationSettings.allowTaskPosting !== false,
        },
        updatedBy: req.actor!.uid,
        updatedAtMs: nowMs,
      };

      await adminDb.collection('platformSettings').doc('global').set(nextSettings);
      await adminDb.collection('auditLogs').doc(makeId('aud')).set({
        actorId: req.actor!.uid,
        actorEmail: req.actor!.email,
        action: 'update_platform_settings',
        entityType: 'platform_settings',
        entityId: 'global',
        details: `Updated platform settings (siteName="${nextSettings.siteName}", maintenance=${nextSettings.maintenanceMode.enabled}, commission=${nextSettings.financeSettings.platformCommissionPercent}%).`,
        createdAtMs: nowMs,
      });

      sendApiSuccess(
        res,
        { settings: nextSettings },
        { message: 'Platform settings saved successfully.' }
      );
    } catch (err) {
      handleControlError(res, err, 'Failed to update platform settings.', 500);
    }
  };

  app.put(
    ['/api/admin/platform-settings', '/api/v1/admin/platform-settings'],
    requireControlOrDepartment('platform_settings', 'edit'),
    handleSavePlatformSettings
  );
  app.patch(
    ['/api/admin/platform-settings', '/api/v1/admin/platform-settings'],
    requireControlOrDepartment('platform_settings', 'edit'),
    handleSavePlatformSettings
  );

  // Authenticated Admin / Staff Profile Endpoint (supports /api/admin/me & /api/v1/admin/me)
  app.get(['/api/admin/me', '/api/v1/admin/me'], requireVerifiedActor, async (req: ControlRequest, res: Response) => {
    try {
      const actor = req.actor;
      if (!actor || (!actor.isSuperAdmin && !actor.staffProfile)) {
        sendApiError(
          res,
          403,
          'ADMIN_OR_STAFF_REQUIRED',
          'Super Administrator or authorized staff access is required.'
        );
        return;
      }

      sendApiSuccess(
        res,
        {
          uid: actor.uid,
          email: actor.email,
          emailVerified: actor.emailVerified,
          isSuperAdmin: actor.isSuperAdmin,
          role: actor.isSuperAdmin ? 'super_admin' : 'staff',
          staffProfile: actor.staffProfile,
        },
        { message: 'Administrative actor profile resolved.' }
      );
    } catch (err) {
      handleControlError(res, err, 'Failed to resolve authenticated admin profile.', 500);
    }
  });

  // 4. Staff Management, Pre-Provisioned Workplaces & Shareable Invitations (Super Admin)
  app.get(
    ['/api/admin/staff', '/api/v1/admin/staff'],
    requireSuperAdminActor,
    async (req: ControlRequest, res: Response) => {
      try {
        const rawLimit = req.query.limit;
        const rawOffset = req.query.offset;
        const rawPage = req.query.page;

        let limit = 500;
        if (rawLimit !== undefined && String(rawLimit).trim() !== '') {
          const parsedLimit = Number(rawLimit);
          if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 500) {
            sendApiError(
              res,
              400,
              'INVALID_PAGINATION_PARAMS',
              'Query parameter "limit" must be an integer between 1 and 500.'
            );
            return;
          }
          limit = parsedLimit;
        }

        let offset = 0;
        if (rawOffset !== undefined && String(rawOffset).trim() !== '') {
          const parsedOffset = Number(rawOffset);
          if (!Number.isInteger(parsedOffset) || parsedOffset < 0) {
            sendApiError(
              res,
              400,
              'INVALID_PAGINATION_PARAMS',
              'Query parameter "offset" must be a non-negative integer.'
            );
            return;
          }
          offset = parsedOffset;
        }

        let page = 1;
        if (rawPage !== undefined && String(rawPage).trim() !== '') {
          const parsedPage = Number(rawPage);
          if (!Number.isInteger(parsedPage) || parsedPage < 1) {
            sendApiError(
              res,
              400,
              'INVALID_PAGINATION_PARAMS',
              'Query parameter "page" must be a positive integer.'
            );
            return;
          }
          page = parsedPage;
          if (rawOffset === undefined || String(rawOffset).trim() === '') {
            offset = (page - 1) * limit;
          }
        } else if (offset > 0) {
          page = Math.floor(offset / limit) + 1;
        }

        const statusFilter = String(req.query.status || '').trim().toUpperCase();
        const departmentFilter = String(req.query.department || '').trim().toLowerCase();
        const searchFilter = String(req.query.search || '').trim().toLowerCase();

        const nowMs = Date.now();
        const [membersSnap, invitesSnap, workplacesSnap, historySnap, auditSnap] = await Promise.all([
          adminDb.collection('staffMembers').get(),
          adminDb.collection('staffInvitations').get(),
          adminDb.collection('staffWorkplaces').get(),
          adminDb.collection('staffLoginHistory').get(),
          adminDb.collection('auditLogs').get(),
        ]);

        const allStaffMembers: Array<Record<string, unknown>> = membersSnap.docs
          .map((d): Record<string, unknown> => ({ uid: d.id, ...(d.data() as Record<string, unknown>) }))
          .sort(
            (a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0)
          );

        const filteredStaffMembers = allStaffMembers.filter((member) => {
          if (statusFilter && String(member.status || '').toUpperCase() !== statusFilter) {
            return false;
          }
          if (departmentFilter) {
            const primaryDept = String(member.department || '').toLowerCase();
            const extraDepts = Array.isArray(member.additionalDepartments)
              ? member.additionalDepartments.map((d: unknown) => String(d).toLowerCase())
              : [];
            if (primaryDept !== departmentFilter && !extraDepts.includes(departmentFilter)) {
              return false;
            }
          }
          if (searchFilter) {
            const haystack = [
              member.uid,
              member.email,
              member.displayName,
              member.roleTitle,
              member.staffCode,
              member.department,
              member.workplaceId,
            ]
              .map((v) => String(v || '').toLowerCase())
              .join(' ');
            if (!haystack.includes(searchFilter)) {
              return false;
            }
          }
          return true;
        });

        const total = filteredStaffMembers.length;
        const pagedStaffMembers = filteredStaffMembers.slice(offset, offset + limit);

        const staffInvitations = invitesSnap.docs
          .map((d) => {
            const data = d.data() as Record<string, unknown>;
            const { tokenHash: _omit, ...safe } = data;
            const rawStatus = String(data.status || 'INVITED');
            const isExpired = Number(data.expiresAtMs || 0) > 0 && Number(data.expiresAtMs || 0) < nowMs;
            const effectiveStatus =
              CLAIMABLE_INVITE_STATUSES.has(rawStatus) && isExpired ? 'EXPIRED' : rawStatus;
            return {
              id: d.id,
              ...safe,
              status: effectiveStatus,
              shareablePath:
                CLAIMABLE_INVITE_STATUSES.has(effectiveStatus) ? data.shareablePath || '' : '',
            };
          })
          .sort((a: Record<string, unknown>, b: Record<string, unknown>) =>
            Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0)
          );

        const staffWorkplaces = workplacesSnap.docs
          .map((d) => {
            const data = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              ...data,
            };
          })
          .sort((a: Record<string, unknown>, b: Record<string, unknown>) =>
            Number(b.updatedAtMs || b.createdAtMs || 0) - Number(a.updatedAtMs || a.createdAtMs || 0)
          );

        const loginHistory = historySnap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a: Record<string, unknown>, b: Record<string, unknown>) =>
            Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0)
          )
          .slice(0, 150);

        const staffAuditLogs = auditSnap.docs
          .map((d) => ({ id: d.id, ...d.data() }) as Record<string, unknown>)
          .filter((a) =>
            ['staff_invitation', 'staff_member', 'staff_workplace'].includes(
              String(a.entityType || '')
            )
          )
          .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0))
          .slice(0, 120);

        sendApiSuccess(
          res,
          {
            staff: pagedStaffMembers,
            total,
            limit,
            offset,
            page,
            staffMembers: pagedStaffMembers,
            staffInvitations,
            staffWorkplaces,
            loginHistory,
            staffAuditLogs,
          },
          { message: 'Staff records retrieved successfully.' }
        );
      } catch (err) {
        handleControlError(res, err, 'Failed to load staff records.', 500);
      }
    }
  );

  const handleCreateStaffInvitation = async (req: ControlRequest, res: Response) => {
    try {
      const body = (req.body || {}) as {
        staffEmail?: string;
        staffName?: string;
        staffPhone?: string;
        department?: DepartmentId;
        additionalDepartments?: DepartmentId[];
        roleTitle?: string;
        assignedRole?: string;
        staffCode?: string;
        notes?: string;
        permissions?: StaffPermissionAction[];
        expiresInDays?: number;
        sendEmail?: boolean;
      };

      const staffEmail = String(body.staffEmail || '').trim().toLowerCase();
      const staffName = String(body.staffName || '').trim().slice(0, 80);
      const rawStaffPhone = String(body.staffPhone || '').trim().slice(0, 24);
      let staffPhone = '';
      if (rawStaffPhone) {
        const phoneCheck = normalizeAndValidatePhone(rawStaffPhone, 'KE');
        if (!phoneCheck.valid) {
          sendApiError(
            res,
            400,
            'INVALID_PHONE_NUMBER',
            phoneCheck.error || 'Provide a valid phone number or leave it blank.'
          );
          return;
        }
        staffPhone = phoneCheck.e164;
      }

      const department = String(body.department || '').trim() as DepartmentId;
      const roleTitle = String(body.roleTitle || '').trim().slice(0, 80);
      const assignedRole = String(body.assignedRole || roleTitle || 'Department Staff')
        .trim()
        .slice(0, 80);
      const staffCode = String(body.staffCode || '').trim().slice(0, 40);
      const notes = String(body.notes || '').trim().slice(0, 400);

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(staffEmail) || staffEmail.length > 254) {
        sendApiError(res, 400, 'INVALID_EMAIL', 'Provide a valid staff email address.');
        return;
      }
      if (staffName.length < 2) {
        sendApiError(
          res,
          400,
          'INVALID_STAFF_NAME',
          'Staff full name must be at least 2 characters.'
        );
        return;
      }
      if (!VALID_DEPARTMENTS.has(department)) {
        sendApiError(
          res,
          400,
          'INVALID_DEPARTMENT',
          'Select a valid department for this staff invitation.'
        );
        return;
      }
      if (roleTitle.length < 2) {
        sendApiError(res, 400, 'INVALID_ROLE_TITLE', 'Specify the staff role title.');
        return;
      }

        const additionalDepartments = Array.isArray(body.additionalDepartments)
          ? Array.from(
              new Set(
                body.additionalDepartments.filter(
                  (d): d is DepartmentId => VALID_DEPARTMENTS.has(d) && d !== department
                )
              )
            )
          : [];

        const permissions = Array.isArray(body.permissions)
          ? Array.from(
              new Set(
                body.permissions.filter((p): p is StaffPermissionAction => VALID_ACTIONS.has(p))
              )
            )
          : (['view'] as StaffPermissionAction[]);
        if (!permissions.includes('view')) {
          permissions.unshift('view');
        }

        const expiresInDays = Math.max(1, Math.min(30, Number(body.expiresInDays || 7)));
        const nowMs = Date.now();
        const expiresAtMs = nowMs + expiresInDays * 24 * 60 * 60 * 1000;

        // Prevent duplicate invitations/workplaces for the same email
        const [existingInvitesSnap, existingWorkplacesSnap] = await Promise.all([
          adminDb.collection('staffInvitations').where('staffEmail', '==', staffEmail).get(),
          adminDb.collection('staffWorkplaces').where('staffEmail', '==', staffEmail).get(),
        ]);

        const activeInviteConflict = existingInvitesSnap.docs.find((d) => {
          const data = d.data() || {};
          const st = String(data.status || '');
          const exp = Number(data.expiresAtMs || 0);
          return (
            (CLAIMABLE_INVITE_STATUSES.has(st) && (exp === 0 || exp > nowMs)) ||
            st === 'ACCOUNT_PENDING_VERIFICATION' ||
            st === 'CLAIMED_PENDING_APPROVAL'
          );
        });
        const activeWorkplaceConflict = existingWorkplacesSnap.docs.find((d) => {
          const st = String(d.data()?.status || '');
          return ['INVITED', 'WORKPLACE_PENDING_ACTIVATION', 'ACTIVE'].includes(st);
        });

        if (activeInviteConflict || activeWorkplaceConflict) {
          res.status(409).json({
            ok: false,
            code: 'DUPLICATE_STAFF_WORKPLACE',
            error:
              'An active staff invitation or provisioned workplace already exists for this email address. Edit, resend, or revoke the existing workplace instead.',
          });
          return;
        }

        // Reuse existing Auth UID if this email already has a Firebase Auth user (never create duplicates)
        let existingAuthUid: string | null = null;
        try {
          const existingAuth = await adminAuth.getUserByEmail(staffEmail);
          existingAuthUid = existingAuth.uid;
        } catch {
          existingAuthUid = null;
        }

        const rawToken = crypto.randomBytes(24).toString('hex');
        const tokenHash = sha256(rawToken);
        const invitationId = makeId('inv');
        const workplaceId = makeId('wp');
        const staffRecordId = existingAuthUid || `pending_${invitationId}`;
        const shareablePath = `/?invite=${rawToken}`;
        const enabledModules = computeEnabledModules(department, additionalDepartments);
        const deptMeta = DEPARTMENT_LABELS[department];

        const workplacePayload = {
          id: workplaceId,
          invitationId,
          staffRecordId,
          linkedUid: existingAuthUid,
          occupied: Boolean(existingAuthUid),
          staffEmail,
          staffName,
          ...(staffPhone ? { staffPhone } : {}),
          ...(staffCode ? { staffCode } : {}),
          department,
          departmentLabel: deptMeta.label,
          workplaceTitle: deptMeta.workplaceTitle,
          additionalDepartments,
          roleTitle,
          assignedRole,
          permissions,
          enabledModules,
          status: 'INVITED',
          notes,
          expiresAtMs,
          createdBy: req.actor!.uid,
          createdByEmail: req.actor!.email,
          activatedBy: null,
          activatedAtMs: null,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        };

        await adminDb.runTransaction(async (tx) => {
          const invRef = adminDb.collection('staffInvitations').doc(invitationId);
          const wpRef = adminDb.collection('staffWorkplaces').doc(workplaceId);
          const staffRef = adminDb.collection('staffMembers').doc(staffRecordId);

          const existingStaffSnap = await tx.get(staffRef);
          if (existingStaffSnap.exists) {
            const st = String(existingStaffSnap.data()?.status || '');
            if (st === 'ACTIVE') {
              throw new Error('This email already belongs to an active staff member.');
            }
          }

          tx.set(invRef, {
            tokenHash,
            workplaceId,
            staffRecordId,
            staffEmail,
            staffName,
            ...(staffPhone ? { staffPhone } : {}),
            ...(staffCode ? { staffCode } : {}),
            department,
            additionalDepartments,
            roleTitle,
            assignedRole,
            permissions,
            status: 'INVITED',
            invitedBy: req.actor!.uid,
            invitedByEmail: req.actor!.email,
            shareablePath,
            expiresAtMs,
            createdAtMs: nowMs,
            updatedAtMs: nowMs,
          });

          tx.set(wpRef, workplacePayload);

          tx.set(
            staffRef,
            {
              uid: staffRecordId,
              email: staffEmail,
              displayName: staffName,
              ...(staffPhone ? { phone: staffPhone } : {}),
              ...(staffCode ? { staffCode } : {}),
              department,
              additionalDepartments,
              roleTitle,
              permissions,
              status: existingAuthUid ? 'PENDING_VERIFICATION' : 'INVITED',
              invitationId,
              workplaceId,
              createdAtMs: nowMs,
              updatedAtMs: nowMs,
            },
            { merge: true }
          );

          tx.set(adminDb.collection('auditLogs').doc(makeId('aud')), {
            actorId: req.actor!.uid,
            actorEmail: req.actor!.email,
            action: 'provision_staff_workplace_and_invite',
            entityType: 'staff_workplace',
            entityId: workplaceId,
            details: `Immediately provisioned ${deptMeta.workplaceTitle} (${workplaceId}) and invitation ${invitationId} for ${staffEmail} (${roleTitle}).`,
            createdAtMs: nowMs,
          });
        });

        let emailResult: { sent: boolean; reason?: string; logId?: string; status?: string } = {
          sent: false,
          reason: 'skipped',
        };
        if (body.sendEmail !== false) {
          const originHeader = String(req.headers.origin || '').trim();
          const identity = getEmailIdentityConfig(originHeader);
          const fullInviteUrl = `${identity.appUrl}${shareablePath}`;
          const outcome = await dispatchTemplatedEmail({
            templateId: 'staff_invitation',
            to: staffEmail,
            recipientUid: existingAuthUid || undefined,
            recipientName: staffName,
            surface: 'control_centre',
            eventType: 'staff_invitation_created',
            actorId: req.actor!.uid,
            originHint: originHeader,
            subject: `[SWAS TASKS] Staff Invitation — ${deptMeta.label}`,
            categoryLabel: 'Official Staff Invitation',
            headline: `Join SWAS TASKS: ${deptMeta.workplaceTitle}`,
            introText: `You have been invited to join SWAS TASKS as "${roleTitle}" in ${deptMeta.label}. Your department workplace (${workplaceId}) has been pre-provisioned and awaits registration.`,
            details: [
              { label: 'Invited Email', value: staffEmail },
              { label: 'Department', value: deptMeta.label },
              { label: 'Role Title', value: roleTitle },
              { label: 'Workplace ID', value: workplaceId },
              { label: 'Expires', value: new Date(expiresAtMs).toUTCString() },
            ],
            ctaLabel: 'Accept Invitation & Register',
            ctaUrl: fullInviteUrl,
            securityWarning:
              'This invitation is locked to your email address. After registration & email verification, your workplace will enter verification until activated by the Super Administrator.',
            dedupeKey: `invite_created:${invitationId}`,
            relatedEntityType: 'staff_workplace',
            relatedEntityId: workplaceId,
          });
          emailResult = {
            sent: outcome.sent,
            reason: outcome.error || outcome.skippedReason,
            logId: outcome.logId,
            status: outcome.status,
          };
        }

        sendApiSuccess(
          res,
          {
            invitationId,
            workplaceId,
            staffRecordId,
            workplace: workplacePayload,
            shareablePath,
            emailSent: emailResult.sent,
            emailStatus: emailResult.status,
            emailLogId: emailResult.logId,
            emailReason: emailResult.reason,
          },
          { message: 'Staff workplace provisioned and invitation created.' }
        );
      } catch (err) {
        handleControlError(res, err, 'Failed to create staff invitation and workplace.', 500);
      }
  };

  app.post(
    [
      '/api/admin/staff/invitations',
      '/api/v1/admin/staff/invitations',
      '/api/admin/invitations',
      '/api/v1/admin/invitations',
    ],
    requireSuperAdminActor,
    handleCreateStaffInvitation
  );

  app.get(
    ['/api/admin/invitations', '/api/v1/admin/invitations'],
    requireSuperAdminActor,
    async (_req: ControlRequest, res: Response) => {
      try {
        const nowMs = Date.now();
        const invitesSnap = await adminDb.collection('staffInvitations').get();
        const invitations = invitesSnap.docs
          .map((d) => {
            const data = d.data() as Record<string, unknown>;
            const { tokenHash: _omit, ...safe } = data;
            const rawStatus = String(data.status || 'INVITED');
            const isExpired =
              Number(data.expiresAtMs || 0) > 0 && Number(data.expiresAtMs || 0) < nowMs;
            const effectiveStatus =
              CLAIMABLE_INVITE_STATUSES.has(rawStatus) && isExpired ? 'EXPIRED' : rawStatus;
            return {
              id: d.id,
              ...safe,
              status: effectiveStatus,
              shareablePath: CLAIMABLE_INVITE_STATUSES.has(effectiveStatus)
                ? data.shareablePath || ''
                : '',
            };
          })
          .sort(
            (a: Record<string, unknown>, b: Record<string, unknown>) =>
              Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0)
          );
        sendApiSuccess(
          res,
          {
            invitations,
            staffInvitations: invitations,
            total: invitations.length,
          },
          { message: 'Staff invitations retrieved successfully.' }
        );
      } catch (err) {
        handleControlError(res, err, 'Failed to load staff invitations.', 500);
      }
    }
  );

  // Public verification of an invite token (non-secret metadata only)
  app.get('/api/invitations/verify', async (req, res: Response) => {
    const token = String(req.query.token || '').trim();
    if (!token || token.length < 16 || token.length > 128) {
      res.status(400).json({ valid: false, error: 'Invalid staff invitation token.' });
      return;
    }

    try {
      const tokenHash = sha256(token);
      const snap = await adminDb
        .collection('staffInvitations')
        .where('tokenHash', '==', tokenHash)
        .limit(1)
        .get();

      if (snap.empty) {
        res.status(404).json({ valid: false, error: 'Staff invitation link not found or invalid.' });
        return;
      }

      const docSnap = snap.docs[0];
      const inv = docSnap.data() as Record<string, unknown>;
      const status = String(inv.status || 'INVITED');
      const expiresAtMs = Number(inv.expiresAtMs || 0);
      const isExpired = expiresAtMs > 0 && expiresAtMs < Date.now();

      if (!CLAIMABLE_INVITE_STATUSES.has(status) || isExpired) {
        res.json({
          valid: false,
          status: isExpired && CLAIMABLE_INVITE_STATUSES.has(status) ? 'EXPIRED' : status,
          error:
            isExpired
              ? 'This staff invitation link has expired. Request a fresh invitation from the Super Administrator.'
              : `This invitation has status "${status}" and can no longer be claimed.`,
        });
        return;
      }

      const dept = String(inv.department || 'user_management') as DepartmentId;
      res.json({
        valid: true,
        invitationId: docSnap.id,
        workplaceId: String(inv.workplaceId || ''),
        status,
        staffName: String(inv.staffName || ''),
        staffEmail: String(inv.staffEmail || ''),
        ...(inv.staffPhone ? { staffPhone: String(inv.staffPhone) } : {}),
        department: dept,
        departmentLabel: DEPARTMENT_LABELS[dept]?.label || dept,
        roleTitle: String(inv.roleTitle || 'Staff Officer'),
        expiresAtMs,
      });
    } catch (err) {
      handleControlError(res, err, 'Unable to verify staff invitation.');
    }
  });

  // Claim a verified staff invitation (links UID to pre-provisioned workplace without duplicates)
  app.post('/api/invitations/claim', requireVerifiedActor, async (req: ControlRequest, res: Response) => {
    try {
      const body = (req.body || {}) as {
        token?: string;
        displayName?: string;
        phone?: string;
      };
      const token = String(body.token || '').trim();
      const displayName = String(body.displayName || '').trim().slice(0, 80);
      const rawPhone = String(body.phone || '').trim().slice(0, 24);
      let phone = '';
      if (rawPhone) {
        const phoneCheck = normalizeAndValidatePhone(rawPhone, 'KE');
        if (!phoneCheck.valid) {
          sendApiError(
            res,
            400,
            'INVALID_PHONE_NUMBER',
            phoneCheck.error || 'Enter a valid international or Kenyan phone number.'
          );
          return;
        }
        phone = phoneCheck.e164;
      }
      if (!token || token.length < 16) {
        sendApiError(res, 400, 'INVALID_INVITATION_TOKEN', 'Valid staff invitation token is required.');
        return;
      }

      const tokenHash = sha256(token);
      const snap = await adminDb
        .collection('staffInvitations')
        .where('tokenHash', '==', tokenHash)
        .limit(1)
        .get();
      if (snap.empty) {
        res.status(404).json({ error: 'Staff invitation was not found.' });
        return;
      }

      const invDoc = snap.docs[0];
      const invId = invDoc.id;
      const uid = req.actor!.uid;
      const actorEmail = req.actor!.email;
      const nowMs = Date.now();
      let claimedWorkplaceId = '';
      let claimedDept: DepartmentId = 'user_management';
      let claimedStaffName = 'SWAS Staff';
      let claimedRoleTitle = 'Staff Officer';

      await adminDb.runTransaction(async (tx) => {
        const freshInvSnap = await tx.get(invDoc.ref);
        if (!freshInvSnap.exists) throw new Error('Invitation missing.');
        const inv = freshInvSnap.data()!;
        const invStatus = String(inv.status || '');
        if (!CLAIMABLE_INVITE_STATUSES.has(invStatus)) {
          throw new Error(`Invitation cannot be claimed (status: ${invStatus}).`);
        }
        if (Number(inv.expiresAtMs || 0) < nowMs) {
          throw new Error('This invitation link has expired.');
        }

        const invitedEmail = String(inv.staffEmail || '').trim().toLowerCase();
        if (invitedEmail !== actorEmail) {
          throw new Error(
            `Email mismatch: this invitation is strictly issued for ${invitedEmail}, but you are signed in as ${actorEmail}.`
          );
        }

        claimedDept = String(inv.department) as DepartmentId;
        claimedStaffName =
          displayName.length >= 2 ? displayName : String(inv.staffName || 'SWAS Staff');
        const claimedPhone = phone || String(inv.staffPhone || '').trim().slice(0, 24);
        claimedRoleTitle = String(inv.roleTitle || 'Staff Officer');
        claimedWorkplaceId = String(inv.workplaceId || '');
        const pendingStaffDocId = String(inv.staffRecordId || `pending_${invId}`);

        const pendingRef = adminDb.collection('staffMembers').doc(pendingStaffDocId);
        const uidStaffRef = adminDb.collection('staffMembers').doc(uid);
        const pendingSnap =
          pendingStaffDocId !== uid ? await tx.get(pendingRef) : null;
        const createdAtOrig =
          pendingSnap?.exists && pendingSnap.data()?.createdAtMs
            ? Number(pendingSnap.data()?.createdAtMs)
            : Number(inv.createdAtMs || nowMs);

        tx.set(
          uidStaffRef,
          {
            uid,
            email: actorEmail,
            displayName: claimedStaffName,
            phone: claimedPhone,
            department: claimedDept,
            additionalDepartments: Array.isArray(inv.additionalDepartments)
              ? inv.additionalDepartments
              : [],
            roleTitle: claimedRoleTitle,
            ...(inv.staffCode ? { staffCode: String(inv.staffCode) } : {}),
            permissions: Array.isArray(inv.permissions) ? inv.permissions : ['view'],
            status: 'PENDING_VERIFICATION',
            invitationId: invId,
            ...(claimedWorkplaceId ? { workplaceId: claimedWorkplaceId } : {}),
            createdAtMs: createdAtOrig,
            updatedAtMs: nowMs,
          },
          { merge: true }
        );

        // Clean up temporary pending stub so no duplicate staffMembers docs exist
        if (pendingStaffDocId !== uid && pendingSnap?.exists) {
          tx.delete(pendingRef);
        }

        if (claimedWorkplaceId) {
          const wpRef = adminDb.collection('staffWorkplaces').doc(claimedWorkplaceId);
          tx.set(
            wpRef,
            {
              linkedUid: uid,
              staffRecordId: uid,
              staffName: claimedStaffName,
              ...(claimedPhone ? { staffPhone: claimedPhone } : {}),
              occupied: true,
              status: 'WORKPLACE_PENDING_ACTIVATION',
              claimedAtMs: nowMs,
              updatedAtMs: nowMs,
            },
            { merge: true }
          );
        }

        tx.update(invDoc.ref, {
          status: 'ACCOUNT_PENDING_VERIFICATION',
          claimedByUid: uid,
          staffRecordId: uid,
          shareablePath: '',
          updatedAtMs: nowMs,
        });

        tx.set(adminDb.collection('auditLogs').doc(makeId('aud')), {
          actorId: uid,
          actorEmail,
          action: 'claim_staff_invitation',
          entityType: 'staff_workplace',
          entityId: claimedWorkplaceId || uid,
          details: `Staff candidate ${actorEmail} claimed invitation ${invId} and linked UID ${uid} to workplace ${claimedWorkplaceId || 'direct'}.`,
          createdAtMs: nowMs,
        });

        tx.set(adminDb.collection('securityEvents').doc(makeId('sec')), {
          userId: uid,
          eventType: 'STAFF_INVITATION_CLAIMED',
          severity: 'info',
          description: `Staff onboarding submitted for ${claimedDept} (${actorEmail}) — awaiting Super Admin activation.`,
          createdAtMs: nowMs,
        });
      });

      const deptLabel = DEPARTMENT_LABELS[claimedDept]?.label || claimedDept;
      const originHeader = String(req.headers.origin || '').trim();
      void dispatchTemplatedEmail({
        templateId: 'account_status',
        to: actorEmail,
        recipientUid: uid,
        recipientName: claimedStaffName,
        surface: 'control_centre',
        eventType: 'staff_invitation_claimed',
        actorId: uid,
        originHint: originHeader,
        subject: `[SWAS TASKS] Staff Registration Submitted — Pending Verification`,
        categoryLabel: 'Staff Registration Status',
        headline: 'Your Staff Workplace Registration Was Received',
        introText:
          'You have successfully claimed your staff invitation. Your pre-provisioned department workplace is now awaiting final Super Administrator activation.',
        details: [
          { label: 'Department', value: deptLabel },
          { label: 'Role Title', value: claimedRoleTitle },
          { label: 'Status', value: 'PENDING_VERIFICATION' },
        ],
        ctaLabel: 'Open Standard Login',
        ctaUrl: '/?page=login',
        dedupeKey: `staff_claim_candidate:${invId}:${uid}`,
        relatedEntityType: 'staff_workplace',
        relatedEntityId: claimedWorkplaceId || uid,
      });

      void dispatchTemplatedEmail({
        templateId: 'security_alert',
        to: DEFAULT_SUPER_ADMIN_EMAIL,
        recipientName: 'Super Administrator',
        surface: 'control_centre',
        eventType: 'staff_claim_admin_alert',
        actorId: uid,
        originHint: originHeader,
        subject: `[SWAS TASKS CENTRAL CONTROL CENTRE] Staff Onboarding Ready for Activation`,
        categoryLabel: 'Super Admin Action Required',
        headline: 'Invited Staff Member Completed Registration',
        introText: `${claimedStaffName} (${actorEmail}) claimed their ${deptLabel} invitation and linked UID ${uid} to workplace ${claimedWorkplaceId || 'staff record'}.`,
        details: [
          { label: 'Candidate', value: `${claimedStaffName} (${actorEmail})` },
          { label: 'Department', value: deptLabel },
          { label: 'Workplace ID', value: claimedWorkplaceId || 'Pending Assignment' },
        ],
        ctaLabel: 'Review in Control Centre',
        ctaUrl: '/?page=login',
        dedupeKey: `staff_claim_admin:${invId}:${uid}`,
        relatedEntityType: 'staff_workplace',
        relatedEntityId: claimedWorkplaceId || uid,
      });

      res.json({
        ok: true,
        status: 'PENDING_VERIFICATION',
        workplaceId: claimedWorkplaceId,
      });
    } catch (err) {
      handleControlError(res, err, 'Unable to claim staff invitation.');
    }
  });

  type StaffMutationAction =
    | 'activate'
    | 'suspend'
    | 'revoke'
    | 'reactivate'
    | 'update_permissions';

  const VALID_STAFF_MUTATION_ACTIONS = new Set<StaffMutationAction>([
    'activate',
    'suspend',
    'revoke',
    'reactivate',
    'update_permissions',
  ]);

  const executeStaffStatusTransition = async (
    req: ControlRequest,
    res: Response,
    options: { actionOverride?: StaffMutationAction; defaultReason?: string } = {}
  ) => {
    try {
      const targetUid = String(req.params.uid || '').trim();
      const body = (req.body || {}) as {
        action?: StaffMutationAction;
        department?: DepartmentId;
        additionalDepartments?: DepartmentId[];
        roleTitle?: string;
        permissions?: StaffPermissionAction[];
        reason?: string;
      };

      const action = options.actionOverride || body.action;
      if (!targetUid || !action || !VALID_STAFF_MUTATION_ACTIONS.has(action)) {
        sendApiError(res, 400, 'INVALID_STAFF_ACTION', 'Target staff UID and valid action are required.');
        return;
      }

      const rawReason =
        body.reason !== undefined ? String(body.reason).trim() : options.defaultReason || '';
      if ((action === 'suspend' || action === 'revoke') && rawReason.length < 3) {
        sendApiError(
          res,
          400,
          'REASON_REQUIRED',
          'Provide a clear reason before suspending or revoking staff access.'
        );
        return;
      }

      const nowMs = Date.now();
      let staffEmail = '';
      let staffName = '';
      let finalStatus = '';
      let finalDept = '';
      let workplaceId = '';
      let finalPerms: StaffPermissionAction[] = ['view'];
      let finalRoleTitle = 'Staff Officer';

      let finalExtra: DepartmentId[] = [];

      await adminDb.runTransaction(async (tx) => {
        const staffRef = adminDb.collection('staffMembers').doc(targetUid);
        const snap = await tx.get(staffRef);
        if (!snap.exists) {
          throw new ControlHttpError(404, 'STAFF_NOT_FOUND', 'Staff member record not found.');
        }
        const existing = snap.data()!;
        staffEmail = String(existing.email || '');
        staffName = String(existing.displayName || 'Staff Member');
        workplaceId = String(existing.workplaceId || '');

        if ((action === 'activate' || action === 'reactivate') && targetUid.startsWith('pending_')) {
          throw new ControlHttpError(
            400,
            'UNLINKED_STAFF_CANDIDATE',
            'Invited candidate has not registered and verified their account yet. Activation requires a linked verified Firebase Auth UID.'
          );
        }

        const nextDept =
          body.department && VALID_DEPARTMENTS.has(body.department)
            ? body.department
            : (String(existing.department) as DepartmentId);
        finalDept = nextDept;

        const nextExtra = Array.isArray(body.additionalDepartments)
          ? Array.from(
              new Set(
                body.additionalDepartments.filter(
                  (d): d is DepartmentId => VALID_DEPARTMENTS.has(d) && d !== nextDept
                )
              )
            )
          : Array.isArray(existing.additionalDepartments)
            ? (existing.additionalDepartments as DepartmentId[])
            : [];
        finalExtra = nextExtra;

        const nextPerms = Array.isArray(body.permissions)
          ? Array.from(
              new Set(
                body.permissions.filter((p): p is StaffPermissionAction => VALID_ACTIONS.has(p))
              )
            )
          : Array.isArray(existing.permissions)
            ? [...(existing.permissions as StaffPermissionAction[])]
            : (['view'] as StaffPermissionAction[]);
        if (!nextPerms.includes('view')) nextPerms.unshift('view');
        finalPerms = nextPerms;
        finalRoleTitle = String(body.roleTitle || existing.roleTitle || 'Staff Officer').slice(0, 80);

        const updates: Record<string, unknown> = {
          department: nextDept,
          additionalDepartments: nextExtra,
          roleTitle: finalRoleTitle,
          permissions: nextPerms,
          updatedAtMs: nowMs,
        };

        if (action === 'activate' || action === 'reactivate') {
          updates.status = 'ACTIVE';
          updates.activatedBy = req.actor!.uid;
          updates.activatedAtMs = nowMs;
          updates.suspendedReason = '';
          finalStatus = 'ACTIVE';
        } else if (action === 'suspend') {
          updates.status = 'SUSPENDED';
          updates.suspendedReason = rawReason.slice(0, 300);
          finalStatus = 'SUSPENDED';
        } else if (action === 'revoke') {
          updates.status = 'REVOKED';
          updates.suspendedReason = rawReason.slice(0, 300);
          finalStatus = 'REVOKED';
        } else {
          finalStatus = String(existing.status || 'ACTIVE');
        }

        tx.update(staffRef, updates);

        if (workplaceId) {
          const wpRef = adminDb.collection('staffWorkplaces').doc(workplaceId);
          const deptMeta = DEPARTMENT_LABELS[nextDept];
          tx.set(
            wpRef,
            {
              department: nextDept,
              departmentLabel: deptMeta.label,
              workplaceTitle: deptMeta.workplaceTitle,
              additionalDepartments: nextExtra,
              roleTitle: finalRoleTitle,
              permissions: nextPerms,
              enabledModules: computeEnabledModules(nextDept, nextExtra),
              status: finalStatus,
              ...(finalStatus === 'ACTIVE'
                ? { activatedBy: req.actor!.uid, activatedAtMs: nowMs }
                : {}),
              ...(updates.suspendedReason !== undefined
                ? { suspendedReason: updates.suspendedReason }
                : {}),
              updatedAtMs: nowMs,
            },
            { merge: true }
          );
        }

        if (existing.invitationId && (finalStatus === 'ACTIVE' || finalStatus === 'REVOKED')) {
          const invRef = adminDb.collection('staffInvitations').doc(String(existing.invitationId));
          tx.set(
            invRef,
            {
              status: finalStatus === 'ACTIVE' ? 'ACTIVE' : 'REVOKED',
              shareablePath: '',
              updatedAtMs: nowMs,
            },
            { merge: true }
          );
        }

        tx.set(adminDb.collection('auditLogs').doc(makeId('aud')), {
          actorId: req.actor!.uid,
          actorEmail: req.actor!.email,
          action: `staff_${action}`,
          entityType: 'staff_member',
          entityId: targetUid,
          details: `Updated staff ${staffEmail} (${nextDept}) -> ${finalStatus}. ${rawReason ? `Reason: ${rawReason}` : ''}`,
          createdAtMs: nowMs,
        });

        tx.set(adminDb.collection('securityEvents').doc(makeId('sec')), {
          userId: targetUid,
          eventType: `STAFF_${finalStatus}`,
          severity: finalStatus === 'ACTIVE' ? 'info' : 'warning',
          description: `Super Admin set staff status to ${finalStatus} for ${nextDept}.`,
          createdAtMs: nowMs,
        });
      });

      // Sync Firebase Auth custom claims for Storage rules & token RBAC best-effort
      if (!targetUid.startsWith('pending_')) {
        try {
          const existingAuthUser = await adminAuth.getUser(targetUid).catch(() => null);
          const prevClaims = (existingAuthUser?.customClaims || {}) as Record<string, unknown>;
          const isActiveStaff = finalStatus === 'ACTIVE';
          await adminAuth.setCustomUserClaims(targetUid, {
            ...prevClaims,
            role: isActiveStaff ? 'staff' : 'user',
            superAdmin: Boolean(prevClaims.superAdmin),
            staffDepartment: isActiveStaff ? finalDept : null,
            staffDepartments: isActiveStaff ? [finalDept, ...finalExtra] : [],
          });
          if (finalStatus === 'SUSPENDED' || finalStatus === 'REVOKED') {
            await adminAuth.revokeRefreshTokens(targetUid);
          }
        } catch {
          // Best-effort Auth claims sync; server & Firestore rules also verify staffMembers doc
        }
      }

      if (staffEmail) {
        const deptLabel = DEPARTMENT_LABELS[finalDept as DepartmentId]?.label || finalDept;
        const originHeader = String(req.headers.origin || '').trim();
        void dispatchTemplatedEmail({
          templateId: 'workplace_activation',
          to: staffEmail,
          recipientUid: targetUid.startsWith('pending_') ? undefined : targetUid,
          recipientName: staffName,
          surface: 'control_centre',
          eventType: `staff_status_${finalStatus.toLowerCase()}`,
          actorId: req.actor!.uid,
          originHint: originHeader,
          subject: `[SWAS TASKS] Staff Workplace Update: ${finalStatus} (${deptLabel})`,
          categoryLabel: 'Workplace Authorization Update',
          headline:
            finalStatus === 'ACTIVE'
              ? `Your ${deptLabel} Workplace Is Now Active`
              : `Your ${deptLabel} Workplace Status Is ${finalStatus}`,
          introText:
            finalStatus === 'ACTIVE'
              ? `The Super Administrator has activated your SWAS TASKS ${deptLabel} workplace. Sign in through the standard SWAS TASKS login page to access your workspace.`
              : `Your access to ${deptLabel} has been updated to ${finalStatus}.${rawReason ? ` Note: ${rawReason}` : ''}`,
          details: [
            { label: 'Department', value: deptLabel },
            { label: 'Role Title', value: finalRoleTitle },
            { label: 'Workplace Status', value: finalStatus },
            { label: 'Permissions', value: finalPerms.join(', ') },
          ],
          ctaLabel: 'Sign In via Standard Login',
          ctaUrl: '/?page=login',
          relatedEntityType: 'staff_workplace',
          relatedEntityId: workplaceId || targetUid,
        });
      }

      sendApiSuccess(
        res,
        {
          uid: targetUid,
          status: finalStatus,
          workplaceId,
          department: finalDept,
          roleTitle: finalRoleTitle,
          permissions: finalPerms,
        },
        { message: `Staff member status updated (${finalStatus}).` }
      );
    } catch (err) {
      handleControlError(res, err, 'Failed to update staff status.', 500);
    }
  };

  app.post(
    ['/api/admin/staff/:uid/status', '/api/v1/admin/staff/:uid/status'],
    requireSuperAdminActor,
    requireRecentAuth(1800),
    async (req: ControlRequest, res: Response) => {
      await executeStaffStatusTransition(req, res);
    }
  );

  app.post(
    ['/api/admin/staff/:uid/verify-approve', '/api/v1/admin/staff/:uid/verify-approve'],
    requireSuperAdminActor,
    requireRecentAuth(1800),
    async (req: ControlRequest, res: Response) => {
      await executeStaffStatusTransition(req, res, { actionOverride: 'activate' });
    }
  );

  app.post(
    ['/api/admin/staff/:uid/verify-reject', '/api/v1/admin/staff/:uid/verify-reject'],
    requireSuperAdminActor,
    requireRecentAuth(1800),
    async (req: ControlRequest, res: Response) => {
      await executeStaffStatusTransition(req, res, {
        actionOverride: 'revoke',
        defaultReason: 'Staff onboarding verification rejected by Super Administrator.',
      });
    }
  );

  app.patch(
    ['/api/admin/staff/:uid/update', '/api/v1/admin/staff/:uid/update'],
    requireSuperAdminActor,
    requireRecentAuth(1800),
    async (req: ControlRequest, res: Response) => {
      await executeStaffStatusTransition(req, res, { actionOverride: 'update_permissions' });
    }
  );

  app.post(
    ['/api/admin/staff/:uid/revoke-session', '/api/v1/admin/staff/:uid/revoke-session'],
    requireSuperAdminActor,
    requireRecentAuth(1800),
    async (req: ControlRequest, res: Response) => {
      try {
        const targetUid = String(req.params.uid || '').trim();
        if (!targetUid || targetUid.startsWith('pending_')) {
          sendApiError(
            res,
            400,
            'INVALID_STAFF_UID',
            'A registered staff user UID is required to revoke active sessions.'
          );
          return;
        }

        const staffRef = adminDb.collection('staffMembers').doc(targetUid);
        const snap = await staffRef.get();
        if (!snap.exists) {
          sendApiError(res, 404, 'STAFF_NOT_FOUND', 'Staff member record not found.');
          return;
        }
        const staffData = snap.data() || {};
        const nowMs = Date.now();

        await adminAuth.revokeRefreshTokens(targetUid);

        await Promise.all([
          staffRef.set({ sessionRevokedAtMs: nowMs, updatedAtMs: nowMs }, { merge: true }),
          adminDb.collection('auditLogs').doc(makeId('aud')).set({
            actorId: req.actor!.uid,
            actorEmail: req.actor!.email,
            action: 'revoke_staff_session',
            entityType: 'staff_member',
            entityId: targetUid,
            details: `Revoked Firebase Auth refresh tokens for staff ${String(staffData.email || targetUid)}.`,
            createdAtMs: nowMs,
          }),
          adminDb.collection('securityEvents').doc(makeId('sec')).set({
            userId: targetUid,
            eventType: 'STAFF_SESSION_REVOKED',
            severity: 'warning',
            description: `Super Admin revoked active refresh tokens for ${String(staffData.email || targetUid)}.`,
            createdAtMs: nowMs,
          }),
        ]);

        sendApiSuccess(
          res,
          {
            uid: targetUid,
            sessionRevoked: true,
            revokedAtMs: nowMs,
          },
          { message: 'Staff active sessions revoked successfully.' }
        );
      } catch (err) {
        handleControlError(res, err, 'Failed to revoke staff session.', 500);
      }
    }
  );

  // Edit pre-provisioned or active Staff Workplace configuration
  app.patch(
    ['/api/admin/staff/workplaces/:workplaceId', '/api/v1/admin/staff/workplaces/:workplaceId'],
    requireSuperAdminActor,
    async (req: ControlRequest, res: Response) => {
      try {
        const workplaceId = String(req.params.workplaceId || '').trim();
        const body = (req.body || {}) as {
          department?: DepartmentId;
          additionalDepartments?: DepartmentId[];
          roleTitle?: string;
          assignedRole?: string;
          staffCode?: string;
          notes?: string;
          permissions?: StaffPermissionAction[];
        };
        if (!workplaceId) {
          res.status(400).json({ error: 'Workplace ID is required.' });
          return;
        }

        const nowMs = Date.now();
        let updatedWorkplace: Record<string, unknown> = {};

        await adminDb.runTransaction(async (tx) => {
          const wpRef = adminDb.collection('staffWorkplaces').doc(workplaceId);
          const wpSnap = await tx.get(wpRef);
          if (!wpSnap.exists) throw new Error('Provisioned workplace not found.');
          const existing = wpSnap.data()!;

          const nextDept =
            body.department && VALID_DEPARTMENTS.has(body.department)
              ? body.department
              : (String(existing.department) as DepartmentId);
          const nextExtra = Array.isArray(body.additionalDepartments)
            ? Array.from(
                new Set(
                  body.additionalDepartments.filter(
                    (d): d is DepartmentId => VALID_DEPARTMENTS.has(d) && d !== nextDept
                  )
                )
              )
            : Array.isArray(existing.additionalDepartments)
              ? (existing.additionalDepartments as DepartmentId[])
              : [];
          const nextPerms = Array.isArray(body.permissions)
            ? Array.from(
                new Set(
                  body.permissions.filter((p): p is StaffPermissionAction => VALID_ACTIONS.has(p))
                )
              )
            : Array.isArray(existing.permissions)
              ? [...(existing.permissions as StaffPermissionAction[])]
              : (['view'] as StaffPermissionAction[]);
          if (!nextPerms.includes('view')) nextPerms.unshift('view');

          const nextRoleTitle = String(body.roleTitle ?? existing.roleTitle ?? 'Staff Officer')
            .trim()
            .slice(0, 80);
          const nextAssignedRole = String(body.assignedRole ?? existing.assignedRole ?? nextRoleTitle)
            .trim()
            .slice(0, 80);
          const nextStaffCode =
            body.staffCode !== undefined
              ? String(body.staffCode).trim().slice(0, 40)
              : String(existing.staffCode || '');
          const nextNotes =
            body.notes !== undefined
              ? String(body.notes).trim().slice(0, 400)
              : String(existing.notes || '');
          const deptMeta = DEPARTMENT_LABELS[nextDept];

          const patch = {
            department: nextDept,
            departmentLabel: deptMeta.label,
            workplaceTitle: deptMeta.workplaceTitle,
            additionalDepartments: nextExtra,
            roleTitle: nextRoleTitle,
            assignedRole: nextAssignedRole,
            staffCode: nextStaffCode,
            notes: nextNotes,
            permissions: nextPerms,
            enabledModules: computeEnabledModules(nextDept, nextExtra),
            updatedAtMs: nowMs,
          };

          tx.set(wpRef, patch, { merge: true });
          updatedWorkplace = { id: workplaceId, ...existing, ...patch };

          const staffRecordId = String(existing.staffRecordId || existing.linkedUid || '');
          if (staffRecordId) {
            tx.set(
              adminDb.collection('staffMembers').doc(staffRecordId),
              {
                department: nextDept,
                additionalDepartments: nextExtra,
                roleTitle: nextRoleTitle,
                permissions: nextPerms,
                ...(nextStaffCode ? { staffCode: nextStaffCode } : {}),
                updatedAtMs: nowMs,
              },
              { merge: true }
            );
          }

          if (existing.invitationId) {
            tx.set(
              adminDb.collection('staffInvitations').doc(String(existing.invitationId)),
              {
                department: nextDept,
                additionalDepartments: nextExtra,
                roleTitle: nextRoleTitle,
                assignedRole: nextAssignedRole,
                permissions: nextPerms,
                updatedAtMs: nowMs,
              },
              { merge: true }
            );
          }

          tx.set(adminDb.collection('auditLogs').doc(makeId('aud')), {
            actorId: req.actor!.uid,
            actorEmail: req.actor!.email,
            action: 'update_staff_workplace',
            entityType: 'staff_workplace',
            entityId: workplaceId,
            details: `Updated workplace ${workplaceId} (${deptMeta.label}, role "${nextRoleTitle}", perms: ${nextPerms.join(', ')}).`,
            createdAtMs: nowMs,
          });
        });

        res.json({ ok: true, workplace: updatedWorkplace });
      } catch (err) {
        handleControlError(res, err, 'Failed to update staff workplace.');
      }
    }
  );

  // Lifecycle transition on a provisioned workplace (approve, reject, activate, deactivate, suspend, reactivate)
  app.post(
    ['/api/admin/staff/workplaces/:workplaceId/status', '/api/v1/admin/staff/workplaces/:workplaceId/status'],
    requireSuperAdminActor,
    requireRecentAuth(1800),
    async (req: ControlRequest, res: Response) => {
      try {
        const workplaceId = String(req.params.workplaceId || '').trim();
        const body = (req.body || {}) as {
          action?: 'approve' | 'reject' | 'activate' | 'deactivate' | 'suspend' | 'reactivate';
          reason?: string;
        };
        if (!workplaceId || !body.action) {
          sendApiError(res, 400, 'INVALID_WORKPLACE_ACTION', 'Workplace ID and lifecycle action are required.');
          return;
        }
        if (
          ['reject', 'deactivate', 'suspend'].includes(body.action) &&
          String(body.reason || '').trim().length < 3
        ) {
          sendApiError(
            res,
            400,
            'REASON_REQUIRED',
            `Provide a reason (3+ characters) before ${body.action}ing this workplace.`
          );
          return;
        }

        const nowMs = Date.now();
        let nextWpStatus = '';
        let staffEmail = '';
        let staffName = '';
        let deptLabel = '';
        let wpDept = '';
        let wpExtra: string[] = [];
        let roleTitle = '';
        let linkedUid: string | null = null;
        let perms: StaffPermissionAction[] = ['view'];

        await adminDb.runTransaction(async (tx) => {
          const wpRef = adminDb.collection('staffWorkplaces').doc(workplaceId);
          const wpSnap = await tx.get(wpRef);
          if (!wpSnap.exists) {
            throw new ControlHttpError(404, 'WORKPLACE_NOT_FOUND', 'Staff workplace not found.');
          }
          const wp = wpSnap.data()!;

          linkedUid = wp.linkedUid ? String(wp.linkedUid) : null;
          staffEmail = String(wp.staffEmail || '');
          staffName = String(wp.staffName || 'Staff Member');
          wpDept = String(wp.department || '');
          wpExtra = Array.isArray(wp.additionalDepartments)
            ? (wp.additionalDepartments as string[])
            : [];
          deptLabel = String(wp.departmentLabel || wp.department || 'Staff');
          roleTitle = String(wp.roleTitle || 'Staff Officer');
          perms = Array.isArray(wp.permissions) ? (wp.permissions as StaffPermissionAction[]) : ['view'];

          const action = body.action!;
          if ((action === 'activate' || action === 'reactivate') && !linkedUid) {
            throw new ControlHttpError(
              400,
              'WORKPLACE_UNCLAIMED',
              'This provisioned workplace has not been claimed by the invited email account yet.'
            );
          }

          let nextStaffStatus = 'PENDING_VERIFICATION';
          let nextInvStatus = String(wp.invitationId ? 'ACCOUNT_PENDING_VERIFICATION' : 'INVITED');

          if (action === 'approve') {
            nextWpStatus = linkedUid ? 'ACTIVE' : 'APPROVED';
            nextStaffStatus = linkedUid ? 'ACTIVE' : 'INVITED';
            nextInvStatus = linkedUid ? 'ACTIVE' : 'APPROVED';
          } else if (action === 'activate' || action === 'reactivate') {
            nextWpStatus = 'ACTIVE';
            nextStaffStatus = 'ACTIVE';
            nextInvStatus = 'ACTIVE';
          } else if (action === 'deactivate' || action === 'suspend') {
            nextWpStatus = 'SUSPENDED';
            nextStaffStatus = 'SUSPENDED';
            nextInvStatus = 'SUSPENDED';
          } else if (action === 'reject') {
            nextWpStatus = 'REVOKED';
            nextStaffStatus = 'REVOKED';
            nextInvStatus = 'REVOKED';
          }

          tx.set(
            wpRef,
            {
              status: nextWpStatus,
              ...(nextWpStatus === 'ACTIVE'
                ? { activatedBy: req.actor!.uid, activatedAtMs: nowMs, suspendedReason: '' }
                : { suspendedReason: String(body.reason || '').trim().slice(0, 300) }),
              updatedAtMs: nowMs,
            },
            { merge: true }
          );

          const staffRecordId = String(wp.staffRecordId || linkedUid || '');
          if (staffRecordId) {
            tx.set(
              adminDb.collection('staffMembers').doc(staffRecordId),
              {
                status: nextStaffStatus,
                ...(nextStaffStatus === 'ACTIVE'
                  ? { activatedBy: req.actor!.uid, activatedAtMs: nowMs, suspendedReason: '' }
                  : { suspendedReason: String(body.reason || '').trim().slice(0, 300) }),
                updatedAtMs: nowMs,
              },
              { merge: true }
            );
          }

          if (wp.invitationId) {
            tx.set(
              adminDb.collection('staffInvitations').doc(String(wp.invitationId)),
              {
                status: nextInvStatus,
                ...(nextInvStatus === 'REVOKED' || nextInvStatus === 'ACTIVE'
                  ? { shareablePath: '' }
                  : {}),
                updatedAtMs: nowMs,
              },
              { merge: true }
            );
          }

          tx.set(adminDb.collection('auditLogs').doc(makeId('aud')), {
            actorId: req.actor!.uid,
            actorEmail: req.actor!.email,
            action: `workplace_${action}`,
            entityType: 'staff_workplace',
            entityId: workplaceId,
            details: `Workplace ${workplaceId} (${staffEmail}) transitioned to ${nextWpStatus}. ${body.reason || ''}`.trim(),
            createdAtMs: nowMs,
          });
        });

        if (linkedUid && !String(linkedUid).startsWith('pending_')) {
          try {
            const existingAuthUser = await adminAuth.getUser(linkedUid).catch(() => null);
            const prevClaims = (existingAuthUser?.customClaims || {}) as Record<string, unknown>;
            const isActiveWp = nextWpStatus === 'ACTIVE';
            await adminAuth.setCustomUserClaims(linkedUid, {
              ...prevClaims,
              role: isActiveWp ? 'staff' : 'user',
              superAdmin: Boolean(prevClaims.superAdmin),
              staffDepartment: isActiveWp ? wpDept : null,
              staffDepartments: isActiveWp ? [wpDept, ...wpExtra].filter(Boolean) : [],
            });
            if (nextWpStatus === 'SUSPENDED' || nextWpStatus === 'REVOKED') {
              await adminAuth.revokeRefreshTokens(linkedUid);
            }
          } catch {
            // Best-effort Auth claims sync
          }
        }

        if (staffEmail) {
          void dispatchTemplatedEmail({
            templateId: 'workplace_activation',
            to: staffEmail,
            recipientUid: linkedUid || undefined,
            recipientName: staffName,
            surface: 'control_centre',
            eventType: `workplace_${nextWpStatus.toLowerCase()}`,
            actorId: req.actor!.uid,
            originHint: String(req.headers.origin || '').trim(),
            subject: `[SWAS TASKS] Workplace Status: ${nextWpStatus} — ${deptLabel}`,
            categoryLabel: 'Staff Workplace Status',
            headline:
              nextWpStatus === 'ACTIVE'
                ? `Your ${deptLabel} Workplace Is Ready`
                : `Workplace Status Updated to ${nextWpStatus}`,
            introText:
              nextWpStatus === 'ACTIVE'
                ? `Your SWAS TASKS ${deptLabel} workplace is now active. Sign in via the standard login page to open your workspace.`
                : `Your ${deptLabel} workplace status was set to ${nextWpStatus}.${body.reason ? ` Reason: ${body.reason}` : ''}`,
            details: [
              { label: 'Workplace ID', value: workplaceId },
              { label: 'Department', value: deptLabel },
              { label: 'Role', value: roleTitle },
              { label: 'Status', value: nextWpStatus },
              { label: 'Permissions', value: perms.join(', ') },
            ],
            ctaLabel: 'Open SWAS TASKS Login',
            ctaUrl: '/?page=login',
            relatedEntityType: 'staff_workplace',
            relatedEntityId: workplaceId,
          });
        }

        sendApiSuccess(res, { workplaceId, status: nextWpStatus });
      } catch (err) {
        handleControlError(res, err, 'Unable to update workplace lifecycle status.');
      }
    }
  );

  // Resend Staff Invitation Email (with rate limiting & re-issued token if needed)
  app.post(
    ['/api/admin/staff/invitations/:id/resend', '/api/v1/admin/staff/invitations/:id/resend'],
    requireSuperAdminActor,
    async (req: ControlRequest, res: Response) => {
      try {
        const id = String(req.params.id || '').trim();
        const invRef = adminDb.collection('staffInvitations').doc(id);
        const invSnap = await invRef.get();
        if (!invSnap.exists) {
          res.status(404).json({ error: 'Staff invitation not found.' });
          return;
        }
        const inv = invSnap.data()!;
        const status = String(inv.status || '');
        if (!CLAIMABLE_INVITE_STATUSES.has(status)) {
          res.status(400).json({
            error: `Cannot resend email for invitation in status "${status}".`,
          });
          return;
        }
        if (Number(inv.expiresAtMs || 0) < Date.now()) {
          res.status(400).json({
            error: 'Invitation link has expired. Extend expiry first before resending.',
          });
          return;
        }

        const lastResend = resendInviteRateMap.get(id) || 0;
        if (Date.now() - lastResend < 20_000) {
          res.status(429).json({
            error: 'Please wait at least 20 seconds before resending the same invitation.',
          });
          return;
        }
        resendInviteRateMap.set(id, Date.now());

        const shareablePath = String(inv.shareablePath || '').trim();
        if (!shareablePath) {
          res.status(400).json({ error: 'Shareable invitation link is unavailable.' });
          return;
        }

        const dept = String(inv.department || 'user_management') as DepartmentId;
        const deptMeta = DEPARTMENT_LABELS[dept] || DEPARTMENT_LABELS.user_management;
        const originHeader = String(req.headers.origin || '').trim();
        const identity = getEmailIdentityConfig(originHeader);
        const fullInviteUrl = `${identity.appUrl}${shareablePath}`;

        const outcome = await dispatchTemplatedEmail({
          templateId: 'staff_invitation',
          to: String(inv.staffEmail),
          recipientName: String(inv.staffName || ''),
          surface: 'control_centre',
          eventType: 'staff_invitation_resent',
          actorId: req.actor!.uid,
          originHint: originHeader,
          subject: `[SWAS TASKS] Reminder: Staff Invitation — ${deptMeta.label}`,
          categoryLabel: 'Staff Invitation Reminder',
          headline: `Reminder: Join ${deptMeta.workplaceTitle}`,
          introText: `Your SWAS TASKS staff invitation and pre-provisioned ${deptMeta.label} workplace are ready for registration.`,
          details: [
            { label: 'Invited Email', value: String(inv.staffEmail) },
            { label: 'Department', value: deptMeta.label },
            { label: 'Role Title', value: String(inv.roleTitle || 'Staff Officer') },
            { label: 'Workplace ID', value: String(inv.workplaceId || id) },
            { label: 'Expires', value: new Date(Number(inv.expiresAtMs || Date.now())).toUTCString() },
          ],
          ctaLabel: 'Complete Staff Registration',
          ctaUrl: fullInviteUrl,
          relatedEntityType: 'staff_invitation',
          relatedEntityId: id,
        });

        await adminDb.collection('auditLogs').doc(makeId('aud')).set({
          actorId: req.actor!.uid,
          actorEmail: req.actor!.email,
          action: 'resend_staff_invitation',
          entityType: 'staff_invitation',
          entityId: id,
          details: `Resent invitation email to ${inv.staffEmail} (status: ${outcome.status}).`,
          createdAtMs: Date.now(),
        });

        res.json({
          ok: true,
          emailSent: outcome.sent,
          emailStatus: outcome.status,
          emailLogId: outcome.logId,
          error: outcome.error,
        });
      } catch (err) {
        handleControlError(res, err, 'Failed to resend staff invitation.');
      }
    }
  );

  // Extend Invitation Expiry
  app.post(
    ['/api/admin/staff/invitations/:id/extend', '/api/v1/admin/staff/invitations/:id/extend'],
    requireSuperAdminActor,
    async (req: ControlRequest, res: Response) => {
      try {
        const id = String(req.params.id || '').trim();
        const extraDays = Math.max(1, Math.min(30, Number((req.body || {}).additionalDays || 7)));
        const invRef = adminDb.collection('staffInvitations').doc(id);
        const snap = await invRef.get();
        if (!snap.exists) {
          res.status(404).json({ error: 'Staff invitation not found.' });
          return;
        }
        const inv = snap.data()!;
        const st = String(inv.status || '');
        if (!CLAIMABLE_INVITE_STATUSES.has(st) && st !== 'EXPIRED') {
          res.status(400).json({ error: `Cannot extend invitation in status "${st}".` });
          return;
        }

        const nowMs = Date.now();
        const baseTime = Math.max(nowMs, Number(inv.expiresAtMs || nowMs));
        const nextExpiresAtMs = baseTime + extraDays * 24 * 60 * 60 * 1000;

        await invRef.set(
          {
            status: 'INVITED',
            expiresAtMs: nextExpiresAtMs,
            updatedAtMs: nowMs,
          },
          { merge: true }
        );
        if (inv.workplaceId) {
          await adminDb.collection('staffWorkplaces').doc(String(inv.workplaceId)).set(
            {
              status: 'INVITED',
              expiresAtMs: nextExpiresAtMs,
              updatedAtMs: nowMs,
            },
            { merge: true }
          );
        }

        await adminDb.collection('auditLogs').doc(makeId('aud')).set({
          actorId: req.actor!.uid,
          actorEmail: req.actor!.email,
          action: 'extend_staff_invitation',
          entityType: 'staff_invitation',
          entityId: id,
          details: `Extended invitation ${id} expiry by ${extraDays} days.`,
          createdAtMs: nowMs,
        });

        res.json({ ok: true, expiresAtMs: nextExpiresAtMs });
      } catch (err) {
        handleControlError(res, err, 'Failed to extend invitation expiry.');
      }
    }
  );

  // Safely delete only unoccupied pending/revoked/expired workplaces
  app.delete(
    ['/api/admin/staff/workplaces/:workplaceId', '/api/v1/admin/staff/workplaces/:workplaceId'],
    requireSuperAdminActor,
    async (req: ControlRequest, res: Response) => {
      try {
        const workplaceId = String(req.params.workplaceId || '').trim();
        if (!workplaceId) {
          res.status(400).json({ error: 'Workplace ID required.' });
          return;
        }

        const nowMs = Date.now();
        await adminDb.runTransaction(async (tx) => {
          const wpRef = adminDb.collection('staffWorkplaces').doc(workplaceId);
          const wpSnap = await tx.get(wpRef);
          if (!wpSnap.exists) throw new Error('Workplace not found.');
          const wp = wpSnap.data()!;

          if (wp.occupied === true || (wp.linkedUid && wp.status === 'ACTIVE')) {
            throw new Error(
              'Cannot delete an occupied or active workplace. Suspend or revoke access instead to preserve audit history.'
            );
          }

          const invId = String(wp.invitationId || '');
          const staffRecordId = String(wp.staffRecordId || '');
          if (staffRecordId.startsWith('pending_')) {
            tx.delete(adminDb.collection('staffMembers').doc(staffRecordId));
          }
          if (invId) {
            tx.delete(adminDb.collection('staffInvitations').doc(invId));
          }
          tx.delete(wpRef);

          tx.set(adminDb.collection('auditLogs').doc(makeId('aud')), {
            actorId: req.actor!.uid,
            actorEmail: req.actor!.email,
            action: 'delete_unoccupied_workplace',
            entityType: 'staff_workplace',
            entityId: workplaceId,
            details: `Safely deleted unoccupied workplace ${workplaceId} (${wp.staffEmail || ''}).`,
            createdAtMs: nowMs,
          });
        });

        res.json({ ok: true });
      } catch (err) {
        handleControlError(res, err, 'Unable to delete staff workplace.');
      }
    }
  );

  app.post(
    ['/api/admin/staff/invitations/:id/revoke', '/api/v1/admin/staff/invitations/:id/revoke'],
    requireSuperAdminActor,
    async (req: ControlRequest, res: Response) => {
      try {
        const id = String(req.params.id || '').trim();
        const nowMs = Date.now();
        const invRef = adminDb.collection('staffInvitations').doc(id);
        const invSnap = await invRef.get();
        const invData = invSnap.exists ? invSnap.data() || {} : {};

        await invRef.set(
          {
            status: 'REVOKED',
            shareablePath: '',
            updatedAtMs: nowMs,
          },
          { merge: true }
        );
        if (invData.workplaceId) {
          await adminDb.collection('staffWorkplaces').doc(String(invData.workplaceId)).set(
            {
              status: 'REVOKED',
              updatedAtMs: nowMs,
            },
            { merge: true }
          );
        }
        await adminDb.collection('auditLogs').doc(makeId('aud')).set({
          actorId: req.actor!.uid,
          actorEmail: req.actor!.email,
          action: 'revoke_staff_invitation',
          entityType: 'staff_invitation',
          entityId: id,
          details: `Revoked staff invitation ${id}.`,
          createdAtMs: nowMs,
        });
        sendApiSuccess(res, {});
      } catch (err) {
        handleControlError(res, err, 'Failed to revoke staff invitation.');
      }
    }
  );

  // 5. Bids, Assignments & Moderation for Control Centre + Staff Workplaces
  app.get('/api/control/bids-assignments', requireVerifiedActor, async (req: ControlRequest, res: Response) => {
    const actor = req.actor;
    const allowed =
      actorCanAccessDepartment(actor, 'bids_assignments', 'view') ||
      actorCanAccessDepartment(actor, 'task_monitoring', 'view') ||
      actorCanAccessDepartment(actor, 'client_management', 'view');
    if (!allowed) {
      sendApiError(res, 403, 'DEPARTMENT_FORBIDDEN', 'Department authorization required.');
      return;
    }

    try {
      const [bidsSnap, assignSnap, ticketsSnap] = await Promise.all([
        adminDb.collection('bids').get(),
        adminDb.collection('assignments').get(),
        adminDb.collection('supportTickets').get(),
      ]);
      sendApiSuccess(res, {
        bids: bidsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
        assignments: assignSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
        supportTickets: ticketsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      });
    } catch (err) {
      handleControlError(res, err, 'Failed to load bids and assignments.');
    }
  });

  app.post(
    '/api/control/tasks/:taskId/moderate',
    requireControlOrDepartment('task_monitoring', 'edit'),
    async (req: ControlRequest, res: Response) => {
      try {
        const taskId = String(req.params.taskId || '').trim();
        const body = (req.body || {}) as {
          action?: 'approve_open' | 'pause' | 'close' | 'flag';
          note?: string;
        };
        if (!taskId || !body.action) {
          sendApiError(res, 400, 'INVALID_MODERATION', 'Task ID and moderation action required.');
          return;
        }
        const nowMs = Date.now();
        const patch: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
        if (body.action === 'approve_open') {
          patch.status = 'open';
          patch.lifecycleStatus = 'PUBLISHED';
        } else if (body.action === 'pause') {
          patch.status = 'paused';
          patch.lifecycleStatus = 'PAUSED';
        } else {
          patch.status = 'closed';
          patch.lifecycleStatus = 'CANCELLED';
        }

        await adminDb.collection('tasks').doc(taskId).update(patch);
        await adminDb.collection('auditLogs').doc(makeId('aud')).set({
          actorId: req.actor!.uid,
          actorEmail: req.actor!.email,
          action: `moderate_task_${body.action}`,
          entityType: 'task',
          entityId: taskId,
          details: `Task ${taskId} moderated (${body.action}). ${body.note || ''}`.trim(),
          createdAtMs: nowMs,
        });
        sendApiSuccess(res, { taskId, action: body.action });
      } catch (err) {
        handleControlError(res, err, 'Failed to moderate task.');
      }
    }
  );

  // 6. Disputes & Support Tickets Resolution
  app.get('/api/disputes', requireVerifiedActor, async (req: ControlRequest, res: Response) => {
    try {
      const actor = req.actor!;
      const canViewAll =
        actorCanAccessDepartment(actor, 'bids_assignments', 'view') ||
        actorCanAccessDepartment(actor, 'client_management', 'view') ||
        actorCanAccessDepartment(actor, 'user_management', 'view');

      const snap = canViewAll
        ? await adminDb.collection('disputes').get()
        : await adminDb.collection('disputes').where('raisedByUid', '==', actor.uid).get();

      const disputes = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a: Record<string, unknown>, b: Record<string, unknown>) =>
          Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0)
        );
      sendApiSuccess(res, { disputes });
    } catch (err) {
      handleControlError(res, err, 'Failed to load disputes.');
    }
  });

  app.post('/api/disputes', requireVerifiedActor, async (req: ControlRequest, res: Response) => {
    try {
      const actor = req.actor!;
      const body = (req.body || {}) as {
        category?: string;
        subject?: string;
        description?: string;
        taskId?: string;
        taskTitle?: string;
        assignmentId?: string;
        amountKes?: number;
      };
      const subject = String(body.subject || '').trim().slice(0, 140);
      const description = String(body.description || '').trim().slice(0, 2500);
      if (subject.length < 4 || description.length < 15) {
        res.status(400).json({ error: 'Provide a clear dispute subject (4+ chars) and description (15+ chars).' });
        return;
      }

      const id = makeId('dsp');
      const nowMs = Date.now();
      const allowedCats = new Set([
        'payment_dispute',
        'quality_dispute',
        'deadline_dispute',
        'account_complaint',
        'other',
      ]);
      const category = allowedCats.has(String(body.category || ''))
        ? String(body.category)
        : 'other';

      const payload = {
        id,
        raisedByUid: actor.uid,
        raisedByName: String(actor.userDoc?.displayName || actor.email || 'Member'),
        raisedByRole: actor.userDoc?.role === 'client' ? 'client' : 'worker',
        category,
        subject,
        description,
        ...(body.taskId ? { taskId: String(body.taskId).slice(0, 128) } : {}),
        ...(body.taskTitle ? { taskTitle: String(body.taskTitle).slice(0, 140) } : {}),
        ...(body.assignmentId ? { assignmentId: String(body.assignmentId).slice(0, 128) } : {}),
        ...(body.amountKes !== undefined ? { amountKes: Number(body.amountKes) || 0 } : {}),
        status: 'open',
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      };

      await adminDb.collection('disputes').doc(id).set(payload);
      await adminDb.collection('auditLogs').doc(makeId('aud')).set({
        actorId: actor.uid,
        actorEmail: actor.email,
        action: 'create_dispute',
        entityType: 'dispute',
        entityId: id,
        details: `Dispute submitted (${category}): ${subject}`,
        createdAtMs: nowMs,
      });

      res.json({ ok: true, dispute: payload });
    } catch (err) {
      handleControlError(res, err, 'Failed to submit dispute.');
    }
  });

  app.post(
    '/api/control/disputes/:id/resolve',
    requireControlOrDepartment('bids_assignments', 'edit'),
    async (req: ControlRequest, res: Response) => {
      try {
        const id = String(req.params.id || '').trim();
        const body = (req.body || {}) as {
          status?: 'under_review' | 'resolved' | 'escalated' | 'closed';
          resolutionNote?: string;
        };
        const allowed = new Set(['under_review', 'resolved', 'escalated', 'closed']);
        if (!id || !allowed.has(String(body.status || ''))) {
          res.status(400).json({ error: 'Valid dispute ID and status are required.' });
          return;
        }
        const note = String(body.resolutionNote || '').trim().slice(0, 1000);
        if ((body.status === 'resolved' || body.status === 'closed') && note.length < 5) {
          res.status(400).json({ error: 'Resolution summary is required when resolving or closing a dispute.' });
          return;
        }

        const nowMs = Date.now();
        const ref = adminDb.collection('disputes').doc(id);
        const snap = await ref.get();
        if (!snap.exists) {
          res.status(404).json({ error: 'Dispute not found.' });
          return;
        }
        const existing = snap.data()!;

        await ref.update({
          status: body.status,
          resolutionNote: note,
          resolvedBy: req.actor!.uid,
          resolvedAtMs: nowMs,
          updatedAtMs: nowMs,
        });

        await adminDb.collection('notifications').doc(makeId('ntf')).set({
          userId: String(existing.raisedByUid),
          actorId: req.actor!.uid,
          type: 'account_status',
          title: `Dispute Updated: ${String(body.status).replace(/_/g, ' ').toUpperCase()}`,
          body: note || `Your dispute "${existing.subject}" is now ${body.status}.`,
          linkRoute: 'support',
          read: false,
          createdAt: FieldValue.serverTimestamp(),
        });

        await adminDb.collection('auditLogs').doc(makeId('aud')).set({
          actorId: req.actor!.uid,
          actorEmail: req.actor!.email,
          action: `dispute_${body.status}`,
          entityType: 'dispute',
          entityId: id,
          details: `Updated dispute ${id} to ${body.status}. ${note}`,
          createdAtMs: nowMs,
        });

        void dispatchTemplatedEmail({
          templateId: 'support_ticket_update',
          recipientUid: String(existing.raisedByUid),
          recipientName: String(existing.raisedByName || ''),
          surface: 'website',
          eventType: `dispute_${body.status}`,
          actorId: req.actor!.uid,
          originHint: String(req.headers.origin || '').trim(),
          subject: `[SWAS TASKS] Dispute Update: ${String(body.status).replace(/_/g, ' ').toUpperCase()}`,
          categoryLabel: 'Dispute Resolution Update',
          headline: `Update on Dispute: ${String(existing.subject || id)}`,
          introText:
            note ||
            `Your dispute status has been updated to ${String(body.status).replace(/_/g, ' ').toUpperCase()}.`,
          details: [
            { label: 'Dispute ID', value: id },
            { label: 'Status', value: String(body.status).toUpperCase() },
          ],
          ctaLabel: 'Open Support & Disputes',
          ctaUrl: '/?page=support',
          relatedEntityType: 'dispute',
          relatedEntityId: id,
        });

        res.json({ ok: true });
      } catch (err) {
        handleControlError(res, err, 'Failed to resolve dispute.');
      }
    }
  );

  app.post(
    '/api/control/tickets/:ticketId/resolve',
    requireControlOrDepartment('client_management', 'edit'),
    async (req: ControlRequest, res: Response) => {
      try {
        const ticketId = String(req.params.ticketId || '').trim();
        const body = (req.body || {}) as {
          status?: 'open' | 'in_progress' | 'resolved';
          resolutionNote?: string;
        };
        const ref = adminDb.collection('supportTickets').doc(ticketId);
        const snap = await ref.get();
        if (!snap.exists) {
          res.status(404).json({ error: 'Support ticket not found.' });
          return;
        }
        const ticket = snap.data()!;
        const nowMs = Date.now();
        const status =
          body.status === 'resolved' || body.status === 'in_progress' ? body.status : 'open';
        const note = String(body.resolutionNote || '').trim().slice(0, 1000);

        await ref.update({
          status,
          resolutionNote: note,
          resolvedBy: req.actor!.uid,
          updatedAtMs: nowMs,
        });

        await adminDb.collection('notifications').doc(makeId('ntf')).set({
          userId: String(ticket.userId),
          actorId: req.actor!.uid,
          type: 'account_status',
          title: `Support Ticket Update: ${status.replace(/_/g, ' ').toUpperCase()}`,
          body: note || `Support ticket "${ticket.subject}" updated to ${status}.`,
          linkRoute: 'support',
          read: false,
          createdAt: FieldValue.serverTimestamp(),
        });

        void dispatchTemplatedEmail({
          templateId: 'support_ticket_update',
          recipientUid: String(ticket.userId),
          recipientName: String(ticket.senderName || ''),
          surface: 'website',
          eventType: `support_ticket_${status}`,
          actorId: req.actor!.uid,
          originHint: String(req.headers.origin || '').trim(),
          subject: `[SWAS TASKS] Support Ticket Update: ${status.replace(/_/g, ' ').toUpperCase()}`,
          categoryLabel: 'Support Ticket Update',
          headline: `Update on Ticket: ${String(ticket.subject || ticketId)}`,
          introText:
            note ||
            `Your support ticket "${ticket.subject}" status is now ${status.replace(/_/g, ' ').toUpperCase()}.`,
          details: [
            { label: 'Ticket ID', value: ticketId },
            { label: 'Status', value: status.toUpperCase() },
            { label: 'Category', value: String(ticket.category || 'General') },
          ],
          ctaLabel: 'Open Support Center',
          ctaUrl: '/?page=support',
          relatedEntityType: 'support_ticket',
          relatedEntityId: ticketId,
        });

        res.json({ ok: true });
      } catch (err) {
        handleControlError(res, err, 'Failed to update support ticket.');
      }
    }
  );

  // 7. API Keys, Connected Apps & Webhook Endpoints (api_management)
  app.get(
    '/api/control/api-management',
    requireControlOrDepartment('api_management', 'view'),
    async (_req: ControlRequest, res: Response) => {
      try {
        const [appsSnap, keysSnap, hooksSnap, reqLogsSnap, hookLogsSnap] = await Promise.all([
          adminDb.collection('connectedApps').get(),
          adminDb.collection('apiKeys').get(),
          adminDb.collection('webhookEndpoints').get(),
          adminDb.collection('apiRequestLogs').get(),
          adminDb.collection('webhookLogs').get(),
        ]);

        const sortDesc = (a: Record<string, unknown>, b: Record<string, unknown>) =>
          Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0);

        sendApiSuccess(res, {
          connectedApps: appsSnap.docs.map((d) => ({ id: d.id, ...d.data() })).sort(sortDesc),
          apiKeys: keysSnap.docs
            .map((d) => {
              const { keyHash: _omit, ...safe } = d.data() as Record<string, unknown>;
              return { id: d.id, ...safe };
            })
            .sort(sortDesc),
          webhookEndpoints: hooksSnap.docs
            .map((d) => {
              const { signingSecretHash: _omit, ...safe } = d.data() as Record<string, unknown>;
              return { id: d.id, ...safe };
            })
            .sort(sortDesc),
          apiRequestLogs: reqLogsSnap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .sort(sortDesc)
            .slice(0, 150),
          webhookLogs: hookLogsSnap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .sort(sortDesc)
            .slice(0, 150),
        });
      } catch (err) {
        handleControlError(res, err, 'Failed to load API management registry.');
      }
    }
  );

  app.post(
    '/api/control/api-keys',
    requireControlOrDepartment('api_management', 'create'),
    async (req: ControlRequest, res: Response) => {
      try {
        const body = (req.body || {}) as {
          name?: string;
          scopes?: string[];
          rateLimitPerMinute?: number;
        };
        const name = String(body.name || '').trim().slice(0, 80);
        if (name.length < 2) {
          res.status(400).json({ error: 'API key name must be at least 2 characters.' });
          return;
        }
        const scopes = Array.isArray(body.scopes)
          ? body.scopes.map((s) => String(s).trim()).filter(Boolean).slice(0, 15)
          : ['public:config:read'];
        const rateLimitPerMinute = Math.max(10, Math.min(10000, Number(body.rateLimitPerMinute || 120)));

        const secretPart = crypto.randomBytes(24).toString('hex');
        const plaintextKey = `swas_live_${secretPart}`;
        const keyHash = sha256(plaintextKey);
        const keyPrefix = `${plaintextKey.slice(0, 16)}...`;
        const id = makeId('key');
        const nowMs = Date.now();

        const record = {
          name,
          keyPrefix,
          keyHash,
          scopes,
          rateLimitPerMinute,
          status: 'active',
          createdBy: req.actor!.uid,
          createdByEmail: req.actor!.email,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        };

        await adminDb.collection('apiKeys').doc(id).set(record);
        await adminDb.collection('auditLogs').doc(makeId('aud')).set({
          actorId: req.actor!.uid,
          actorEmail: req.actor!.email,
          action: 'issue_api_key',
          entityType: 'api_key',
          entityId: id,
          details: `Issued API key "${name}" (${keyPrefix}) with scopes [${scopes.join(', ')}].`,
          createdAtMs: nowMs,
        });

        res.json({ ok: true, id, keyPrefix, plaintextKey });
      } catch (err) {
        handleControlError(res, err, 'Failed to issue API key.');
      }
    }
  );

  app.post(
    '/api/control/api-keys/:id/action',
    requireControlOrDepartment('api_management', 'revoke'),
    async (req: ControlRequest, res: Response) => {
      try {
        const id = String(req.params.id || '').trim();
        const body = (req.body || {}) as { action?: 'revoke' | 'rotate' };
        const ref = adminDb.collection('apiKeys').doc(id);
        const snap = await ref.get();
        if (!snap.exists) {
          res.status(404).json({ error: 'API key not found.' });
          return;
        }
        const existing = snap.data()!;
        const nowMs = Date.now();

        if (body.action === 'rotate') {
          const secretPart = crypto.randomBytes(24).toString('hex');
          const plaintextKey = `swas_live_${secretPart}`;
          const newId = makeId('key');
          await ref.update({ status: 'rotated', updatedAtMs: nowMs });
          await adminDb.collection('apiKeys').doc(newId).set({
            name: `${String(existing.name)} (Rotated)`,
            keyPrefix: `${plaintextKey.slice(0, 16)}...`,
            keyHash: sha256(plaintextKey),
            scopes: existing.scopes || [],
            rateLimitPerMinute: existing.rateLimitPerMinute || 120,
            status: 'active',
            createdBy: req.actor!.uid,
            createdByEmail: req.actor!.email,
            createdAtMs: nowMs,
            updatedAtMs: nowMs,
          });
          res.json({ ok: true, newId, plaintextKey });
          return;
        }

        await ref.update({ status: 'revoked', updatedAtMs: nowMs });
        await adminDb.collection('auditLogs').doc(makeId('aud')).set({
          actorId: req.actor!.uid,
          actorEmail: req.actor!.email,
          action: 'revoke_api_key',
          entityType: 'api_key',
          entityId: id,
          details: `Revoked API key "${existing.name}" (${existing.keyPrefix}).`,
          createdAtMs: nowMs,
        });
        res.json({ ok: true });
      } catch (err) {
        handleControlError(res, err, 'Failed to update API key.');
      }
    }
  );

  app.post(
    '/api/control/connected-apps',
    requireControlOrDepartment('api_management', 'create'),
    async (req: ControlRequest, res: Response) => {
      try {
        const body = (req.body || {}) as {
          name?: string;
          appUrl?: string;
          environment?: 'production' | 'staging' | 'partner';
          scopes?: string[];
          description?: string;
        };
        const name = String(body.name || '').trim().slice(0, 80);
        const appUrl = String(body.appUrl || '').trim().slice(0, 300);
        if (name.length < 2 || !isValidHttpUrl(appUrl)) {
          res.status(400).json({ error: 'Valid application name and https:// URL are required.' });
          return;
        }
        const id = makeId('app');
        const nowMs = Date.now();
        await adminDb.collection('connectedApps').doc(id).set({
          name,
          appUrl,
          environment:
            body.environment === 'staging' || body.environment === 'partner'
              ? body.environment
              : 'production',
          status: 'active',
          scopes: Array.isArray(body.scopes) ? body.scopes.slice(0, 15) : ['public:config:read'],
          description: String(body.description || '').trim().slice(0, 400),
          createdBy: req.actor!.uid,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        });
        await adminDb.collection('auditLogs').doc(makeId('aud')).set({
          actorId: req.actor!.uid,
          actorEmail: req.actor!.email,
          action: 'register_connected_app',
          entityType: 'connected_app',
          entityId: id,
          details: `Connected app "${name}" (${appUrl}) registered.`,
          createdAtMs: nowMs,
        });
        res.json({ ok: true, id });
      } catch (err) {
        handleControlError(res, err, 'Failed to register connected application.');
      }
    }
  );

  app.patch(
    '/api/control/connected-apps/:id',
    requireControlOrDepartment('api_management', 'edit'),
    async (req: ControlRequest, res: Response) => {
      try {
        const id = String(req.params.id || '').trim();
        const body = (req.body || {}) as { status?: 'active' | 'paused' | 'revoked' };
        if (!['active', 'paused', 'revoked'].includes(String(body.status || ''))) {
          res.status(400).json({ error: 'Invalid connected app status.' });
          return;
        }
        await adminDb.collection('connectedApps').doc(id).update({
          status: body.status,
          updatedAtMs: Date.now(),
        });
        res.json({ ok: true });
      } catch (err) {
        handleControlError(res, err, 'Failed to update connected app.');
      }
    }
  );

  app.post(
    '/api/control/webhooks',
    requireControlOrDepartment('api_management', 'create'),
    async (req: ControlRequest, res: Response) => {
      try {
        const body = (req.body || {}) as {
          name?: string;
          targetUrl?: string;
          events?: string[];
        };
        const name = String(body.name || '').trim().slice(0, 80);
        const targetUrl = String(body.targetUrl || '').trim().slice(0, 300);
        if (name.length < 2 || !isValidHttpUrl(targetUrl)) {
          res.status(400).json({ error: 'Valid webhook name and https:// target URL are required.' });
          return;
        }
        const secret = `whsec_${crypto.randomBytes(20).toString('hex')}`;
        const id = makeId('wh');
        const nowMs = Date.now();
        await adminDb.collection('webhookEndpoints').doc(id).set({
          name,
          targetUrl,
          events: Array.isArray(body.events) && body.events.length > 0 ? body.events.slice(0, 20) : ['withdrawal.updated'],
          enabled: true,
          signingSecretPrefix: `${secret.slice(0, 12)}...`,
          signingSecretHash: sha256(secret),
          createdBy: req.actor!.uid,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        });
        res.json({ ok: true, id, signingSecret: secret });
      } catch (err) {
        handleControlError(res, err, 'Failed to create webhook endpoint.');
      }
    }
  );

  app.patch(
    '/api/control/webhooks/:id',
    requireControlOrDepartment('api_management', 'edit'),
    async (req: ControlRequest, res: Response) => {
      try {
        const id = String(req.params.id || '').trim();
        const body = (req.body || {}) as { enabled?: boolean };
        await adminDb.collection('webhookEndpoints').doc(id).update({
          enabled: Boolean(body.enabled),
          updatedAtMs: Date.now(),
        });
        res.json({ ok: true });
      } catch (err) {
        handleControlError(res, err, 'Failed to update webhook endpoint.');
      }
    }
  );

  // 8. Real System Health Diagnostics (Never fakes green indicators)
  app.get(
    '/api/control/system-health',
    requireVerifiedActor,
    async (req: ControlRequest, res: Response) => {
      const actor = req.actor!;
      const allowed =
        actor.isSuperAdmin ||
        actorCanAccessDepartment(actor, 'activity_logs', 'view') ||
        actorCanAccessDepartment(actor, 'platform_settings', 'view') ||
        actorCanAccessDepartment(actor, 'api_management', 'view');
      if (!allowed) {
        sendApiError(res, 403, 'FORBIDDEN', 'System health telemetry access denied.');
        return;
      }

      const verifyWrite = req.query.write === 'true';
      const [firebaseHealth, providerStatuses, authProbe] = await Promise.all([
        checkAdminFirestoreHealth({ checkWrite: verifyWrite, checkStorage: true }),
        getAllProviderStatuses(false),
        adminAuth
          .listUsers(1)
          .then((listed) => ({
            available: true,
            status: 'connected' as const,
            detail: 'Firebase Admin Auth verified and able to read user directory.',
            sampledUsers: listed.users.length,
          }))
          .catch((authErr: unknown) => ({
            available: false,
            status: 'error' as const,
            detail:
              authErr instanceof Error
                ? authErr.message
                : 'Firebase Admin Auth probe failed.',
            sampledUsers: 0,
          })),
      ]);
      const smtp = readSmtpSettings();
      const reviewTelemetry = getLastSweepTelemetry();

      const bucketName = (
        firebaseHealth.storageBucket ||
        process.env.FIREBASE_STORAGE_BUCKET ||
        process.env.VITE_FIREBASE_STORAGE_BUCKET ||
        `${firebaseHealth.activeProjectId}.firebasestorage.app`
      ).trim();

      let maintenanceModeEnabled = false;
      const operationsTelemetry = {
        readable: false,
        webhookEndpointsTotal: 0,
        webhookEndpointsEnabled: 0,
        webhookFailures24h: 0,
        failedWithdrawalsCount: 0,
        securityWarningsCount: 0,
        activeApiKeysCount: 0,
        activeStaffCount: 0,
      };

      if (firebaseHealth.firestoreReadable) {
        try {
          const dayAgoMs = Date.now() - 24 * 60 * 60 * 1000;
          const [settingsDoc, hooksSnap, hookLogsSnap, wdSnap, secSnap, keysSnap, staffSnap] =
            await Promise.all([
              adminDb.collection('platformSettings').doc('global').get(),
              adminDb.collection('webhookEndpoints').get(),
              adminDb.collection('webhookLogs').get(),
              adminDb.collection('withdrawals').get(),
              adminDb.collection('securityEvents').get(),
              adminDb.collection('apiKeys').get(),
              adminDb.collection('staffMembers').get(),
            ]);

          if (settingsDoc.exists) {
            const maint = (settingsDoc.data()?.maintenanceMode || {}) as Record<string, unknown>;
            maintenanceModeEnabled = Boolean(maint.enabled);
          }

          operationsTelemetry.readable = true;
          operationsTelemetry.webhookEndpointsTotal = hooksSnap.size;
          operationsTelemetry.webhookEndpointsEnabled = hooksSnap.docs.filter(
            (d) => d.data()?.enabled === true
          ).length;
          operationsTelemetry.webhookFailures24h = hookLogsSnap.docs.filter((d) => {
            const data = d.data();
            return data?.status === 'failed' && Number(data?.createdAtMs || 0) >= dayAgoMs;
          }).length;
          operationsTelemetry.failedWithdrawalsCount = wdSnap.docs.filter(
            (d) => d.data()?.status === 'failed'
          ).length;
          operationsTelemetry.securityWarningsCount = secSnap.docs.filter((d) => {
            const sev = d.data()?.severity;
            return sev === 'warning' || sev === 'critical';
          }).length;
          operationsTelemetry.activeApiKeysCount = keysSnap.docs.filter(
            (d) => d.data()?.status === 'active'
          ).length;
          operationsTelemetry.activeStaffCount = staffSnap.docs.filter(
            (d) => d.data()?.status === 'ACTIVE'
          ).length;
        } catch {
          operationsTelemetry.readable = false;
        }
      }

      const missingServerEnv: string[] = [];
      if (!(process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID)) {
        missingServerEnv.push('FIREBASE_PROJECT_ID');
      }
      if (
        !firebaseHealth.hasExplicitServiceAccountJson &&
        !firebaseHealth.hasSplitEnvCredentials &&
        !firebaseHealth.hasGoogleApplicationCredentialsFile
      ) {
        missingServerEnv.push('FIREBASE_SERVICE_ACCOUNT_JSON (or FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY)');
      }
      if (!smtp.configured) {
        missingServerEnv.push('SMTP_HOST / SMTP_USER / SMTP_PASS');
      }

      sendApiSuccess(res, {
        ok: firebaseHealth.firestoreReadable,
        checkedAt: new Date().toISOString(),
        maintenanceModeEnabled,
        firebaseAdmin: firebaseHealth,
        firebaseAuth: authProbe,
        storage: {
          configured: Boolean(bucketName),
          bucketName,
          accessible: firebaseHealth.storageBucketAccessible,
          status:
            firebaseHealth.storageBucketAccessible === false
              ? 'error'
              : bucketName
                ? 'configured'
                : 'not_configured',
        },
        staffApi: {
          available: firebaseHealth.firestoreReadable,
          route: '/api/admin/staff',
        },
        userApi: {
          available: firebaseHealth.firestoreReadable,
          route: '/api/admin/users',
        },
        financeApi: {
          available: firebaseHealth.firestoreReadable,
          route: '/api/admin/withdrawals/:id/review',
        },
        departmentAuthorization: {
          enforced: true,
          mode: 'server_rbac_and_firestore_rules',
          activeStaffCount: operationsTelemetry.activeStaffCount,
        },
        vercelDeployment: {
          isVercel: process.env.VERCEL === '1',
          environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'development',
          region: process.env.VERCEL_REGION || 'local',
          missingServerEnv,
        },
        emailService: {
          configured: smtp.configured,
          host: smtp.host || 'Unconfigured',
          officialEmail: getEmailIdentityConfig().noReplyAddress,
          status: smtp.configured ? 'connected' : 'not_configured',
        },
        paymentProviders: providerStatuses.map((p) => ({
          id: p.id,
          name: p.name,
          statusLabel: p.statusLabel,
          configured: p.configured,
          connected: p.connected,
          detail: p.detail,
        })),
        reviewEngine: reviewTelemetry,
        operationsTelemetry,
      });
    }
  );

  // 9. External Connected Apps Payout API (X-API-Key authenticated, SHA-256 verified, idempotent)
  async function authenticateExternalApiKey(
    req: ControlRequest,
    requiredScope: string
  ): Promise<
    | { ok: true; keyId: string; keyName: string; rateLimitPerMinute: number }
    | { ok: false; status: number; error: string }
  > {
    const rawKey = String(req.headers['x-api-key'] || '').trim();
    if (!rawKey || !rawKey.startsWith('swas_live_')) {
      return { ok: false, status: 401, error: 'Missing or invalid X-API-Key header.' };
    }
    const keyHash = sha256(rawKey);
    const snap = await adminDb
      .collection('apiKeys')
      .where('keyHash', '==', keyHash)
      .limit(1)
      .get();
    if (snap.empty) {
      return { ok: false, status: 401, error: 'Unrecognized API key.' };
    }
    const keyDoc = snap.docs[0];
    const keyData = keyDoc.data()!;
    if (keyData.status !== 'active') {
      return { ok: false, status: 403, error: `API key is ${keyData.status}.` };
    }
    const rateLimit = Number(keyData.rateLimitPerMinute || 120);
    if (!checkApiRateLimit(keyDoc.id, rateLimit)) {
      return { ok: false, status: 429, error: 'API rate limit exceeded for this key.' };
    }
    const scopes = Array.isArray(keyData.scopes) ? (keyData.scopes as string[]) : [];
    if (!scopes.includes(requiredScope) && !scopes.includes('*')) {
      return {
        ok: false,
        status: 403,
        error: `API key lacks required scope "${requiredScope}".`,
      };
    }
    return {
      ok: true,
      keyId: keyDoc.id,
      keyName: String(keyData.name || 'Connected App'),
      rateLimitPerMinute: rateLimit,
    };
  }

  app.post('/api/v1/payouts', async (req: ControlRequest, res: Response) => {
    const startedAt = Date.now();
    try {
      const authRes = await authenticateExternalApiKey(req, 'payouts:create');
      if (authRes.ok === false) {
        res.status(authRes.status).json({ ok: false, error: authRes.error });
        return;
      }

      const body = (req.body || {}) as {
        recipientUserId?: string;
        amountKes?: number;
        currency?: string;
        method?: string;
        institutionId?: string;
        institutionName?: string;
        destination?: string;
        reference?: string;
      };

      const recipientUserId = String(body.recipientUserId || '').trim();
      const amountKes = Math.round(Number(body.amountKes || 0));
      const currency = String(body.currency || 'KES').trim().toUpperCase().slice(0, 8);
      const method = String(body.method || 'Bank Transfer').trim().slice(0, 80);
      const institutionId = String(body.institutionId || '').trim().slice(0, 64);
      const institutionName = String(body.institutionName || method).trim().slice(0, 100);
      const destination = String(body.destination || '').trim().slice(0, 160);
      const idempotencyKey = String(
        req.headers['idempotency-key'] || body.reference || ''
      )
        .trim()
        .slice(0, 120);

      if (!recipientUserId || !/^[a-zA-Z0-9_-]{1,128}$/.test(recipientUserId)) {
        res.status(400).json({ ok: false, error: 'Valid recipientUserId is required.' });
        return;
      }
      if (!Number.isFinite(amountKes) || amountKes < 10) {
        res.status(400).json({ ok: false, error: 'Minimum payout amount is 10.' });
        return;
      }
      if (destination.length < 4) {
        res.status(400).json({ ok: false, error: 'Valid destination account/phone is required.' });
        return;
      }

      const settingsSnap = await adminDb.collection('platformSettings').doc('global').get();
      const minWd = Number(settingsSnap.data()?.financeSettings?.minWithdrawalKes || 100);
      if (amountKes < minWd) {
        res.status(400).json({
          ok: false,
          error: `Requested payout is below platform minimum of ${minWd} ${currency}.`,
        });
        return;
      }

      if (idempotencyKey) {
        const dupSnap = await adminDb
          .collection('withdrawals')
          .where('idempotencyKey', '==', `${authRes.keyId}:${idempotencyKey}`)
          .limit(1)
          .get();
        if (!dupSnap.empty) {
          const existing = dupSnap.docs[0];
          res.json({
            ok: true,
            idempotent: true,
            payoutId: existing.id,
            status: existing.data()?.status,
            amountKes: existing.data()?.amountKes,
            currency: existing.data()?.currency || currency,
          });
          return;
        }
      }

      const payoutId = makeId('wd');
      const refCode = String(body.reference || `EXT-${payoutId.slice(-8).toUpperCase()}`).slice(0, 64);
      const nowMs = Date.now();

      await adminDb.collection('withdrawals').doc(payoutId).set({
        userId: recipientUserId,
        amountKes,
        currency,
        method,
        destination,
        ...(institutionId ? { institutionId } : {}),
        institutionName,
        reference: refCode,
        providerStatus: 'PENDING_ADMIN_VERIFICATION',
        ...(idempotencyKey ? { idempotencyKey: `${authRes.keyId}:${idempotencyKey}` } : {}),
        reviewNotes: `Submitted via External Connected App API key "${authRes.keyName}"`,
        status: 'requested',
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      await Promise.all([
        adminDb.collection('apiKeys').doc(authRes.keyId).update({
          lastUsedAtMs: nowMs,
          updatedAtMs: nowMs,
        }),
        adminDb.collection('apiRequestLogs').doc(makeId('apilog')).set({
          keyId: authRes.keyId,
          appName: authRes.keyName,
          method: 'POST',
          path: '/api/v1/payouts',
          statusCode: 201,
          durationMs: Date.now() - startedAt,
          detail: `Created payout ${payoutId} (${amountKes} ${currency}) for ${recipientUserId}`,
          createdAtMs: nowMs,
        }),
        adminDb.collection('auditLogs').doc(makeId('aud')).set({
          actorId: authRes.keyId,
          actorEmail: `api_key:${authRes.keyName}`,
          action: 'external_api_payout_request',
          entityType: 'withdrawal',
          entityId: payoutId,
          details: `External API payout ${payoutId} (${amountKes} ${currency}) queued for review.`,
          createdAtMs: nowMs,
        }),
      ]);

      void dispatchSignedWebhooks('withdrawal.updated', {
        payoutId,
        userId: recipientUserId,
        amountKes,
        currency,
        status: 'requested',
        reference: refCode,
      });

      res.status(201).json({
        ok: true,
        payoutId,
        reference: refCode,
        status: 'requested',
        amountKes,
        currency,
      });
    } catch (err) {
      handleControlError(res, err, 'Failed to process external payout request.');
    }
  });

  app.get('/api/v1/payouts/:id', async (req: ControlRequest, res: Response) => {
    const startedAt = Date.now();
    try {
      const authRes = await authenticateExternalApiKey(req, 'payouts:read');
      if (authRes.ok === false) {
        res.status(authRes.status).json({ ok: false, error: authRes.error });
        return;
      }
      const payoutId = String(req.params.id || '').trim();
      if (!payoutId) {
        res.status(400).json({ ok: false, error: 'Payout ID required.' });
        return;
      }
      const snap = await adminDb.collection('withdrawals').doc(payoutId).get();
      if (!snap.exists) {
        res.status(404).json({ ok: false, error: 'Payout record not found.' });
        return;
      }
      const data = snap.data()!;
      const nowMs = Date.now();
      await Promise.all([
        adminDb.collection('apiKeys').doc(authRes.keyId).update({
          lastUsedAtMs: nowMs,
          updatedAtMs: nowMs,
        }),
        adminDb.collection('apiRequestLogs').doc(makeId('apilog')).set({
          keyId: authRes.keyId,
          appName: authRes.keyName,
          method: 'GET',
          path: `/api/v1/payouts/${payoutId}`,
          statusCode: 200,
          durationMs: Date.now() - startedAt,
          createdAtMs: nowMs,
        }),
      ]);
      res.json({
        ok: true,
        payout: {
          id: snap.id,
          status: data.status,
          amountKes: data.amountKes,
          currency: data.currency || 'KES',
          method: data.method,
          institutionId: data.institutionId || null,
          reference: data.reference || null,
          providerStatus: data.providerStatus || null,
        },
      });
    } catch (err) {
      handleControlError(res, err, 'Unable to read payout status.');
    }
  });
}
