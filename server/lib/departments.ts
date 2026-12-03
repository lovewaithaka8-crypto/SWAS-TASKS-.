import type { NextFunction, Request, Response } from 'express';
import { type DecodedIdToken } from 'firebase-admin/auth';
import { sendApiError } from './apiResponse';
import { adminAuth, adminDb, isPermissionDeniedError } from './firebaseAdmin';

export const DEFAULT_SUPER_ADMIN_EMAIL = 'sswastasksorg@gmail.com';

export type DepartmentId =
  | 'user_management'
  | 'client_management'
  | 'task_monitoring'
  | 'bids_assignments'
  | 'finance_control'
  | 'api_management'
  | 'activity_logs'
  | 'platform_settings';

export type StaffPermissionAction =
  | 'view'
  | 'create'
  | 'edit'
  | 'approve'
  | 'reject'
  | 'suspend'
  | 'revoke'
  | 'export'
  | 'manage';

export const VALID_DEPARTMENTS = new Set<DepartmentId>([
  'user_management',
  'client_management',
  'task_monitoring',
  'bids_assignments',
  'finance_control',
  'api_management',
  'activity_logs',
  'platform_settings',
]);

export interface ActorStaffProfile {
  uid: string;
  email: string;
  displayName: string;
  phone?: string;
  department: DepartmentId;
  additionalDepartments?: DepartmentId[];
  roleTitle: string;
  permissions: StaffPermissionAction[];
  status: 'INVITED' | 'PENDING_VERIFICATION' | 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
  invitationId?: string;
  workplaceId?: string;
  staffCode?: string;
  activatedBy?: string;
  activatedAtMs?: number;
  suspendedReason?: string;
  createdAtMs: number;
  updatedAtMs: number;
  lastLoginAtMs?: number;
}

export interface ActorContext {
  uid: string;
  email: string;
  emailVerified: boolean;
  isSuperAdmin: boolean;
  staffProfile: ActorStaffProfile | null;
  userDoc: Record<string, unknown> | null;
  iamAvailable: boolean;
}

export interface ControlRequest extends Request {
  authToken?: DecodedIdToken;
  actor?: ActorContext;
}

export function isTokenSuperAdmin(decoded?: DecodedIdToken): boolean {
  if (!decoded || decoded.email_verified !== true || !decoded.email) return false;
  const emailLower = decoded.email.trim().toLowerCase();
  const extraAdmins = (process.env.SUPER_ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return emailLower === DEFAULT_SUPER_ADMIN_EMAIL || extraAdmins.includes(emailLower);
}

export function isRecentAuthToken(decoded?: DecodedIdToken, maxAgeSeconds = 900): boolean {
  if (!decoded || typeof decoded.auth_time !== 'number') return false;
  const nowSec = Math.floor(Date.now() / 1000);
  return nowSec - decoded.auth_time <= maxAgeSeconds;
}

export async function resolveActorContext(decoded: DecodedIdToken): Promise<ActorContext> {
  const uid = decoded.uid;
  const email = String(decoded.email || '').trim().toLowerCase();
  const emailVerified = decoded.email_verified === true;
  // Security rule: never grant Super Admin from an unverified email or custom claim.
  let isSuperAdmin =
    emailVerified && (isTokenSuperAdmin(decoded) || (decoded as Record<string, unknown>).superAdmin === true);
  let staffProfile: ActorStaffProfile | null = null;
  let userDoc: Record<string, unknown> | null = null;
  let iamAvailable = true;

  try {
    const [adminSnap, staffSnap, userSnap] = await Promise.all([
      adminDb.collection('admins').doc(uid).get(),
      adminDb.collection('staffMembers').doc(uid).get(),
      adminDb.collection('users').doc(uid).get(),
    ]);

    if (adminSnap.exists && emailVerified) {
      const adminData = (adminSnap.data() || {}) as Record<string, unknown>;
      if (adminData.enabled !== false) {
        isSuperAdmin = true;
      }
    }
    if (staffSnap.exists) {
      const rawStaff = staffSnap.data() as Partial<ActorStaffProfile>;
      staffProfile = {
        ...(rawStaff as ActorStaffProfile),
        additionalDepartments: Array.isArray(rawStaff.additionalDepartments)
          ? rawStaff.additionalDepartments
          : [],
        permissions: Array.isArray(rawStaff.permissions) ? rawStaff.permissions : ['view'],
      };
    }
    if (userSnap.exists) {
      userDoc = userSnap.data() as Record<string, unknown>;
    }
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      iamAvailable = false;
    } else {
      throw err;
    }
  }

  return {
    uid,
    email,
    emailVerified,
    isSuperAdmin,
    staffProfile,
    userDoc,
    iamAvailable,
  };
}

export function staffHasDepartment(
  staff: ActorStaffProfile | null | undefined,
  dept: DepartmentId
): boolean {
  if (!staff || staff.status !== 'ACTIVE') return false;
  if (staff.department === dept) return true;
  return Array.isArray(staff.additionalDepartments) && staff.additionalDepartments.includes(dept);
}

export function staffHasAction(
  staff: ActorStaffProfile | null | undefined,
  action?: StaffPermissionAction
): boolean {
  if (!staff || staff.status !== 'ACTIVE') return false;
  if (!action || action === 'view') return true;
  if (!Array.isArray(staff.permissions)) return false;
  if (staff.permissions.includes('manage')) return true;
  return staff.permissions.includes(action);
}

export function actorCanAccessDepartment(
  actor: ActorContext | undefined,
  dept: DepartmentId,
  action?: StaffPermissionAction
): boolean {
  if (!actor || !actor.emailVerified) return false;
  if (actor.isSuperAdmin) return true;
  return staffHasDepartment(actor.staffProfile, dept) && staffHasAction(actor.staffProfile, action);
}

export async function requireVerifiedActor(
  req: ControlRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    sendApiError(res, 401, 'MISSING_AUTH_TOKEN', 'Missing Authorization Bearer token.');
    return;
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    sendApiError(res, 401, 'EMPTY_AUTH_TOKEN', 'Empty Authorization token.');
    return;
  }
  let decoded: DecodedIdToken;
  try {
    decoded = await adminAuth.verifyIdToken(token);
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (
      msg.includes('credential') ||
      msg.includes('project id') ||
      msg.includes('metadata server') ||
      msg.includes('access token')
    ) {
      sendApiError(
        res,
        503,
        'FIREBASE_ADMIN_UNAVAILABLE',
        'Backend Firebase Admin SDK credentials are unavailable or misconfigured.'
      );
      return;
    }
    sendApiError(res, 401, 'INVALID_AUTH_TOKEN', 'Invalid or expired Firebase ID token.');
    return;
  }

  if (decoded.email_verified !== true) {
    sendApiError(res, 403, 'EMAIL_NOT_VERIFIED', 'Verified email address is required.');
    return;
  }

  try {
    req.authToken = decoded;
    req.actor = await resolveActorContext(decoded);
    next();
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      sendApiError(
        res,
        503,
        'FIREBASE_ADMIN_IAM_REQUIRED',
        'Backend Firebase Admin SDK lacks permissions on swas-tasks-control-centre.'
      );
      return;
    }
    sendApiError(
      res,
      503,
      'BACKEND_FIRESTORE_UNAVAILABLE',
      'Unable to resolve verified actor permissions from Firestore.'
    );
  }
}

export function requireControlOrDepartment(
  dept: DepartmentId,
  action: StaffPermissionAction = 'view'
) {
  return async (req: ControlRequest, res: Response, next: NextFunction) => {
    await requireVerifiedActor(req, res, () => {
      if (!actorCanAccessDepartment(req.actor, dept, action)) {
        sendApiError(
          res,
          403,
          'DEPARTMENT_FORBIDDEN',
          `Access denied. Requires Super Admin or active ${dept} staff authorization (${action}).`
        );
        return;
      }
      next();
    });
  };
}

export async function requireSuperAdminActor(
  req: ControlRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  await requireVerifiedActor(req, res, () => {
    if (!req.actor?.isSuperAdmin) {
      sendApiError(
        res,
        403,
        'SUPER_ADMIN_REQUIRED',
        'Super Administrator authorization is required for this Central Control Centre action.'
      );
      return;
    }
    next();
  });
}

export function requireRecentAuth(maxAgeSeconds = 900) {
  return (req: ControlRequest, res: Response, next: NextFunction): void => {
    if (!isRecentAuthToken(req.authToken, maxAgeSeconds)) {
      sendApiError(
        res,
        403,
        'REAUTH_REQUIRED',
        'Recent authentication (within 15 minutes) is required before performing this critical security action. Please sign in again.'
      );
      return;
    }
    next();
  };
}
