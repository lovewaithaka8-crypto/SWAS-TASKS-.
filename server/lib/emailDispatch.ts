import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { FieldValue } from 'firebase-admin/firestore';
import { adminAuth, adminDb, isPermissionDeniedError } from './firebaseAdmin';
import {
  EMAIL_TEMPLATE_CATALOG,
  renderBrandedEmailTemplate,
  renderTemplatePreviewHtml,
  type EmailBrandIdentity,
  type EmailTemplateDetailItem,
  type EmailTemplateId,
} from './emailTemplates';

export const PLATFORM_NAME = 'SWAS TASKS';
export const DEFAULT_NO_REPLY_EMAIL = 'noreply@swastasks.org';
export const DEFAULT_REPLY_TO_EMAIL = 'swastaskorg@gmail.com';
export const DEFAULT_APP_URL = 'https://swas-tasks-org.vercel.app';

export type ServerEmailDeliveryStatus =
  | 'QUEUED'
  | 'SENDING'
  | 'SENT_TO_PROVIDER'
  | 'DELIVERED'
  | 'FAILED'
  | 'RETRYING'
  | 'not_configured';

export type NotificationPreferenceChannel = 'bids' | 'messages' | 'payments' | 'mandatory';

export interface SmtpSettings {
  configured: boolean;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
}

export interface EmailServiceIdentity extends EmailBrandIdentity {
  senderHeader: string;
  smtpAuthUser: string;
  usingCustomNoReplyDomain: boolean;
}

export function resolveAppUrl(originHint?: string): string {
  const envUrl = (process.env.APP_URL || '').trim();
  if (envUrl && envUrl !== 'MY_APP_URL' && /^https?:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }
  const cleanOrigin = (originHint || '').trim();
  if (cleanOrigin && /^https?:\/\//i.test(cleanOrigin)) {
    return cleanOrigin.replace(/\/+$/, '');
  }
  return DEFAULT_APP_URL;
}

export function readSmtpSettings(): SmtpSettings {
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();
  const explicitHost = (process.env.SMTP_HOST || '').trim();
  const host = explicitHost || (user && pass ? 'smtp.gmail.com' : '');
  const portRaw = Number(process.env.SMTP_PORT || 465);
  const port = Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 465;
  const secure =
    process.env.SMTP_SECURE !== undefined
      ? process.env.SMTP_SECURE.toLowerCase() === 'true'
      : port === 465;

  return {
    configured: Boolean(host && user && pass),
    host,
    port,
    secure,
    user,
    pass,
  };
}

export function getEmailIdentityConfig(originHint?: string): EmailServiceIdentity {
  const smtp = readSmtpSettings();
  const explicitNoReply = (process.env.EMAIL_NO_REPLY_ADDRESS || '').trim();
  const displayName = (process.env.EMAIL_DISPLAY_NAME || PLATFORM_NAME).trim() || PLATFORM_NAME;
  const replyToAddress =
    (process.env.EMAIL_REPLY_TO || DEFAULT_REPLY_TO_EMAIL).trim() || DEFAULT_REPLY_TO_EMAIL;
  const noReplyAddress = explicitNoReply || DEFAULT_NO_REPLY_EMAIL;
  const appUrl = resolveAppUrl(originHint);
  const logoUrl = `${appUrl}/swas-logo.png`;

  return {
    platformName: PLATFORM_NAME,
    displayName,
    noReplyAddress,
    replyToAddress,
    appUrl,
    logoUrl,
    senderHeader: `"${displayName}" <${noReplyAddress}>`,
    smtpAuthUser: smtp.user,
    usingCustomNoReplyDomain:
      Boolean(explicitNoReply) || noReplyAddress.toLowerCase() === DEFAULT_NO_REPLY_EMAIL,
  };
}

export function buildDnsGuidance(smtp: SmtpSettings, identity = getEmailIdentityConfig()) {
  const domain = identity.noReplyAddress.split('@')[1] || 'swastasks.org';
  return {
    spf: smtp.configured
      ? `SPF: Configure TXT record on ${domain} authorizing ${smtp.host} (e.g. "v=spf1 include:_spf.google.com ~all" for Google Workspace or your transactional SMTP provider's include).`
      : `SPF: Pending SMTP configuration. Publish an SPF TXT record on ${domain} once your SMTP provider is connected.`,
    dkim: smtp.configured
      ? `DKIM: Enable 2048-bit DKIM signing for ${domain} in your SMTP/Workspace provider so "${identity.noReplyAddress}" passes DKIM alignment.`
      : `DKIM: Enable DKIM keys on ${domain} in your transactional email provider or Google Workspace Admin.`,
    dmarc: `DMARC: Publish TXT at _dmarc.${domain} (e.g. "v=DMARC1; p=quarantine; rua=mailto:${identity.replyToAddress}") matching aligned From/Envelope domains.`,
  };
}

export function createSmtpTransporter(cfg: SmtpSettings) {
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
  });
}

export interface EmailTransportSender {
  sendMail(mailOptions: {
    from: string;
    replyTo: string;
    to: string;
    subject: string;
    text: string;
    html: string;
    headers?: Record<string, string>;
  }): Promise<{ messageId?: string; response?: string }>;
}

let customTransportOverride: EmailTransportSender | null = null;

/** Used by automated test suites to inject a deterministic SMTP transport double. */
export function setEmailTransportOverrideForTests(sender: EmailTransportSender | null): void {
  customTransportOverride = sender;
}

export function isValidEmailAddress(email: string): boolean {
  const trimmed = (email || '').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) && trimmed.length <= 254;
}

export interface ResolvedRecipient {
  eligible: boolean;
  uid?: string;
  email: string;
  displayName?: string;
  emailVerified: boolean;
  skipReason?: 'missing_email' | 'invalid_email' | 'email_not_verified' | 'opted_out' | 'account_closed';
}

export async function resolveEmailRecipient(params: {
  uid?: string;
  email?: string;
  channel?: NotificationPreferenceChannel;
  requireVerifiedEmail?: boolean;
}): Promise<ResolvedRecipient> {
  const channel = params.channel || 'mandatory';
  let uid = (params.uid || '').trim() || undefined;
  let email = (params.email || '').trim().toLowerCase();
  let displayName = '';
  let emailVerified = false;
  let userDoc: Record<string, unknown> | null = null;

  if (uid) {
    try {
      const snap = await adminDb.collection('users').doc(uid).get();
      if (snap.exists) {
        userDoc = snap.data() || null;
        if (!email && userDoc?.email) email = String(userDoc.email).trim().toLowerCase();
        if (userDoc?.displayName) displayName = String(userDoc.displayName).trim();
        if (userDoc?.emailVerified === true) emailVerified = true;
      }
    } catch {
      // Fallback to staffMembers/Auth lookup
    }

    if (!email || !displayName) {
      try {
        const staffSnap = await adminDb.collection('staffMembers').doc(uid).get();
        if (staffSnap.exists) {
          const staffData = staffSnap.data() || {};
          if (!email && staffData.email) email = String(staffData.email).trim().toLowerCase();
          if (!displayName && staffData.displayName) displayName = String(staffData.displayName).trim();
        }
      } catch {
        // ignore
      }
    }

    try {
      const authUser = await adminAuth.getUser(uid);
      if (!email && authUser.email) email = authUser.email.trim().toLowerCase();
      if (!displayName && authUser.displayName) displayName = authUser.displayName.trim();
      if (authUser.emailVerified) emailVerified = true;
    } catch {
      // ignore if Firebase Auth lookup unavailable
    }
  } else if (email && isValidEmailAddress(email)) {
    try {
      const authUser = await adminAuth.getUserByEmail(email);
      uid = authUser.uid;
      if (!displayName && authUser.displayName) displayName = authUser.displayName.trim();
      emailVerified = Boolean(authUser.emailVerified);
    } catch {
      // Recipient may be external/unregistered (e.g. pending staff invite); leave uid undefined
    }
    if (uid && !userDoc) {
      try {
        const snap = await adminDb.collection('users').doc(uid).get();
        if (snap.exists) {
          userDoc = snap.data() || null;
          if (!displayName && userDoc?.displayName) displayName = String(userDoc.displayName).trim();
          if (userDoc?.emailVerified === true) emailVerified = true;
        }
      } catch {
        // ignore
      }
    }
  }

  if (!email) {
    return { eligible: false, uid, email: '', displayName, emailVerified, skipReason: 'missing_email' };
  }
  if (!isValidEmailAddress(email)) {
    return { eligible: false, uid, email, displayName, emailVerified, skipReason: 'invalid_email' };
  }
  if (userDoc && String(userDoc.accountStatus || '') === 'CLOSED') {
    return { eligible: false, uid, email, displayName, emailVerified, skipReason: 'account_closed' };
  }
  if (params.requireVerifiedEmail && !emailVerified) {
    return {
      eligible: false,
      uid,
      email,
      displayName,
      emailVerified,
      skipReason: 'email_not_verified',
    };
  }
  if (userDoc && channel !== 'mandatory') {
    if (channel === 'bids' && userDoc.notifyBids === false) {
      return { eligible: false, uid, email, displayName, emailVerified, skipReason: 'opted_out' };
    }
    if (channel === 'messages' && userDoc.notifyMessages === false) {
      return { eligible: false, uid, email, displayName, emailVerified, skipReason: 'opted_out' };
    }
    if (channel === 'payments' && userDoc.notifyPayments === false) {
      return { eligible: false, uid, email, displayName, emailVerified, skipReason: 'opted_out' };
    }
  }

  return {
    eligible: true,
    uid,
    email,
    displayName: displayName || undefined,
    emailVerified,
  };
}

const recentDedupeMemory = new Map<string, number>();

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

export interface DispatchTemplatedEmailParams {
  templateId: EmailTemplateId;
  to?: string;
  recipientUid?: string;
  recipientName?: string;
  channel?: NotificationPreferenceChannel;
  requireVerifiedEmail?: boolean;
  actorId?: string;
  surface?: 'website' | 'control_centre';
  eventType: string;
  category?: string;
  categoryLabel?: string;
  subject: string;
  headline: string;
  introText: string;
  bodyParagraphs?: string[];
  details?: EmailTemplateDetailItem[];
  ctaLabel?: string;
  ctaUrl?: string;
  secondaryNote?: string;
  securityWarning?: string;
  originHint?: string;
  dedupeKey?: string;
  relatedEntityType?: string;
  relatedEntityId?: string;
}

export interface EmailDispatchOutcome {
  sent: boolean;
  queued?: boolean;
  deduped?: boolean;
  skippedReason?: string;
  logId: string;
  notificationId: string;
  status: ServerEmailDeliveryStatus;
  recipientEmail: string;
  senderEmail: string;
  messageId?: string;
  providerResponse?: string;
  error?: string;
}

async function writeOrUpdateEmailLogBestEffort(
  logId: string,
  payload: Record<string, unknown>,
  merge = false
): Promise<void> {
  try {
    const ref = adminDb.collection('emailLogs').doc(logId);
    if (merge) {
      await ref.set(payload, { merge: true });
    } else {
      await ref.set(payload);
    }
  } catch (err) {
    if (!isPermissionDeniedError(err)) {
      // Keep non-blocking so business workflows never crash if log write fails
    }
  }
}

export async function dispatchTemplatedEmail(
  params: DispatchTemplatedEmailParams
): Promise<EmailDispatchOutcome> {
  const identity = getEmailIdentityConfig(params.originHint);
  const logId = makeId('elog');
  const notificationId = makeId('ntf');
  const nowMs = Date.now();
  const surface = params.surface || 'website';
  const category = (params.category || params.templateId).slice(0, 64);

  // 1. Resolve & verify recipient eligibility on server
  const resolved = await resolveEmailRecipient({
    uid: params.recipientUid,
    email: params.to,
    channel: params.channel,
    requireVerifiedEmail: params.requireVerifiedEmail,
  });

  if (!resolved.eligible) {
    return {
      sent: false,
      skippedReason: resolved.skipReason,
      logId,
      notificationId,
      status: 'FAILED',
      recipientEmail: resolved.email,
      senderEmail: identity.noReplyAddress,
      error: `Recipient skipped (${resolved.skipReason || 'ineligible'}).`,
    };
  }

  // 2. Idempotency / deduplication guard
  const dedupeKey = (params.dedupeKey || '').trim().slice(0, 160);
  if (dedupeKey) {
    const lastSeen = recentDedupeMemory.get(dedupeKey);
    if (lastSeen && nowMs - lastSeen < 5 * 60_000) {
      return {
        sent: false,
        deduped: true,
        skippedReason: 'duplicate_event',
        logId,
        notificationId,
        status: 'SENT_TO_PROVIDER',
        recipientEmail: resolved.email,
        senderEmail: identity.noReplyAddress,
      };
    }
    try {
      const existingSnap = await adminDb
        .collection('emailLogs')
        .where('dedupeKey', '==', dedupeKey)
        .limit(1)
        .get();
      if (!existingSnap.empty) {
        const prev = existingSnap.docs[0].data() || {};
        if (prev.status === 'SENT_TO_PROVIDER' || prev.status === 'DELIVERED') {
          recentDedupeMemory.set(dedupeKey, nowMs);
          return {
            sent: false,
            deduped: true,
            skippedReason: 'duplicate_event',
            logId: existingSnap.docs[0].id,
            notificationId: String(prev.notificationId || notificationId),
            status: prev.status as ServerEmailDeliveryStatus,
            recipientEmail: resolved.email,
            senderEmail: identity.noReplyAddress,
          };
        }
      }
    } catch {
      // Ignore if Admin IAM blocked
    }
  }

  const recipientDisplay = params.recipientName || resolved.displayName;
  const rendered = renderBrandedEmailTemplate({
    templateId: params.templateId,
    identity,
    surface,
    recipientName: recipientDisplay,
    subject: params.subject.slice(0, 200),
    categoryLabel: params.categoryLabel || category,
    headline: params.headline,
    introText: params.introText,
    bodyParagraphs: params.bodyParagraphs,
    details: params.details,
    ctaLabel: params.ctaLabel,
    ctaUrl: params.ctaUrl,
    secondaryNote: params.secondaryNote,
    securityWarning: params.securityWarning,
  });

  const storedTemplateParams = {
    templateId: params.templateId,
    surface,
    recipientName: recipientDisplay || '',
    categoryLabel: params.categoryLabel || category,
    headline: params.headline,
    introText: params.introText,
    bodyParagraphs: params.bodyParagraphs || [],
    details: params.details || [],
    ctaLabel: params.ctaLabel || '',
    ctaUrl: params.ctaUrl || '',
    secondaryNote: params.secondaryNote || '',
    securityWarning: params.securityWarning || '',
  };

  // 3. Persist initial QUEUED audit log
  const baseLog: Record<string, unknown> = {
    notificationId,
    actorId: (params.actorId || 'system').slice(0, 128),
    ...(resolved.uid ? { recipientUid: resolved.uid } : {}),
    surface,
    category,
    eventType: params.eventType.slice(0, 80),
    templateId: params.templateId,
    recipientEmail: resolved.email,
    senderEmail: identity.noReplyAddress,
    senderName: identity.displayName,
    replyToEmail: identity.replyToAddress,
    subject: rendered.subject,
    status: 'QUEUED' as ServerEmailDeliveryStatus,
    retryCount: 0,
    attemptAtMs: nowMs,
    createdAtMs: nowMs,
    ...(dedupeKey ? { dedupeKey } : {}),
    ...(params.relatedEntityType ? { relatedEntityType: params.relatedEntityType.slice(0, 64) } : {}),
    ...(params.relatedEntityId ? { relatedEntityId: params.relatedEntityId.slice(0, 128) } : {}),
    templateParams: storedTemplateParams,
    createdAt: FieldValue.serverTimestamp(),
  };
  await writeOrUpdateEmailLogBestEffort(logId, baseLog, false);

  const smtp = readSmtpSettings();
  const transporter = customTransportOverride || (smtp.configured ? createSmtpTransporter(smtp) : null);
  if (!transporter) {
    const errText =
      'EMAIL SERVICE NOT CONFIGURED: Set SMTP_HOST, SMTP_USER, and SMTP_PASS (and EMAIL_NO_REPLY_ADDRESS) in server environment variables.';
    await writeOrUpdateEmailLogBestEffort(
      logId,
      {
        status: 'not_configured',
        errorMessage: errText,
        attemptAtMs: Date.now(),
      },
      true
    );
    return {
      sent: false,
      logId,
      notificationId,
      status: 'not_configured',
      recipientEmail: resolved.email,
      senderEmail: identity.noReplyAddress,
      error: errText,
    };
  }

  await writeOrUpdateEmailLogBestEffort(logId, { status: 'SENDING', attemptAtMs: Date.now() }, true);

  try {
    const info = await transporter.sendMail({
      from: identity.senderHeader,
      replyTo: identity.replyToAddress,
      to: resolved.email,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
      headers: {
        'X-SWAS-Notification-Id': notificationId,
        'X-SWAS-Template-Id': params.templateId,
        'Auto-Submitted': 'auto-generated',
      },
    });

    if (dedupeKey) {
      recentDedupeMemory.set(dedupeKey, Date.now());
    }

    const messageId = String(info?.messageId || '').slice(0, 200);
    const providerResponse = String((info as { response?: string })?.response || 'Accepted by SMTP relay').slice(0, 250);

    await writeOrUpdateEmailLogBestEffort(
      logId,
      {
        status: 'SENT_TO_PROVIDER',
        providerMessageId: messageId,
        providerResponse,
        errorMessage: '',
        attemptAtMs: Date.now(),
      },
      true
    );

    return {
      sent: true,
      logId,
      notificationId,
      status: 'SENT_TO_PROVIDER',
      recipientEmail: resolved.email,
      senderEmail: identity.noReplyAddress,
      messageId,
      providerResponse,
    };
  } catch (err) {
    const errMsg = (err instanceof Error ? err.message : 'SMTP delivery failed.').slice(0, 500);
    await writeOrUpdateEmailLogBestEffort(
      logId,
      {
        status: 'FAILED',
        errorMessage: errMsg,
        attemptAtMs: Date.now(),
      },
      true
    );
    return {
      sent: false,
      logId,
      notificationId,
      status: 'FAILED',
      recipientEmail: resolved.email,
      senderEmail: identity.noReplyAddress,
      error: errMsg,
    };
  }
}

export async function retryEmailDeliveryLog(
  logId: string,
  actorId: string
): Promise<EmailDispatchOutcome> {
  const ref = adminDb.collection('emailLogs').doc(logId);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new Error('Email delivery log entry was not found.');
  }
  const data = snap.data() || {};
  const currentStatus = String(data.status || '');
  if (currentStatus === 'DELIVERED' || currentStatus === 'SENT_TO_PROVIDER') {
    throw new Error(`Email log already has status "${currentStatus}".`);
  }

  const retryCount = Number(data.retryCount || 0) + 1;
  const recipientEmail = String(data.recipientEmail || '').trim();
  const identity = getEmailIdentityConfig();
  const notificationId = String(data.notificationId || makeId('ntf'));
  const stored = (data.templateParams || {}) as Partial<DispatchTemplatedEmailParams>;
  const templateId = (stored.templateId || data.templateId || 'platform_announcement') as EmailTemplateId;

  await ref.set(
    {
      status: 'RETRYING',
      retryCount,
      lastRetryBy: actorId,
      attemptAtMs: Date.now(),
    },
    { merge: true }
  );

  const rendered = renderBrandedEmailTemplate({
    templateId,
    identity,
    surface: (stored.surface || data.surface || 'website') as 'website' | 'control_centre',
    recipientName: stored.recipientName || undefined,
    subject: String(data.subject || '[SWAS TASKS] Notification'),
    categoryLabel: String(stored.categoryLabel || data.category || 'Platform Notification'),
    headline: String(stored.headline || data.subject || 'SWAS TASKS Notification'),
    introText: String(stored.introText || 'Platform notification retry.'),
    bodyParagraphs: Array.isArray(stored.bodyParagraphs) ? stored.bodyParagraphs : [],
    details: Array.isArray(stored.details) ? stored.details : [],
    ctaLabel: stored.ctaLabel || undefined,
    ctaUrl: stored.ctaUrl || undefined,
    secondaryNote: stored.secondaryNote || undefined,
    securityWarning: stored.securityWarning || undefined,
  });

  const smtp = readSmtpSettings();
  const transporter = customTransportOverride || (smtp.configured ? createSmtpTransporter(smtp) : null);
  if (!transporter) {
    const errText =
      'EMAIL SERVICE NOT CONFIGURED: Set SMTP_HOST, SMTP_USER, and SMTP_PASS before retrying.';
    await ref.set(
      {
        status: 'not_configured',
        errorMessage: errText,
        attemptAtMs: Date.now(),
      },
      { merge: true }
    );
    return {
      sent: false,
      logId,
      notificationId,
      status: 'not_configured',
      recipientEmail,
      senderEmail: identity.noReplyAddress,
      error: errText,
    };
  }

  await ref.set({ status: 'SENDING', attemptAtMs: Date.now() }, { merge: true });

  try {
    const info = await transporter.sendMail({
      from: identity.senderHeader,
      replyTo: identity.replyToAddress,
      to: recipientEmail,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
      headers: {
        'X-SWAS-Notification-Id': notificationId,
        'X-SWAS-Template-Id': templateId,
        'X-SWAS-Retry-Attempt': String(retryCount),
        'Auto-Submitted': 'auto-generated',
      },
    });
    const messageId = String(info?.messageId || '').slice(0, 200);
    const providerResponse = String((info as { response?: string })?.response || 'Accepted on retry').slice(0, 250);

    await ref.set(
      {
        status: 'SENT_TO_PROVIDER',
        providerMessageId: messageId,
        providerResponse,
        errorMessage: '',
        attemptAtMs: Date.now(),
      },
      { merge: true }
    );

    return {
      sent: true,
      logId,
      notificationId,
      status: 'SENT_TO_PROVIDER',
      recipientEmail,
      senderEmail: identity.noReplyAddress,
      messageId,
      providerResponse,
    };
  } catch (err) {
    const errMsg = (err instanceof Error ? err.message : 'SMTP retry failed.').slice(0, 500);
    await ref.set(
      {
        status: 'FAILED',
        errorMessage: errMsg,
        attemptAtMs: Date.now(),
      },
      { merge: true }
    );
    return {
      sent: false,
      logId,
      notificationId,
      status: 'FAILED',
      recipientEmail,
      senderEmail: identity.noReplyAddress,
      error: errMsg,
    };
  }
}

export async function applyDeliveryWebhookUpdate(params: {
  providerMessageId?: string;
  notificationId?: string;
  status: 'DELIVERED' | 'FAILED';
  detail?: string;
}): Promise<{ updated: boolean; logId?: string }> {
  let docSnap: FirebaseFirestore.QueryDocumentSnapshot | null = null;
  if (params.notificationId) {
    const q = await adminDb
      .collection('emailLogs')
      .where('notificationId', '==', params.notificationId)
      .limit(1)
      .get();
    if (!q.empty) docSnap = q.docs[0];
  }
  if (!docSnap && params.providerMessageId) {
    const q = await adminDb
      .collection('emailLogs')
      .where('providerMessageId', '==', params.providerMessageId)
      .limit(1)
      .get();
    if (!q.empty) docSnap = q.docs[0];
  }
  if (!docSnap) return { updated: false };

  await docSnap.ref.set(
    {
      status: params.status,
      providerResponse: (params.detail || `Webhook confirmed ${params.status}`).slice(0, 250),
      webhookConfirmedAtMs: Date.now(),
    },
    { merge: true }
  );
  return { updated: true, logId: docSnap.id };
}

/**
 * Convenience helper retaining compatibility with existing operational route calls
 * while routing through the unified branded template engine and emailLogs tracking.
 */
export async function sendOperationalEmailBestEffort(params: {
  to?: string;
  recipientUid?: string;
  recipientName?: string;
  subject: string;
  categoryLabel: string;
  bodyText: string;
  surface?: 'website' | 'control_centre';
  templateId?: EmailTemplateId;
  eventType?: string;
  channel?: NotificationPreferenceChannel;
  ctaLabel?: string;
  ctaUrl?: string;
  details?: EmailTemplateDetailItem[];
  dedupeKey?: string;
  relatedEntityType?: string;
  relatedEntityId?: string;
  actorId?: string;
}): Promise<{
  sent: boolean;
  messageId?: string;
  reason?: string;
  logId?: string;
  status?: ServerEmailDeliveryStatus;
}> {
  const paragraphs = params.bodyText
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const outcome = await dispatchTemplatedEmail({
    templateId: params.templateId || 'platform_announcement',
    to: params.to,
    recipientUid: params.recipientUid,
    recipientName: params.recipientName,
    channel: params.channel || 'mandatory',
    actorId: params.actorId || 'system',
    surface: params.surface || 'website',
    eventType: params.eventType || 'operational_notification',
    category: params.templateId || 'operational_notification',
    categoryLabel: params.categoryLabel,
    subject: params.subject,
    headline: params.subject.replace(/^\[SWAS TASKS[^\]]*\]\s*/i, '') || params.categoryLabel,
    introText: paragraphs[0] || params.bodyText,
    bodyParagraphs: paragraphs.slice(1),
    details: params.details,
    ctaLabel: params.ctaLabel,
    ctaUrl: params.ctaUrl,
    dedupeKey: params.dedupeKey,
    relatedEntityType: params.relatedEntityType,
    relatedEntityId: params.relatedEntityId,
  });

  return {
    sent: outcome.sent,
    messageId: outcome.messageId,
    reason: outcome.error || outcome.skippedReason,
    logId: outcome.logId,
    status: outcome.status,
  };
}

export function listTemplatePreviews(originHint?: string) {
  const identity = getEmailIdentityConfig(originHint);
  return EMAIL_TEMPLATE_CATALOG.map((item) => {
    const rendered = renderTemplatePreviewHtml(item.id, identity);
    return {
      id: item.id,
      label: item.label,
      description: item.description,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    };
  });
}
