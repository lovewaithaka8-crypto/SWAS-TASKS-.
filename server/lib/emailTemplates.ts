export type EmailTemplateId =
  | 'email_verification'
  | 'password_reset'
  | 'staff_invitation'
  | 'workplace_activation'
  | 'account_status'
  | 'task_notification'
  | 'bid_notification'
  | 'wallet_transaction'
  | 'withdrawal_update'
  | 'security_alert'
  | 'support_ticket_update'
  | 'platform_announcement';

export interface EmailTemplateDetailItem {
  label: string;
  value: string;
}

export interface EmailBrandIdentity {
  platformName: string;
  displayName: string;
  noReplyAddress: string;
  replyToAddress: string;
  appUrl: string;
  logoUrl: string;
}

export interface RenderBrandedTemplateInput {
  templateId: EmailTemplateId;
  identity: EmailBrandIdentity;
  surface?: 'website' | 'control_centre';
  recipientName?: string;
  subject: string;
  categoryLabel: string;
  headline: string;
  introText: string;
  bodyParagraphs?: string[];
  details?: EmailTemplateDetailItem[];
  ctaLabel?: string;
  ctaUrl?: string;
  secondaryNote?: string;
  securityWarning?: string;
}

export interface RenderedEmailOutput {
  templateId: EmailTemplateId;
  subject: string;
  html: string;
  text: string;
}

export function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeActionUrl(rawUrl: string | undefined, appUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/')) {
    const base = appUrl.replace(/\/+$/, '');
    return `${base}${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

const TEMPLATE_ACCENTS: Record<
  EmailTemplateId,
  { badgeBg: string; badgeText: string; ctaBg: string; tag: string }
> = {
  email_verification: {
    badgeBg: '#E9F2FF',
    badgeText: '#1265C8',
    ctaBg: '#15966B',
    tag: 'Verify Your Email',
  },
  password_reset: {
    badgeBg: '#FEF6E7',
    badgeText: '#B7791F',
    ctaBg: '#1265C8',
    tag: 'Account Recovery',
  },
  staff_invitation: {
    badgeBg: '#E9F2FF',
    badgeText: '#1265C8',
    ctaBg: '#15966B',
    tag: 'Official Staff Invitation',
  },
  workplace_activation: {
    badgeBg: '#ECFDF5',
    badgeText: '#15966B',
    ctaBg: '#15966B',
    tag: 'Department Workplace Access',
  },
  account_status: {
    badgeBg: '#ECFDF5',
    badgeText: '#15966B',
    ctaBg: '#1265C8',
    tag: 'Account Status Update',
  },
  task_notification: {
    badgeBg: '#E9F2FF',
    badgeText: '#1265C8',
    ctaBg: '#1265C8',
    tag: 'Task Marketplace Update',
  },
  bid_notification: {
    badgeBg: '#E9F2FF',
    badgeText: '#1265C8',
    ctaBg: '#15966B',
    tag: 'Bids & Assignments',
  },
  wallet_transaction: {
    badgeBg: '#ECFDF5',
    badgeText: '#15966B',
    ctaBg: '#15966B',
    tag: 'SWAS Wallet Ledger',
  },
  withdrawal_update: {
    badgeBg: '#ECFDF5',
    badgeText: '#15966B',
    ctaBg: '#1265C8',
    tag: 'SWAS Finance Payouts',
  },
  security_alert: {
    badgeBg: '#FEF2F2',
    badgeText: '#D34552',
    ctaBg: '#102B50',
    tag: 'Security Alert',
  },
  support_ticket_update: {
    badgeBg: '#E9F2FF',
    badgeText: '#1265C8',
    ctaBg: '#1265C8',
    tag: 'Support & Disputes',
  },
  platform_announcement: {
    badgeBg: '#E9F2FF',
    badgeText: '#102B50',
    ctaBg: '#1265C8',
    tag: 'Platform Notice',
  },
};

export function renderBrandedEmailTemplate(input: RenderBrandedTemplateInput): RenderedEmailOutput {
  const accent = TEMPLATE_ACCENTS[input.templateId] || TEMPLATE_ACCENTS.platform_announcement;
  const appBase = sanitizeActionUrl(input.identity.appUrl, 'https://swas-tasks-org.vercel.app') || 'https://swas-tasks-org.vercel.app';
  const resolvedLogoUrl = sanitizeActionUrl(input.identity.logoUrl || '/swas-logo.png', appBase);
  const safeCtaUrl = sanitizeActionUrl(input.ctaUrl, appBase);
  const surfaceBanner =
    input.surface === 'control_centre'
      ? 'SWAS TASKS CENTRAL CONTROL CENTRE'
      : 'SWAS TASKS OFFICIAL PLATFORM NOTIFICATION';

  const safeSubject = escapeHtml(input.subject);
  const safeCategory = escapeHtml(input.categoryLabel || accent.tag);
  const safeHeadline = escapeHtml(input.headline);
  const safeGreeting = input.recipientName
    ? `Hello ${escapeHtml(input.recipientName)},`
    : 'Hello,';
  const safeIntro = escapeHtml(input.introText).replace(/\r?\n/g, '<br />');
  const paragraphsHtml = (input.bodyParagraphs || [])
    .filter((p) => String(p || '').trim().length > 0)
    .map(
      (p) =>
        `<p style="margin:0 0 14px;font-size:14px;line-height:1.65;color:#42556F;">${escapeHtml(
          p
        ).replace(/\r?\n/g, '<br />')}</p>`
    )
    .join('');

  const validDetails = (input.details || []).filter(
    (item) => String(item.label || '').trim() && String(item.value || '').trim()
  );

  const detailsBoxHtml =
    validDetails.length > 0
      ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:18px 0;background:#F3F6FA;border:1px solid #DCE5F0;border-left:4px solid #1265C8;border-radius:8px;">
          <tr>
            <td style="padding:14px 16px;">
              ${validDetails
                .map(
                  (d) =>
                    `<div style="padding:4px 0;font-size:13px;line-height:1.5;color:#172B46;">
                      <span style="color:#75869D;font-weight:600;display:inline-block;min-width:140px;">${escapeHtml(
                        d.label
                      )}:</span>
                      <span style="color:#172B46;font-weight:600;">${escapeHtml(d.value)}</span>
                    </div>`
                )
                .join('')}
            </td>
          </tr>
        </table>`
      : '';

  const ctaButtonHtml =
    safeCtaUrl && input.ctaLabel
      ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:22px 0 14px;">
          <tr>
            <td style="border-radius:8px;background:${accent.ctaBg};">
              <a href="${escapeHtml(
                safeCtaUrl
              )}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 24px;font-family:'Inter',Arial,sans-serif;font-size:14px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:8px;">${escapeHtml(
                input.ctaLabel
              )}</a>
            </td>
          </tr>
        </table>
        <div style="margin:0 0 16px;padding:10px 12px;background:#F8FAFC;border:1px dashed #CBD5E1;border-radius:6px;font-size:12px;line-height:1.5;color:#42556F;word-break:break-all;">
          <strong style="color:#172B46;">Direct link:</strong><br />
          <a href="${escapeHtml(safeCtaUrl)}" style="color:#1265C8;text-decoration:underline;">${escapeHtml(
            safeCtaUrl
          )}</a>
        </div>`
      : '';

  const securityWarningHtml = input.securityWarning
    ? `<div style="margin:16px 0;padding:12px 14px;background:#FEF6E7;border:1px solid #F3D9A4;border-radius:8px;font-size:12.5px;line-height:1.55;color:#785116;">
        <strong style="color:#172B46;">Security Notice:</strong> ${escapeHtml(
          input.securityWarning
        )}
      </div>`
    : '';

  const secondaryNoteHtml = input.secondaryNote
    ? `<p style="margin:14px 0 0;font-size:12.5px;line-height:1.55;color:#75869D;">${escapeHtml(
        input.secondaryNote
      ).replace(/\r?\n/g, '<br />')}</p>`
    : '';

  const supportUrl = `${appBase.replace(/\/+$/, '')}/?page=contact`;
  const privacyUrl = `${appBase.replace(/\/+$/, '')}/?page=privacy`;
  const termsUrl = `${appBase.replace(/\/+$/, '')}/?page=terms`;

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${safeSubject}</title>
</head>
<body style="margin:0;padding:24px 12px;background:#F3F6FA;font-family:'Inter',Arial,Helvetica,sans-serif;color:#172B46;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;margin:0 auto;background:#FFFFFF;border:1px solid #DCE5F0;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(16,43,80,0.06);">
    <tr>
      <td style="background:#102B50;background-image:linear-gradient(135deg,#102B50 0%,#13386A 100%);padding:22px 28px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          <tr>
            <td style="vertical-align:middle;width:44px;">
              ${
                resolvedLogoUrl
                  ? `<img src="${escapeHtml(
                      resolvedLogoUrl
                    )}" alt="SWAS TASKS" width="38" height="38" style="display:block;border-radius:8px;background:#FFFFFF;padding:3px;" />`
                  : `<div style="width:38px;height:38px;border-radius:8px;background:#15966B;color:#FFFFFF;font-weight:800;font-size:14px;line-height:38px;text-align:center;">ST</div>`
              }
            </td>
            <td style="vertical-align:middle;padding-left:12px;">
              <div style="font-size:10px;font-weight:700;letter-spacing:1.2px;color:#9BB6D9;text-transform:uppercase;">${escapeHtml(
                surfaceBanner
              )}</div>
              <div style="margin-top:2px;font-family:'Poppins',Arial,sans-serif;font-size:20px;font-weight:700;color:#FFFFFF;letter-spacing:-0.01em;">${escapeHtml(
                input.identity.platformName
              )}</div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
    <tr>
      <td style="padding:28px;">
        <div style="display:inline-block;padding:4px 10px;border-radius:6px;background:${accent.badgeBg};color:${accent.badgeText};font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;margin-bottom:12px;">${safeCategory}</div>
        <h1 style="margin:0 0 14px;font-family:'Poppins',Arial,sans-serif;font-size:20px;font-weight:600;color:#172B46;line-height:1.3;">${safeHeadline}</h1>
        <p style="margin:0 0 12px;font-size:14px;font-weight:600;color:#172B46;">${safeGreeting}</p>
        <p style="margin:0 0 14px;font-size:14px;line-height:1.65;color:#42556F;">${safeIntro}</p>
        ${paragraphsHtml}
        ${detailsBoxHtml}
        ${ctaButtonHtml}
        ${securityWarningHtml}
        ${secondaryNoteHtml}
      </td>
    </tr>
    <tr>
      <td style="background:#F3F6FA;border-top:1px solid #DCE5F0;padding:18px 28px;font-size:12px;color:#75869D;line-height:1.6;">
        <div style="color:#172B46;font-weight:600;">${escapeHtml(
          input.identity.displayName
        )} &lt;${escapeHtml(input.identity.noReplyAddress)}&gt;</div>
        <div style="margin-top:4px;">This message was sent from an automated no-reply notification address. Please do not reply directly to this email.</div>
        <div style="margin-top:4px;">Support &amp; Inquiries: <span style="color:#1265C8;">${escapeHtml(
          input.identity.replyToAddress
        )}</span></div>
        <div style="margin-top:10px;padding-top:10px;border-top:1px solid #E2E8F0;">
          <a href="${escapeHtml(supportUrl)}" style="color:#1265C8;text-decoration:none;margin-right:14px;">Support</a>
          <a href="${escapeHtml(privacyUrl)}" style="color:#1265C8;text-decoration:none;margin-right:14px;">Privacy Policy</a>
          <a href="${escapeHtml(termsUrl)}" style="color:#1265C8;text-decoration:none;">Terms of Service</a>
        </div>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textLines: string[] = [
    `${input.identity.platformName} — ${input.categoryLabel}`,
    '========================================',
    input.headline,
    '',
    input.recipientName ? `Hello ${input.recipientName},` : 'Hello,',
    '',
    input.introText,
  ];
  for (const p of input.bodyParagraphs || []) {
    if (String(p || '').trim()) {
      textLines.push('', p);
    }
  }
  if (validDetails.length > 0) {
    textLines.push('', 'Details:');
    for (const d of validDetails) {
      textLines.push(`- ${d.label}: ${d.value}`);
    }
  }
  if (safeCtaUrl) {
    textLines.push('', `${input.ctaLabel || 'Open Link'}: ${safeCtaUrl}`);
  }
  if (input.securityWarning) {
    textLines.push('', `SECURITY NOTICE: ${input.securityWarning}`);
  }
  if (input.secondaryNote) {
    textLines.push('', input.secondaryNote);
  }
  textLines.push(
    '',
    '----------------------------------------',
    `Sent by ${input.identity.displayName} <${input.identity.noReplyAddress}>`,
    'Automated notification — do not reply directly to this email.',
    `Support: ${input.identity.replyToAddress} | ${supportUrl}`
  );

  return {
    templateId: input.templateId,
    subject: input.subject,
    html,
    text: textLines.join('\n'),
  };
}

export const EMAIL_TEMPLATE_CATALOG: Array<{
  id: EmailTemplateId;
  label: string;
  description: string;
  sampleInput: Omit<RenderBrandedTemplateInput, 'identity'>;
}> = [
  {
    id: 'email_verification',
    label: '1. Email Verification',
    description: 'Confirms account email ownership for new members and staff.',
    sampleInput: {
      templateId: 'email_verification',
      surface: 'website',
      recipientName: 'Wanjiku Kamau',
      subject: '[SWAS TASKS] Verify your email address',
      categoryLabel: 'Email Verification',
      headline: 'Confirm Your SWAS TASKS Email Address',
      introText: 'Verify your email ownership to proceed with your SWAS TASKS account verification and onboarding.',
      details: [
        { label: 'Account Type', value: 'Worker Workspace' },
        { label: 'Status', value: 'Email Verification Required' },
      ],
      ctaLabel: 'Verify Email Address',
      ctaUrl: '/?page=login',
      securityWarning: 'Never share your verification link with anyone else.',
    },
  },
  {
    id: 'password_reset',
    label: '2. Password Reset',
    description: 'Time-limited secure password reset instructions with anti-enumeration protection.',
    sampleInput: {
      templateId: 'password_reset',
      surface: 'website',
      recipientName: 'Account Member',
      subject: '[SWAS TASKS] Password Reset Instructions',
      categoryLabel: 'Password Reset',
      headline: 'Reset Your SWAS TASKS Password',
      introText: 'We received a request to reset the password associated with your SWAS TASKS account.',
      details: [
        { label: 'Security Policy', value: 'Single-use time-limited reset link' },
        { label: 'Portal', value: 'Standard SWAS TASKS Sign-In' },
      ],
      ctaLabel: 'Reset Password',
      ctaUrl: '/?page=forgot-password',
      securityWarning: 'If you did not request a password reset, ignore this message or secure your account immediately.',
    },
  },
  {
    id: 'staff_invitation',
    label: '3. Staff Invitation',
    description: 'Official department staff invitation with pre-provisioned workplace & registration link.',
    sampleInput: {
      templateId: 'staff_invitation',
      surface: 'control_centre',
      recipientName: 'Grace Wanjiku',
      subject: '[SWAS TASKS] Staff Invitation — Finance Control',
      categoryLabel: 'Staff Workplace Invitation',
      headline: 'You Have Been Invited to Join SWAS TASKS Staff',
      introText: 'A Super Administrator has created your staff invitation and immediately provisioned your Finance Control workplace.',
      details: [
        { label: 'Primary Department', value: 'Finance Control' },
        { label: 'Role Title', value: 'Finance Analyst' },
        { label: 'Workplace ID', value: 'wp_demo_fin01' },
      ],
      ctaLabel: 'Accept Invitation & Register',
      ctaUrl: '/?invite=sample-token',
      securityWarning: 'This invitation is locked to your invited email address and must be claimed before expiry.',
    },
  },
  {
    id: 'workplace_activation',
    label: '4. Workplace Activation',
    description: 'Confirms activation, suspension, or permission changes on a staff workplace.',
    sampleInput: {
      templateId: 'workplace_activation',
      surface: 'control_centre',
      recipientName: 'Grace Wanjiku',
      subject: '[SWAS TASKS] Staff Workplace Activated — Finance Control',
      categoryLabel: 'Workplace Activation',
      headline: 'Your Staff Workplace Is Now Active',
      introText: 'The Super Administrator has activated your Finance Control department workplace.',
      details: [
        { label: 'Workplace', value: 'SWAS Finance & Payouts Workplace' },
        { label: 'Status', value: 'ACTIVE' },
        { label: 'Authorized Actions', value: 'view, approve, reject, export' },
      ],
      ctaLabel: 'Open Standard Login',
      ctaUrl: '/?page=login',
    },
  },
  {
    id: 'account_status',
    label: '5. Account Approved / Registration Status',
    description: 'Notifies members when their registration is approved, rejected, or updated.',
    sampleInput: {
      templateId: 'account_status',
      surface: 'website',
      recipientName: 'Brian Ochieng',
      subject: '[SWAS TASKS] Account Status Update: ACTIVE',
      categoryLabel: 'Registration & Approval',
      headline: 'Your SWAS TASKS Account Has Been Approved',
      introText: 'Your account review is complete and your workspace is now active.',
      details: [
        { label: 'Account Status', value: 'ACTIVE' },
        { label: 'Currency', value: 'KES' },
      ],
      ctaLabel: 'Sign In to Workspace',
      ctaUrl: '/?page=login',
    },
  },
  {
    id: 'task_notification',
    label: '6. Task Notification',
    description: 'Task publication, lifecycle changes, deadlines, and expirations.',
    sampleInput: {
      templateId: 'task_notification',
      surface: 'website',
      recipientName: 'SWAS Client',
      subject: '[SWAS TASKS] Task Published: Data Quality Audit',
      categoryLabel: 'Task Update',
      headline: 'Task Status Updated on SWAS TASKS',
      introText: 'Your task "Data Quality Audit — Q4 Dataset" is now live on the marketplace.',
      details: [
        { label: 'Category', value: 'Data & Research' },
        { label: 'Budget', value: 'KES 4,500' },
      ],
      ctaLabel: 'View Task Workspace',
      ctaUrl: '/?page=manage-tasks',
    },
  },
  {
    id: 'bid_notification',
    label: '7. Bid Notification',
    description: 'Bid submitted, accepted, rejected, deliverable submitted, and revision requested.',
    sampleInput: {
      templateId: 'bid_notification',
      surface: 'website',
      recipientName: 'SWAS Member',
      subject: '[SWAS TASKS] New Bid Received',
      categoryLabel: 'Bid & Assignment Activity',
      headline: 'New Bid Submitted on Your Task',
      introText: 'A verified worker submitted a new proposal for your open task.',
      details: [
        { label: 'Task', value: 'Content Quality Review' },
        { label: 'Bid Amount', value: 'KES 3,200' },
      ],
      ctaLabel: 'Review Bids',
      ctaUrl: '/?page=received-bids',
    },
  },
  {
    id: 'wallet_transaction',
    label: '8. Wallet Transaction',
    description: 'Task earning credits, 90-minute auto-approval settlements, and ledger entries.',
    sampleInput: {
      templateId: 'wallet_transaction',
      surface: 'website',
      recipientName: 'Worker Member',
      subject: '[SWAS TASKS] Wallet Credited: KES 2,500',
      categoryLabel: 'Wallet & Ledger Credit',
      headline: 'Earnings Credited to Your SWAS Wallet',
      introText: 'Your completed submission passed review and your wallet has been credited.',
      details: [
        { label: 'Amount Credited', value: 'KES 2,500' },
        { label: 'Ledger Status', value: 'Available Balance' },
      ],
      ctaLabel: 'Open My Wallet',
      ctaUrl: '/?page=wallet',
    },
  },
  {
    id: 'withdrawal_update',
    label: '9. Withdrawal Update',
    description: 'Withdrawal requested, on hold, approved for payout, rejected, or paid.',
    sampleInput: {
      templateId: 'withdrawal_update',
      surface: 'website',
      recipientName: 'Worker Member',
      subject: '[SWAS TASKS] Withdrawal Update: PAID',
      categoryLabel: 'Withdrawal & Payouts',
      headline: 'Your Withdrawal Request Has Been Settled',
      introText: 'Your withdrawal via M-Pesa Safaricom has been marked as PAID.',
      details: [
        { label: 'Net Amount', value: 'KES 2,450' },
        { label: 'Institution', value: 'M-Pesa Safaricom' },
        { label: 'Reference', value: 'WD-KE-88241' },
      ],
      ctaLabel: 'View Withdrawal Receipt',
      ctaUrl: '/?page=withdrawals',
    },
  },
  {
    id: 'security_alert',
    label: '10. Security Alert',
    description: 'Admin bootstrap, privileged sign-in, suspension, or suspicious session alerts.',
    sampleInput: {
      templateId: 'security_alert',
      surface: 'control_centre',
      recipientName: 'Administrator',
      subject: '[SWAS TASKS] Security Alert: Privileged Session Activity',
      categoryLabel: 'Security Alert',
      headline: 'Security Activity Detected on Your Account',
      introText: 'A security-relevant event occurred on your SWAS TASKS account.',
      details: [
        { label: 'Event Type', value: 'SUPER_ADMIN_VERIFIED_SESSION' },
        { label: 'Action Time', value: new Date().toUTCString() },
      ],
      ctaLabel: 'Review Security Settings',
      ctaUrl: '/?page=security',
      securityWarning: 'If you did not authorize this activity, update your password and contact Super Admin support immediately.',
    },
  },
  {
    id: 'support_ticket_update',
    label: '11. Support Ticket Update',
    description: 'Support ticket confirmations, dispute updates, and resolution notes.',
    sampleInput: {
      templateId: 'support_ticket_update',
      surface: 'website',
      recipientName: 'SWAS Member',
      subject: '[SWAS TASKS] Support Ticket Resolved',
      categoryLabel: 'Support & Dispute Update',
      headline: 'Update on Your Support Ticket',
      introText: 'Our operations team has updated the status of your support inquiry.',
      details: [
        { label: 'Ticket Status', value: 'RESOLVED' },
        { label: 'Category', value: 'Payments & Wallet' },
      ],
      ctaLabel: 'View Support Center',
      ctaUrl: '/?page=support',
    },
  },
  {
    id: 'platform_announcement',
    label: '12. Platform Announcement',
    description: 'Official maintenance notices, policy updates, and platform announcements.',
    sampleInput: {
      templateId: 'platform_announcement',
      surface: 'website',
      recipientName: 'SWAS TASKS Community',
      subject: '[SWAS TASKS] Official Platform Announcement',
      categoryLabel: 'Platform Announcement',
      headline: 'Important Platform Update from SWAS TASKS',
      introText: 'We have published updated operational and payout guidelines on SWAS TASKS.',
      details: [{ label: 'Effective Immediately', value: 'All Workspaces' }],
      ctaLabel: 'Open Platform',
      ctaUrl: '/?page=policies',
    },
  },
];

export function renderTemplatePreviewHtml(
  templateId: EmailTemplateId,
  identity: EmailBrandIdentity
): RenderedEmailOutput {
  const found =
    EMAIL_TEMPLATE_CATALOG.find((t) => t.id === templateId) || EMAIL_TEMPLATE_CATALOG[0];
  return renderBrandedEmailTemplate({
    ...found.sampleInput,
    identity,
  });
}
