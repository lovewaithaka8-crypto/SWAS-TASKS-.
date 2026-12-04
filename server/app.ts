import 'dotenv/config';
import crypto from 'node:crypto';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { type DecodedIdToken } from 'firebase-admin/auth';
import {
  adminAuth,
  adminDb,
  checkAdminFirestoreHealth,
  isPermissionDeniedError,
} from './lib/firebaseAdmin';
import {
  apiGlobalErrorHandler,
  apiJsonEnvelopeMiddleware,
  apiNotFoundHandler,
  sendApiError,
  sendApiSuccess,
} from './lib/apiResponse';
import { registerOperationalRoutes } from './routes/operationalRoutes';
import { registerControlCentreRoutes } from './routes/controlCentreRoutes';
import { registerFileRoutes } from './routes/fileRoutes';
import {
  isTokenSuperAdmin,
  requireControlOrDepartment,
  resolveActorContext,
} from './lib/departments';
import {
  applyDeliveryWebhookUpdate,
  buildDnsGuidance,
  dispatchTemplatedEmail,
  getEmailIdentityConfig,
  isValidEmailAddress,
  listTemplatePreviews,
  PLATFORM_NAME,
  readSmtpSettings,
  retryEmailDeliveryLog,
} from './lib/emailDispatch';
import type { EmailTemplateId } from './lib/emailTemplates';
import { getAllProviderStatuses, getProviderModule } from './providers/index';

const ADMIN_ONLY_CATEGORIES = new Set([
  'general_announcement',
  'staff_invitation',
  'staff_registration',
  'admin_notification',
  'security_alert',
  'cc_account_verification',
  'cc_password_reset',
  'cc_login_alert',
  'department_notification',
  'system_announcement',
  'admin_communication',
]);

const ALLOWED_CATEGORIES = new Set([
  'client_registration',
  'worker_registration',
  'account_verification',
  'password_reset',
  'login_security',
  'task_notification',
  'bid_assignment_notification',
  'payment_notification',
  'withdrawal_notification',
  'customer_support',
  'general_announcement',
  'staff_invitation',
  'staff_registration',
  'admin_notification',
  'security_alert',
  'cc_account_verification',
  'cc_password_reset',
  'cc_login_alert',
  'department_notification',
  'system_announcement',
  'admin_communication',
  'test_email',
]);

interface AuthenticatedRequest extends Request {
  authToken?: DecodedIdToken;
}

const CATEGORY_TO_TEMPLATE: Record<string, EmailTemplateId> = {
  client_registration: 'account_status',
  worker_registration: 'account_status',
  account_verification: 'email_verification',
  password_reset: 'password_reset',
  login_security: 'security_alert',
  task_notification: 'task_notification',
  bid_assignment_notification: 'bid_notification',
  payment_notification: 'wallet_transaction',
  withdrawal_notification: 'withdrawal_update',
  customer_support: 'support_ticket_update',
  general_announcement: 'platform_announcement',
  staff_invitation: 'staff_invitation',
  staff_registration: 'workplace_activation',
  admin_notification: 'platform_announcement',
  security_alert: 'security_alert',
  cc_account_verification: 'workplace_activation',
  cc_password_reset: 'password_reset',
  cc_login_alert: 'security_alert',
  department_notification: 'platform_announcement',
  system_announcement: 'platform_announcement',
  admin_communication: 'platform_announcement',
};

const resetRateBuckets = new Map<string, number[]>();

function checkResetRateLimit(key: string, maxRequests: number, windowMs = 15 * 60_000): boolean {
  const now = Date.now();
  const recent = (resetRateBuckets.get(key) || []).filter((t) => t > now - windowMs);
  if (recent.length >= maxRequests) {
    resetRateBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  resetRateBuckets.set(key, recent);
  return true;
}

async function requireVerifiedAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    sendApiError(res, 401, 'MISSING_AUTH_TOKEN', 'Missing Authorization Bearer token.');
    return;
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    sendApiError(res, 401, 'EMPTY_AUTH_TOKEN', 'Empty Authorization token.');
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    if (decoded.email_verified !== true) {
      sendApiError(res, 403, 'EMAIL_NOT_VERIFIED', 'Email verification is required.');
      return;
    }
    req.authToken = decoded;
    next();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    const isCredentialFailure =
      msg.toLowerCase().includes('credential') || msg.toLowerCase().includes('project id');
    if (isCredentialFailure) {
      sendApiError(
        res,
        503,
        'FIREBASE_ADMIN_UNAVAILABLE',
        'Firebase Admin SDK credentials are unavailable or misconfigured on the backend.'
      );
      return;
    }
    sendApiError(res, 401, 'INVALID_AUTH_TOKEN', 'Invalid or expired authentication token.');
  }
}

const processedIdempotencyKeys = new Map<string, { status: string; message: string; at: number }>();

export function createApiApp(): Express {
  const app = express();
  app.disable('x-powered-by');

  // Ensure every /api/* response (including middleware and legacy handlers) returns structured JSON
  app.use(apiJsonEnvelopeMiddleware);

  // Public runtime health check (safe metadata only, never exposes credentials)
  app.get('/api/health', async (_req: Request, res: Response) => {
    try {
      const health = await checkAdminFirestoreHealth({ checkStorage: true });
      sendApiSuccess(res, {
        status: health.status,
        firebaseConnected: health.firestoreReadable,
        intendedProjectId: health.intendedProjectId,
        activeProjectId: health.activeProjectId,
        activeDatabaseId: health.activeDatabaseId,
        storageBucket: health.storageBucket,
        storageBucketAccessible: health.storageBucketAccessible,
        credentialSource: health.credentialSource,
        matchesIntendedProject: health.matchesIntendedProject,
        detail: health.detail,
        checkedAt: health.checkedAt,
      });
    } catch (err) {
      sendApiError(
        res,
        503,
        'HEALTH_PROBE_FAILED',
        err instanceof Error ? err.message : 'Unable to execute backend health probe.'
      );
    }
  });

  app.get(['/api/v1/platform/status', '/api/platform/status'], async (_req: Request, res: Response) => {
    try {
      const health = await checkAdminFirestoreHealth({ checkStorage: false });
      sendApiSuccess(
        res,
        {
          status: health.status === 'connected' ? 'operational' : health.status,
          site: 'SWAS TASKS',
          platform: 'Central Control Centre',
          firebaseConnected: health.firestoreReadable,
          intendedProjectId: health.intendedProjectId,
          activeProjectId: health.activeProjectId,
          activeDatabaseId: health.activeDatabaseId,
          matchesIntendedProject: health.matchesIntendedProject,
          credentialSource: health.credentialSource,
          endpointsReady: true,
          detail: health.detail,
          checkedAt: health.checkedAt,
        },
        { message: 'SWAS TASKS platform status checked successfully.' }
      );
    } catch (err) {
      sendApiError(
        res,
        503,
        'PLATFORM_STATUS_UNAVAILABLE',
        err instanceof Error ? err.message : 'Unable to resolve platform status.'
      );
    }
  });

  // Raw body parser exclusively for cryptographic webhook signature verification
  app.post(
    '/api/financial/webhooks/:provider',
    express.raw({ type: 'application/json', limit: '128kb' }),
    (req: Request, res: Response) => {
      const providerId = String(req.params.provider || '').trim().toLowerCase();
      const mod = getProviderModule(providerId);
      if (!mod) {
        res.status(404).json({ received: false, error: 'Unsupported payment provider.' });
        return;
      }
      if (!mod.isConfigured()) {
        res.status(503).json({
          received: false,
          error: `${mod.name} webhook secret is not configured.`,
        });
        return;
      }
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
      const check = mod.verifyWebhookSignature(rawBody, req.headers);
      if (!check.verified) {
        res
          .status(401)
          .json({ received: false, error: check.reason || 'Signature verification failed.' });
        return;
      }
      res.json({
        received: true,
        verified: true,
        provider: mod.id,
        eventType: check.eventType || 'verified',
      });
    }
  );

  app.use('/api', express.json({ limit: '128kb' }));

  // Mount Operational Platform Routes (Registration Approval, Dual-Source Tasks, 90m Engine, Ledger, Withdrawals, Reports)
  registerOperationalRoutes(app);

  // Mount Unified Central Control Centre & Staff Workplace Routes
  registerControlCentreRoutes(app);

  // Mount Storage File Metadata Registry Routes
  registerFileRoutes(app);

  app.get(
    '/api/financial/providers/status',
    requireControlOrDepartment('finance_control', 'view'),
    async (req: AuthenticatedRequest, res: Response) => {
      const verify = req.query.verify === 'true';
      const providers = await getAllProviderStatuses(verify);
      res.json({ providers });
    }
  );

  app.post(
    '/api/financial/payouts/initiate',
    requireControlOrDepartment('finance_control', 'approve'),
    async (req: AuthenticatedRequest, res: Response) => {
      const body = (req.body || {}) as {
        providerKey?: string;
        withdrawalId?: string;
        amount?: number;
        currency?: string;
        destination?: string;
        recipientName?: string;
        institutionId?: string;
        idempotencyKey?: string;
        cryptoNetwork?: string;
      };

      const providerKey = String(body.providerKey || '').trim().toLowerCase();
      const idempotencyKey = String(body.idempotencyKey || '').trim();
      const withdrawalId = String(body.withdrawalId || '').trim();
      const amount = Number(body.amount || 0);
      const currency = String(body.currency || 'KES').trim().toUpperCase();
      const destination = String(body.destination || '').trim();
      const recipientName = String(body.recipientName || '').trim();
      const institutionId = String(body.institutionId || '').trim();

      if (
        !withdrawalId ||
        !idempotencyKey ||
        !Number.isFinite(amount) ||
        amount <= 0 ||
        !destination
      ) {
        res.status(400).json({
          dispatched: false,
          error: 'withdrawalId, idempotencyKey, valid amount, and destination are required.',
        });
        return;
      }

      const existingIdem = processedIdempotencyKeys.get(idempotencyKey);
      if (existingIdem) {
        res.status(409).json({
          dispatched: false,
          duplicate: true,
          status: existingIdem.status,
          error: `Duplicate idempotency key detected (${existingIdem.message}).`,
        });
        return;
      }

      const mod = getProviderModule(providerKey);
      if (!mod) {
        res.status(501).json({
          dispatched: false,
          code: 'MANUAL_PAYOUT_REQUIRED',
          status: 'manual_required',
          error:
            'This institution uses manual finance settlement. Mark as paid only after settling externally and recording a real reference.',
        });
        return;
      }

      if (!mod.isConfigured()) {
        res.status(503).json({
          dispatched: false,
          code: 'PROVIDER_NOT_CONFIGURED',
          status: 'not_configured',
          error: `${mod.name} API credentials are not configured on this server.`,
        });
        return;
      }

      const result = await mod.initiatePayout({
        withdrawalId,
        amount,
        currency,
        destination,
        recipientName,
        institutionId,
        idempotencyKey,
        cryptoNetwork: body.cryptoNetwork,
      });

      if (!result.dispatched) {
        res.status(result.status === 'not_configured' ? 503 : 501).json({
          dispatched: false,
          code:
            result.status === 'not_configured'
              ? 'PROVIDER_NOT_CONFIGURED'
              : 'MANUAL_PAYOUT_REQUIRED',
          status: result.status,
          error: result.message,
        });
        return;
      }

      processedIdempotencyKeys.set(idempotencyKey, {
        status: result.status,
        message: result.message,
        at: Date.now(),
      });
      res.json(result);
    }
  );

  app.get(
    '/api/financial/exchange-rates',
    requireVerifiedAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const base = String(req.query.base || 'KES')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z]/g, '');
      const apiKey = (process.env.EXCHANGE_RATE_API_KEY || '').trim();
      if (!apiKey) {
        res.json({
          available: false,
          base,
          reason:
            'No verified exchange rate API is configured. Balances remain strictly isolated in each currency without conversion.',
        });
        return;
      }
      try {
        const resp = await fetch(
          `https://v6.exchangerate-api.com/v6/${encodeURIComponent(apiKey)}/latest/${encodeURIComponent(base)}`
        );
        if (!resp.ok) {
          res.json({
            available: false,
            base,
            reason: `Verified exchange rate source returned HTTP ${resp.status}.`,
          });
          return;
        }
        const data = (await resp.json()) as {
          result?: string;
          conversion_rates?: Record<string, number>;
        };
        if (data.result !== 'success' || !data.conversion_rates) {
          res.json({
            available: false,
            base,
            reason: 'Exchange rate provider response unavailable.',
          });
          return;
        }
        res.json({
          available: true,
          base,
          rates: {
            KES: data.conversion_rates.KES,
            UGX: data.conversion_rates.UGX,
            TZS: data.conversion_rates.TZS,
            RWF: data.conversion_rates.RWF,
            NGN: data.conversion_rates.NGN,
            USD: data.conversion_rates.USD,
          },
          fetchedAt: new Date().toISOString(),
        });
      } catch {
        res.json({
          available: false,
          base,
          reason: 'Unable to reach verified exchange rate source.',
        });
      }
    }
  );

  // Anti-enumeration branded password reset flow (same response whether email exists or not)
  app.post('/api/auth/password-reset', async (req: Request, res: Response) => {
    const email = String((req.body || {}).email || '')
      .trim()
      .toLowerCase();
    if (!isValidEmailAddress(email)) {
      res.status(400).json({ ok: false, error: 'Enter a valid email address.' });
      return;
    }

    const ip = String(req.headers['x-forwarded-for'] || req.ip || 'unknown')
      .split(',')[0]
      .trim();
    const emailHash = crypto.createHash('sha256').update(email).digest('hex').slice(0, 16);
    if (!checkResetRateLimit(`ip:${ip}`, 20) || !checkResetRateLimit(`em:${emailHash}`, 6)) {
      res.status(429).json({
        ok: false,
        error: 'Too many password reset attempts. Please wait 15 minutes before trying again.',
      });
      return;
    }

    const genericSuccess = {
      ok: true,
      message:
        'If an account with that email address exists, password reset instructions have been sent.',
    };

    try {
      const originHint = String(req.headers.origin || '').trim();
      const identity = getEmailIdentityConfig(originHint);
      const userRecord = await adminAuth.getUserByEmail(email).catch(() => null);
      if (userRecord) {
        const resetLink = await adminAuth
          .generatePasswordResetLink(email, { url: `${identity.appUrl}/?page=login` })
          .catch(() => `${identity.appUrl}/?page=forgot-password`);

        await dispatchTemplatedEmail({
          templateId: 'password_reset',
          to: email,
          recipientUid: userRecord.uid,
          recipientName: userRecord.displayName || undefined,
          surface: isTokenSuperAdmin({ email, email_verified: true } as DecodedIdToken)
            ? 'control_centre'
            : 'website',
          eventType: 'password_reset_requested',
          actorId: userRecord.uid,
          originHint,
          subject: '[SWAS TASKS] Password Reset Instructions',
          categoryLabel: 'Password Reset',
          headline: 'Reset Your SWAS TASKS Password',
          introText:
            'We received a request to reset the password for your SWAS TASKS account. Use the button below to choose a new password.',
          details: [
            { label: 'Account Email', value: email },
            { label: 'Portal', value: 'SWAS TASKS Standard Login' },
          ],
          ctaLabel: 'Reset Password',
          ctaUrl: resetLink,
          securityWarning:
            'This reset link expires automatically and works only once. If you did not request a password reset, you can safely ignore this email.',
          relatedEntityType: 'user',
          relatedEntityId: userRecord.uid,
        });
      }
    } catch {
      // Never leak account state or internal failures through HTTP status/messages
    }

    res.json(genericSuccess);
  });

  // Server-side participant-verified transactional email event dispatcher
  app.post(
    '/api/notifications/email-event',
    requireVerifiedAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const actorUid = req.authToken!.uid;
        const originHint = String(req.headers.origin || '').trim();
        const body = (req.body || {}) as {
          eventType?: string;
          entityId?: string;
          extra?: Record<string, string>;
        };
        const eventType = String(body.eventType || '').trim();
        const entityId = String(body.entityId || '').trim();
        const extra = body.extra || {};

        if (!eventType) {
          res.status(400).json({ ok: false, error: 'eventType is required.' });
          return;
        }

        if (eventType === 'login_security' || eventType === 'account_registered') {
          const outcome = await dispatchTemplatedEmail({
            templateId: eventType === 'login_security' ? 'security_alert' : 'account_status',
            recipientUid: actorUid,
            surface: 'website',
            eventType,
            actorId: actorUid,
            originHint,
            subject:
              eventType === 'login_security'
                ? '[SWAS TASKS] New Sign-In Activity'
                : '[SWAS TASKS] Welcome — Account Registered',
            categoryLabel:
              eventType === 'login_security' ? 'Login Security Notification' : 'Account Registration',
            headline:
              eventType === 'login_security'
                ? 'New Sign-In Detected on Your Account'
                : 'Welcome to SWAS TASKS',
            introText:
              eventType === 'login_security'
                ? 'A new sign-in session was established for your SWAS TASKS account.'
                : 'Your SWAS TASKS account has been registered and is entering verification.',
            details: extra.role ? [{ label: 'Workspace Role', value: String(extra.role) }] : [],
            ctaLabel: 'Open Dashboard',
            ctaUrl: '/?page=login',
            dedupeKey: `${eventType}:${actorUid}:${Math.floor(Date.now() / 60_000)}`,
          });
          res.json({ ok: true, sent: outcome.sent, status: outcome.status, logId: outcome.logId });
          return;
        }

        if (eventType === 'task_created' && entityId) {
          const taskSnap = await adminDb.collection('tasks').doc(entityId).get();
          if (!taskSnap.exists || taskSnap.data()?.clientId !== actorUid) {
            res.status(403).json({ ok: false, error: 'Unauthorized task notification request.' });
            return;
          }
          const task = taskSnap.data()!;
          const outcome = await dispatchTemplatedEmail({
            templateId: 'task_notification',
            recipientUid: actorUid,
            surface: 'website',
            eventType,
            actorId: actorUid,
            originHint,
            subject: `[SWAS TASKS] Task Published: ${String(task.title || entityId)}`,
            categoryLabel: 'Task Notification',
            headline: 'Your Task Is Live on SWAS TASKS',
            introText: `Your task "${String(task.title)}" has been published and is ready to receive worker proposals.`,
            details: [
              { label: 'Category', value: String(task.category || '') },
              {
                label: 'Budget',
                value: `KES ${Number(task.budgetKes || 0).toLocaleString('en-KE')}`,
              },
              { label: 'Deadline', value: String(task.deadline || '') },
            ],
            ctaLabel: 'Manage Tasks',
            ctaUrl: '/?page=manage-tasks',
            dedupeKey: `task_created:${entityId}`,
            relatedEntityType: 'task',
            relatedEntityId: entityId,
          });
          res.json({ ok: true, sent: outcome.sent, status: outcome.status, logId: outcome.logId });
          return;
        }

        if (eventType === 'bid_submitted' && entityId) {
          const bidSnap = await adminDb.collection('bids').doc(entityId).get();
          if (!bidSnap.exists || bidSnap.data()?.workerId !== actorUid) {
            res.status(403).json({ ok: false, error: 'Unauthorized bid notification request.' });
            return;
          }
          const bid = bidSnap.data()!;
          const outcome = await dispatchTemplatedEmail({
            templateId: 'bid_notification',
            recipientUid: String(bid.clientId),
            channel: 'bids',
            surface: 'website',
            eventType,
            actorId: actorUid,
            originHint,
            subject: `[SWAS TASKS] New Bid Received: ${String(bid.taskTitle || '')}`,
            categoryLabel: 'Bid Received',
            headline: 'A Worker Submitted a Proposal on Your Task',
            introText: `${String(bid.workerName || 'A worker')} submitted a bid of KES ${Number(
              bid.amountKes || 0
            ).toLocaleString('en-KE')} for "${String(bid.taskTitle)}".`,
            details: [
              { label: 'Task', value: String(bid.taskTitle || '') },
              {
                label: 'Bid Amount',
                value: `KES ${Number(bid.amountKes || 0).toLocaleString('en-KE')}`,
              },
              { label: 'Delivery', value: `${Number(bid.deliveryDays || 1)} day(s)` },
            ],
            ctaLabel: 'Review Bids',
            ctaUrl: '/?page=received-bids',
            dedupeKey: `bid_submitted:${entityId}`,
            relatedEntityType: 'bid',
            relatedEntityId: entityId,
          });
          res.json({ ok: true, sent: outcome.sent, status: outcome.status, logId: outcome.logId });
          return;
        }

        if ((eventType === 'bid_accepted' || eventType === 'bid_rejected') && entityId) {
          const bidSnap = await adminDb.collection('bids').doc(entityId).get();
          if (!bidSnap.exists || bidSnap.data()?.clientId !== actorUid) {
            res.status(403).json({ ok: false, error: 'Unauthorized bid decision email request.' });
            return;
          }
          const bid = bidSnap.data()!;
          const accepted = eventType === 'bid_accepted';
          const outcome = await dispatchTemplatedEmail({
            templateId: 'bid_notification',
            recipientUid: String(bid.workerId),
            channel: 'bids',
            surface: 'website',
            eventType,
            actorId: actorUid,
            originHint,
            subject: accepted
              ? `[SWAS TASKS] Bid Accepted: ${String(bid.taskTitle)}`
              : `[SWAS TASKS] Bid Update: ${String(bid.taskTitle)}`,
            categoryLabel: accepted ? 'Assignment Awarded' : 'Bid Status Update',
            headline: accepted ? 'Your Bid Was Accepted!' : 'Your Bid Was Not Selected',
            introText: accepted
              ? `Congratulations! The client accepted your bid of KES ${Number(
                  bid.amountKes || 0
                ).toLocaleString('en-KE')} for "${String(bid.taskTitle)}".`
              : `Your bid on "${String(bid.taskTitle)}" was declined by the client.`,
            details: [
              { label: 'Task', value: String(bid.taskTitle || '') },
              { label: 'Amount', value: `KES ${Number(bid.amountKes || 0).toLocaleString('en-KE')}` },
            ],
            ctaLabel: accepted ? 'Open My Assignments' : 'Browse Open Tasks',
            ctaUrl: accepted ? '/?page=my-assignments' : '/?page=browse-tasks',
            dedupeKey: `${eventType}:${entityId}`,
            relatedEntityType: 'bid',
            relatedEntityId: entityId,
          });
          res.json({ ok: true, sent: outcome.sent, status: outcome.status, logId: outcome.logId });
          return;
        }

        if (
          (eventType === 'assignment_submitted' ||
            eventType === 'revision_requested' ||
            eventType === 'work_approved') &&
          entityId
        ) {
          const asnSnap = await adminDb.collection('assignments').doc(entityId).get();
          if (!asnSnap.exists) {
            res.status(404).json({ ok: false, error: 'Assignment not found.' });
            return;
          }
          const asn = asnSnap.data()!;
          const isSubmitted = eventType === 'assignment_submitted';
          if (isSubmitted && asn.workerId !== actorUid) {
            res.status(403).json({ ok: false, error: 'Only assigned worker can notify submission.' });
            return;
          }
          if (!isSubmitted && asn.clientId !== actorUid) {
            res.status(403).json({ ok: false, error: 'Only client can notify review decision.' });
            return;
          }
          const targetUid = isSubmitted ? String(asn.clientId) : String(asn.workerId);
          const templateId: EmailTemplateId =
            eventType === 'work_approved' ? 'wallet_transaction' : 'bid_notification';
          const outcome = await dispatchTemplatedEmail({
            templateId,
            recipientUid: targetUid,
            channel: eventType === 'work_approved' ? 'payments' : 'bids',
            surface: 'website',
            eventType,
            actorId: actorUid,
            originHint,
            subject:
              eventType === 'assignment_submitted'
                ? `[SWAS TASKS] Work Submitted for Review: ${String(asn.taskTitle)}`
                : eventType === 'revision_requested'
                  ? `[SWAS TASKS] Revision Requested: ${String(asn.taskTitle)}`
                  : `[SWAS TASKS] Work Approved (+KES ${Number(asn.agreedKes || 0)})`,
            categoryLabel:
              eventType === 'work_approved' ? 'Payment Pending Settlement' : 'Assignment Progress',
            headline:
              eventType === 'assignment_submitted'
                ? 'Deliverable Submitted for Your Review'
                : eventType === 'revision_requested'
                  ? 'Client Requested Deliverable Revisions'
                  : 'Your Assignment Work Was Approved',
            introText:
              eventType === 'assignment_submitted'
                ? `${String(asn.workerName || 'Worker')} submitted completed work for "${String(asn.taskTitle)}".`
                : eventType === 'revision_requested'
                  ? `The client requested revisions on "${String(asn.taskTitle)}". Feedback: ${String(
                      asn.clientFeedback || ''
                    )}`
                  : `Your work on "${String(asn.taskTitle)}" was approved. KES ${Number(
                      asn.agreedKes || 0
                    ).toLocaleString('en-KE')} is queued for settlement confirmation.`,
            details: [
              { label: 'Task', value: String(asn.taskTitle || '') },
              { label: 'Amount', value: `KES ${Number(asn.agreedKes || 0).toLocaleString('en-KE')}` },
            ],
            ctaLabel:
              eventType === 'assignment_submitted'
                ? 'Review Deliverable'
                : eventType === 'work_approved'
                  ? 'Open My Wallet'
                  : 'View Assignment',
            ctaUrl:
              eventType === 'assignment_submitted'
                ? '/?page=active-projects'
                : eventType === 'work_approved'
                  ? '/?page=wallet'
                  : '/?page=my-assignments',
            relatedEntityType: 'assignment',
            relatedEntityId: entityId,
          });
          res.json({ ok: true, sent: outcome.sent, status: outcome.status, logId: outcome.logId });
          return;
        }

        if (eventType === 'support_ticket_created' && entityId) {
          const ticketSnap = await adminDb.collection('supportTickets').doc(entityId).get();
          if (!ticketSnap.exists || ticketSnap.data()?.userId !== actorUid) {
            res.status(403).json({ ok: false, error: 'Unauthorized support ticket notification.' });
            return;
          }
          const ticket = ticketSnap.data()!;
          const outcome = await dispatchTemplatedEmail({
            templateId: 'support_ticket_update',
            recipientUid: actorUid,
            surface: 'website',
            eventType,
            actorId: actorUid,
            originHint,
            subject: `[SWAS TASKS] Support Ticket Received: ${String(ticket.subject || entityId)}`,
            categoryLabel: 'Customer Support',
            headline: 'We Received Your Support Request',
            introText: `Your support ticket "${String(ticket.subject)}" (${String(
              ticket.category || 'General'
            )}) has been logged for review.`,
            details: [
              { label: 'Ticket ID', value: entityId },
              { label: 'Category', value: String(ticket.category || 'General') },
            ],
            ctaLabel: 'Open Support Center',
            ctaUrl: '/?page=support',
            dedupeKey: `ticket_created:${entityId}`,
            relatedEntityType: 'support_ticket',
            relatedEntityId: entityId,
          });
          res.json({ ok: true, sent: outcome.sent, status: outcome.status, logId: outcome.logId });
          return;
        }

        res.status(400).json({ ok: false, error: 'Unsupported eventType or missing entityId.' });
      } catch (err) {
        if (isPermissionDeniedError(err)) {
          res.status(200).json({ ok: false, skippedIam: true });
          return;
        }
        res.status(500).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Unable to process email notification event.',
        });
      }
    }
  );

  app.get(
    '/api/email/status',
    requireControlOrDepartment('platform_settings', 'view'),
    async (req: AuthenticatedRequest, res: Response) => {
      const smtp = readSmtpSettings();
      const identity = getEmailIdentityConfig(String(req.headers.origin || ''));
      const shouldVerify = req.query.verify === 'true';

      if (!smtp.configured) {
        res.json({
          configured: false,
          statusLabel: 'EMAIL SERVICE NOT CONFIGURED',
          officialEmail: identity.noReplyAddress,
          senderName: identity.displayName,
          replyTo: identity.replyToAddress,
          smtpHostLabel: 'Not configured',
          verificationStatus: 'not_configured',
          verificationDetail:
            'EMAIL SERVICE NOT CONFIGURED: Set SMTP_HOST, SMTP_USER, SMTP_PASS, EMAIL_NO_REPLY_ADDRESS, and EMAIL_REPLY_TO in server environment variables.',
          dnsGuidance: buildDnsGuidance(smtp, identity),
        });
        return;
      }

      let verificationStatus: 'verified' | 'unverified' = 'unverified';
      let verificationDetail = `SMTP credentials loaded for ${smtp.host}:${smtp.port}. Sender identity: ${identity.displayName} <${identity.noReplyAddress}> (SMTP auth user: ${smtp.user}).`;

      if (shouldVerify) {
        try {
          const { createSmtpTransporter } = await import('./lib/emailDispatch');
          const transporter = createSmtpTransporter(smtp);
          await transporter.verify();
          verificationStatus = 'verified';
          verificationDetail = `Live SMTP handshake verified with ${smtp.host}:${smtp.port}. Configured sender: ${identity.displayName} <${identity.noReplyAddress}>.`;
        } catch (err) {
          verificationStatus = 'unverified';
          verificationDetail = `SMTP verification failed: ${
            err instanceof Error ? err.message : 'Unable to reach SMTP server.'
          }`;
        }
      }

      res.json({
        configured: true,
        statusLabel: 'CONNECTED',
        officialEmail: identity.noReplyAddress,
        senderName: identity.displayName,
        replyTo: identity.replyToAddress,
        smtpHostLabel: `${smtp.host}:${smtp.port}`,
        verificationStatus,
        verificationDetail,
        dnsGuidance: buildDnsGuidance(smtp, identity),
      });
    }
  );

  app.get(
    '/api/admin/email/templates',
    requireControlOrDepartment('platform_settings', 'view'),
    (req: AuthenticatedRequest, res: Response) => {
      const originHint = String(req.headers.origin || '').trim();
      res.json({
        ok: true,
        identity: getEmailIdentityConfig(originHint),
        templates: listTemplatePreviews(originHint),
      });
    }
  );

  app.post(
    '/api/admin/email/logs/:logId/retry',
    requireControlOrDepartment('platform_settings', 'edit'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const logId = String(req.params.logId || '').trim();
        if (!logId) {
          res.status(400).json({ ok: false, error: 'Email log ID is required.' });
          return;
        }
        const outcome = await retryEmailDeliveryLog(logId, req.authToken!.uid);
        res.status(outcome.sent ? 200 : outcome.status === 'not_configured' ? 503 : 502).json({
          ok: outcome.sent,
          ...outcome,
        });
      } catch (err) {
        res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Retry failed.',
        });
      }
    }
  );

  app.post('/api/email/webhooks/delivery', async (req: Request, res: Response) => {
    const secret = (process.env.EMAIL_WEBHOOK_SECRET || '').trim();
    const provided = String(req.headers['x-email-webhook-secret'] || '').trim();
    if (
      !secret ||
      provided.length !== secret.length ||
      !crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(secret))
    ) {
      res.status(401).json({ ok: false, error: 'Unauthorized email delivery webhook.' });
      return;
    }
    const body = (req.body || {}) as {
      notificationId?: string;
      providerMessageId?: string;
      status?: 'DELIVERED' | 'FAILED';
      detail?: string;
    };
    const nextStatus = body.status === 'DELIVERED' ? 'DELIVERED' : 'FAILED';
    const updated = await applyDeliveryWebhookUpdate({
      notificationId: body.notificationId,
      providerMessageId: body.providerMessageId,
      status: nextStatus,
      detail: body.detail,
    });
    res.json({ ok: updated.updated, ...updated });
  });

  app.post(
    '/api/email/test',
    requireControlOrDepartment('platform_settings', 'edit'),
    async (req: AuthenticatedRequest, res: Response) => {
      const body = (req.body || {}) as {
        recipientEmail?: string;
        subject?: string;
        message?: string;
      };
      const recipientEmail = (body.recipientEmail || '').trim();
      if (!isValidEmailAddress(recipientEmail)) {
        res.status(400).json({
          sent: false,
          status: 'FAILED',
          error: 'Provide a valid recipient email address for the test email.',
        });
        return;
      }

      const originHint = String(req.headers.origin || '').trim();
      const identity = getEmailIdentityConfig(originHint);
      const subject = (body.subject || `[${PLATFORM_NAME}] Central Control Centre Test Email`)
        .trim()
        .slice(0, 200);
      const messageText = (
        body.message ||
        `This is a verification test email dispatched from SWAS TASKS Central Control Centre.`
      )
        .trim()
        .slice(0, 4000);

      const outcome = await dispatchTemplatedEmail({
        templateId: 'platform_announcement',
        to: recipientEmail,
        surface: 'control_centre',
        eventType: 'admin_test_email',
        category: 'test_email',
        categoryLabel: 'Central Email Verification Test',
        actorId: req.authToken!.uid,
        originHint,
        subject,
        headline: 'Central Email Delivery Verification Test',
        introText: messageText,
        details: [
          { label: 'Sender Identity', value: `${identity.displayName} <${identity.noReplyAddress}>` },
          { label: 'Reply-To', value: identity.replyToAddress },
          { label: 'Triggered By', value: req.authToken?.email || 'Super Administrator' },
        ],
        ctaLabel: 'Open Central Control Centre',
        ctaUrl: '/?page=login',
      });

      const httpCode = outcome.sent ? 200 : outcome.status === 'not_configured' ? 503 : 502;
      res.status(httpCode).json(outcome);
    }
  );

  app.post(
    '/api/email/send',
    requireVerifiedAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const body = (req.body || {}) as {
        recipientEmail?: string;
        surface?: 'website' | 'control_centre';
        category?: string;
        categoryLabel?: string;
        templateId?: EmailTemplateId;
        subject?: string;
        bodyText?: string;
      };

      const recipientEmail = (body.recipientEmail || '').trim();
      const surface = body.surface === 'control_centre' ? 'control_centre' : 'website';
      const category = (body.category || '').trim();
      const categoryLabel = (body.categoryLabel || category || 'Platform Notification')
        .trim()
        .slice(0, 120);
      const subject = (body.subject || '').trim().slice(0, 200);
      const bodyText = (body.bodyText || '').trim().slice(0, 4000);

      if (!isValidEmailAddress(recipientEmail)) {
        res.status(400).json({
          sent: false,
          status: 'FAILED',
          error: 'Invalid recipient email address.',
        });
        return;
      }

      if (!ALLOWED_CATEGORIES.has(category)) {
        res.status(400).json({
          sent: false,
          status: 'FAILED',
          error: 'Unsupported email notification category.',
        });
        return;
      }

      const requiresAdmin = surface === 'control_centre' || ADMIN_ONLY_CATEGORIES.has(category);
      if (requiresAdmin) {
        const actor = req.authToken ? await resolveActorContext(req.authToken) : null;
        const canSendControlEmail = Boolean(
          actor?.isSuperAdmin || actor?.staffProfile?.status === 'ACTIVE'
        );
        if (!canSendControlEmail) {
          res.status(403).json({
            sent: false,
            status: 'FAILED',
            error:
              'Administrator or active staff permissions are required to send Control Centre emails.',
          });
          return;
        }
      }

      if (subject.length < 2 || bodyText.length < 2) {
        res.status(400).json({
          sent: false,
          status: 'FAILED',
          error: 'Subject and message body are required.',
        });
        return;
      }

      const templateId =
        body.templateId || CATEGORY_TO_TEMPLATE[category] || 'platform_announcement';
      const paragraphs = bodyText
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean);

      const outcome = await dispatchTemplatedEmail({
        templateId,
        to: recipientEmail,
        surface,
        eventType: category,
        category,
        categoryLabel,
        actorId: req.authToken!.uid,
        originHint: String(req.headers.origin || '').trim(),
        subject,
        headline: subject.replace(/^\[SWAS TASKS[^\]]*\]\s*/i, '') || categoryLabel,
        introText: paragraphs[0] || bodyText,
        bodyParagraphs: paragraphs.slice(1),
        ctaLabel: 'Open SWAS TASKS',
        ctaUrl: '/?page=login',
      });

      const httpCode = outcome.sent ? 200 : outcome.status === 'not_configured' ? 503 : 502;
      res.status(httpCode).json(outcome);
    }
  );

  // Any unmatched /api/* route MUST return JSON 404 (never fall through to SPA HTML)
  app.all('/api/*', apiNotFoundHandler);
  app.all('/api', apiNotFoundHandler);

  // Global API error middleware ensuring malformed JSON / runtime errors emit JSON, never HTML
  app.use(apiGlobalErrorHandler);

  return app;
}
