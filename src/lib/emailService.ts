import {
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { extractApiErrorMessage, parseJsonApiResponse } from './apiClient';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { cleanText } from './validation';
import {
  buildDefaultCategoryStates,
  buildDefaultSubjectTemplates,
  EMAIL_CATEGORY_MAP,
  OFFICIAL_EMAIL_IDENTITY,
  type EmailCategoryId,
  type EmailSurfaceScope,
} from './emailConfig';
import type {
  CentralEmailSettings,
  EmailDeliveryLog,
  EmailDeliveryStatus,
  EmailServiceStatusResponse,
  EmailTemplatePreviewRecord,
} from '../types/marketplace';

function generateEmailLogId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `elog_${ts}_${rand}`;
}

function sortLogsDesc(items: EmailDeliveryLog[]): EmailDeliveryLog[] {
  return [...items].sort((a, b) => {
    const aTime = a.createdAt?.toMillis?.() ?? Number(a.createdAtMs || 0);
    const bTime = b.createdAt?.toMillis?.() ?? Number(b.createdAtMs || 0);
    return bTime - aTime;
  });
}

export function buildDefaultCentralEmailSettings(updatedBy = 'system'): CentralEmailSettings {
  return {
    id: 'central',
    platformName: OFFICIAL_EMAIL_IDENTITY.platformName,
    senderEmail: OFFICIAL_EMAIL_IDENTITY.officialEmail,
    senderName: OFFICIAL_EMAIL_IDENTITY.senderName,
    replyToEmail: OFFICIAL_EMAIL_IDENTITY.replyTo,
    spfStatusLabel: 'Google SPF Managed / Custom Domain Guide Ready',
    dkimStatusLabel: 'Provider DKIM Signing Recommended',
    dmarcStatusLabel: 'DMARC Policy Guidance Available',
    enabledCategories: buildDefaultCategoryStates(),
    subjectTemplates: buildDefaultSubjectTemplates(),
    updatedBy,
  };
}

async function writeEmailDeliveryLog(params: {
  actorId: string;
  surface: EmailSurfaceScope;
  category: string;
  recipientEmail: string;
  subject: string;
  status: EmailDeliveryStatus;
  providerMessageId?: string;
  errorMessage?: string;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified || currentUser.uid !== params.actorId) {
    return;
  }

  const recipientEmail = cleanText(params.recipientEmail, 254);
  const category = cleanText(params.category, 64);
  const subject = cleanText(params.subject, 200) || '[SWAS TASKS] Notification';
  if (recipientEmail.length < 3 || category.length < 2 || subject.length < 2) {
    return;
  }

  const logId = generateEmailLogId();
  const payload: Record<string, unknown> = {
    actorId: currentUser.uid,
    surface: params.surface,
    category,
    recipientEmail,
    senderEmail: OFFICIAL_EMAIL_IDENTITY.officialEmail,
    senderName: OFFICIAL_EMAIL_IDENTITY.senderName,
    replyToEmail: OFFICIAL_EMAIL_IDENTITY.replyTo,
    subject,
    status: params.status,
    createdAt: serverTimestamp(),
  };

  if (params.providerMessageId) {
    const cleanMsgId = cleanText(params.providerMessageId, 200);
    if (cleanMsgId) payload.providerMessageId = cleanMsgId;
  }
  if (params.errorMessage) {
    const cleanErr = cleanText(params.errorMessage, 500);
    if (cleanErr) payload.errorMessage = cleanErr;
  }

  try {
    await setDoc(doc(db, 'emailLogs', logId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `emailLogs/${logId}`);
  }
}

export async function fetchEmailServiceStatus(
  user: User,
  verify = false
): Promise<EmailServiceStatusResponse> {
  const token = await user.getIdToken();
  const url = `/api/email/status${verify ? '?verify=true' : ''}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
  });
  const parsed = await parseJsonApiResponse<
    EmailServiceStatusResponse & { data?: EmailServiceStatusResponse }
  >(res, url);
  return (parsed.data?.configured !== undefined ? parsed.data : parsed) as EmailServiceStatusResponse;
}

export interface EmailDispatchResult {
  sent: boolean;
  status: EmailDeliveryStatus;
  messageId?: string;
  logId?: string;
  error?: string;
}

export async function sendTestEmailFromControlCentre(
  user: User,
  recipientEmail: string
): Promise<EmailDispatchResult> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified || currentUser.uid !== user.uid) {
    return {
      sent: false,
      status: 'FAILED',
      error: 'Active verified administrator session is required.',
    };
  }

  const token = await currentUser.getIdToken();
  const subject = '[SWAS TASKS] Central Control Centre Verification Test Email';
  let result: EmailDispatchResult;
  let serverLogged = false;

  try {
    const res = await fetch('/api/email/test', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ recipientEmail }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      sent?: boolean;
      status?: EmailDeliveryStatus;
      messageId?: string;
      logId?: string;
      error?: unknown;
    };
    serverLogged = Boolean(data.logId);

    if (res.ok && data.sent) {
      result = {
        sent: true,
        status: data.status || 'SENT_TO_PROVIDER',
        messageId: data.messageId,
        logId: data.logId,
      };
    } else {
      result = {
        sent: false,
        status: data.status === 'not_configured' ? 'not_configured' : data.status || 'FAILED',
        logId: data.logId,
        error: extractApiErrorMessage(data, 'EMAIL SERVICE NOT CONFIGURED'),
      };
    }
  } catch (err) {
    result = {
      sent: false,
      status: 'FAILED',
      error: err instanceof Error ? err.message : 'Network error calling email service.',
    };
  }

  if (!serverLogged) {
    await writeEmailDeliveryLog({
      actorId: currentUser.uid,
      surface: 'control_centre',
      category: 'test_email',
      recipientEmail,
      subject,
      status: result.status,
      providerMessageId: result.messageId,
      errorMessage: result.error,
    }).catch(() => undefined);
  }

  return result;
}

export async function dispatchPlatformEmail(params: {
  user?: User | null;
  surface: EmailSurfaceScope;
  category: EmailCategoryId;
  recipientEmail: string;
  subject?: string;
  bodyText: string;
}): Promise<EmailDispatchResult> {
  const activeUser = auth.currentUser;
  const catDef = EMAIL_CATEGORY_MAP[params.category];
  const resolvedSubject = cleanText(
    params.subject || catDef?.defaultSubject || '[SWAS TASKS] Platform Notification',
    200
  );

  if (
    !activeUser ||
    !activeUser.emailVerified ||
    (params.user && params.user.uid !== activeUser.uid) ||
    !params.recipientEmail
  ) {
    return {
      sent: false,
      status: 'FAILED',
      error: 'Verified user session and recipient email are required.',
    };
  }

  let result: EmailDispatchResult;
  let serverLogged = false;
  try {
    const token = await activeUser.getIdToken();
    const res = await fetch('/api/email/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        recipientEmail: params.recipientEmail,
        surface: params.surface,
        category: params.category,
        categoryLabel: catDef?.label || params.category,
        subject: resolvedSubject,
        bodyText: params.bodyText,
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      sent?: boolean;
      status?: EmailDeliveryStatus;
      messageId?: string;
      logId?: string;
      error?: unknown;
    };
    serverLogged = Boolean(data.logId);

    if (res.ok && data.sent) {
      result = {
        sent: true,
        status: data.status || 'SENT_TO_PROVIDER',
        messageId: data.messageId,
        logId: data.logId,
      };
    } else {
      result = {
        sent: false,
        status: data.status === 'not_configured' ? 'not_configured' : data.status || 'FAILED',
        logId: data.logId,
        error: extractApiErrorMessage(data, 'EMAIL SERVICE NOT CONFIGURED'),
      };
    }
  } catch (err) {
    result = {
      sent: false,
      status: 'FAILED',
      error: err instanceof Error ? err.message : 'Unable to reach email service.',
    };
  }

  if (!serverLogged) {
    await writeEmailDeliveryLog({
      actorId: activeUser.uid,
      surface: params.surface,
      category: params.category,
      recipientEmail: params.recipientEmail,
      subject: resolvedSubject,
      status: result.status,
      providerMessageId: result.messageId,
      errorMessage: result.error,
    }).catch(() => undefined);
  }

  return result;
}

export async function triggerServerEmailEvent(
  user: User | null | undefined,
  eventType: string,
  entityId?: string,
  extra?: Record<string, string>
): Promise<void> {
  if (!user || !user.emailVerified) return;
  try {
    const token = await user.getIdToken();
    await fetch('/api/notifications/email-event', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ eventType, entityId, extra }),
    });
  } catch {
    // Non-blocking notification trigger
  }
}

export async function requestAntiEnumerationPasswordReset(
  email: string
): Promise<{ ok: boolean; message: string }> {
  const res = await fetch('/api/auth/password-reset', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email.trim().toLowerCase() }),
  });
  const data = await parseJsonApiResponse<{
    ok?: boolean;
    message?: string;
    data?: { message?: string };
  }>(res, '/api/auth/password-reset');
  return {
    ok: true,
    message:
      data.message ||
      data.data?.message ||
      'If an account with that email address exists, password reset instructions have been sent.',
  };
}

export async function fetchEmailTemplatesPreview(user: User): Promise<{
  identity: {
    noReplyAddress: string;
    displayName: string;
    replyToAddress: string;
  };
  templates: EmailTemplatePreviewRecord[];
}> {
  const token = await user.getIdToken();
  const res = await fetch('/api/admin/email/templates', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
  });
  const parsed = await parseJsonApiResponse<{
    identity?: {
      noReplyAddress: string;
      displayName: string;
      replyToAddress: string;
    };
    templates?: EmailTemplatePreviewRecord[];
    data?: {
      identity: {
        noReplyAddress: string;
        displayName: string;
        replyToAddress: string;
      };
      templates: EmailTemplatePreviewRecord[];
    };
  }>(res, '/api/admin/email/templates');
  return (parsed.data?.templates ? parsed.data : parsed) as {
    identity: {
      noReplyAddress: string;
      displayName: string;
      replyToAddress: string;
    };
    templates: EmailTemplatePreviewRecord[];
  };
}

export async function retryEmailDeliveryLog(
  user: User,
  logId: string
): Promise<EmailDispatchResult> {
  const token = await user.getIdToken();
  const res = await fetch(`/api/admin/email/logs/${encodeURIComponent(logId)}/retry`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await res.json().catch(() => ({}))) as {
    sent?: boolean;
    status?: EmailDeliveryStatus;
    messageId?: string;
    logId?: string;
    error?: unknown;
  };
  if (!res.ok && !data.status) {
    throw new Error(extractApiErrorMessage(data, `Retry failed (${res.status}).`));
  }
  return {
    sent: Boolean(data.sent),
    status: data.status || 'FAILED',
    messageId: data.messageId,
    logId: data.logId || logId,
    error: data.error ? extractApiErrorMessage(data, 'Retry failed.') : undefined,
  };
}

export function subscribeCentralEmailSettings(
  onData: (settings: CentralEmailSettings) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'emailSettings', 'central'),
    (snap) => {
      if (snap.exists()) {
        const data = snap.data() as Omit<CentralEmailSettings, 'id'>;
        onData({ id: snap.id, ...data });
      } else {
        onData(buildDefaultCentralEmailSettings());
      }
    },
    (error) => handleFirestoreError(error, OperationType.GET, 'emailSettings/central')
  );
}

export async function saveCentralEmailSettings(
  adminUid: string,
  payload: {
    spfStatusLabel: string;
    dkimStatusLabel: string;
    dmarcStatusLabel: string;
    enabledCategories: Record<string, boolean>;
    subjectTemplates: Record<string, string>;
  }
): Promise<void> {
  const sanitizedSubjects: Record<string, string> = {};
  for (const [key, val] of Object.entries(payload.subjectTemplates).slice(0, 30)) {
    sanitizedSubjects[cleanText(key, 64)] = cleanText(val, 200);
  }

  const sanitizedToggles: Record<string, boolean> = {};
  for (const [key, val] of Object.entries(payload.enabledCategories).slice(0, 30)) {
    sanitizedToggles[cleanText(key, 64)] = Boolean(val);
  }

  try {
    await setDoc(doc(db, 'emailSettings', 'central'), {
      platformName: OFFICIAL_EMAIL_IDENTITY.platformName,
      senderEmail: OFFICIAL_EMAIL_IDENTITY.officialEmail,
      senderName: OFFICIAL_EMAIL_IDENTITY.senderName,
      replyToEmail: OFFICIAL_EMAIL_IDENTITY.replyTo,
      spfStatusLabel: cleanText(payload.spfStatusLabel, 120) || 'Configured',
      dkimStatusLabel: cleanText(payload.dkimStatusLabel, 120) || 'Configured',
      dmarcStatusLabel: cleanText(payload.dmarcStatusLabel, 120) || 'Configured',
      enabledCategories: sanitizedToggles,
      subjectTemplates: sanitizedSubjects,
      updatedBy: adminUid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'emailSettings/central');
  }
}

export function subscribeEmailLogs(
  onData: (logs: EmailDeliveryLog[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'emailLogs'),
    (snap) => {
      onData(
        sortLogsDesc(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<EmailDeliveryLog, 'id'> & { createdAt?: Timestamp }),
          }))
        )
      );
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'emailLogs')
  );
}
