import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Mail,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { OFFICIAL_EMAIL_IDENTITY } from '../lib/emailConfig';
import { getDepartmentDefinition } from '../lib/controlCentreCatalog';
import {
  claimStaffInvitation,
  verifyStaffInvitationToken,
  type VerifyInvitationResponse,
} from '../lib/controlCentreService';
import { normalizePhoneToE164, validatePhoneNumber } from '../lib/validation';
import type { StaffMemberRecord } from '../types/marketplace';

interface StaffInviteRegistrationPageProps {
  token: string;
  onExitToHome: () => void;
  onClaimed: () => void;
}

export function StaffInviteRegistrationPage({
  token,
  onExitToHome,
  onClaimed,
}: StaffInviteRegistrationPageProps) {
  const {
    firebaseUser,
    authReady,
    signingIn,
    authError,
    clearAuthError,
    registerStaffAccountWithEmail,
    loginWithEmail,
    signInWithGoogle,
    resendVerificationEmail,
    refreshVerificationState,
    refreshSessionContext,
    logout,
  } = useAuth();

  const [inviteInfo, setInviteInfo] = useState<VerifyInvitationResponse | null>(null);
  const [verifying, setVerifying] = useState(true);
  const [authMode, setAuthMode] = useState<'signup' | 'signin'>('signup');
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [claimBusy, setClaimBusy] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [claimSuccess, setClaimSuccess] = useState(false);
  const [verifyNotice, setVerifyNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setVerifying(true);
    verifyStaffInvitationToken(token)
      .then((res) => {
        if (cancelled) return;
        setInviteInfo(res);
        if (res.staffName) setDisplayName(res.staffName);
        if (res.staffPhone) setPhone(res.staffPhone);
      })
      .catch(() => {
        if (!cancelled) {
          setInviteInfo({
            valid: false,
            error: 'Unable to validate invitation link right now. Please try again.',
          });
        }
      })
      .finally(() => {
        if (!cancelled) setVerifying(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteInfo?.staffEmail) return;
    clearAuthError();
    setClaimError(null);
    if (authMode === 'signup') {
      const created = await registerStaffAccountWithEmail({
        email: inviteInfo.staffEmail,
        password,
        displayName: displayName.trim() || inviteInfo.staffName || 'SWAS Staff',
      });
      if (created) {
        setVerifyNotice(
          `Verification email sent to ${inviteInfo.staffEmail}. Confirm your email, then click "Confirm & Claim Staff Invitation" below.`
        );
      }
    } else {
      await loginWithEmail(inviteInfo.staffEmail, password, true);
    }
  };

  const handleGoogleAuth = async () => {
    clearAuthError();
    setClaimError(null);
    await signInWithGoogle(undefined, true);
  };

  const handleClaim = async () => {
    if (!firebaseUser) return;
    setClaimBusy(true);
    setClaimError(null);
    try {
      let normalizedPhone: string | undefined;
      if (phone.trim()) {
        const phoneErr = validatePhoneNumber(phone, 'KE');
        if (phoneErr) {
          throw new Error(phoneErr);
        }
        normalizedPhone = normalizePhoneToE164(phone, 'KE');
      }
      await claimStaffInvitation(firebaseUser, {
        token,
        displayName: displayName.trim() || inviteInfo?.staffName,
        phone: normalizedPhone,
      });
      setClaimSuccess(true);
      await refreshSessionContext();
      onClaimed();
    } catch (err) {
      setClaimError(err instanceof Error ? err.message : 'Unable to claim staff invitation.');
    } finally {
      setClaimBusy(false);
    }
  };

  const invitedEmailLower = (inviteInfo?.staffEmail || '').trim().toLowerCase();
  const signedInEmailLower = (firebaseUser?.email || '').trim().toLowerCase();
  const emailMatches = Boolean(firebaseUser && invitedEmailLower && signedInEmailLower === invitedEmailLower);

  return (
    <div className="min-h-screen bg-[#F3F6FA] text-[#172B46] flex flex-col justify-center px-4 py-10">
      <div className="max-w-xl w-full mx-auto space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-lg bg-[#102B50] flex items-center justify-center p-1.5 shadow-xs">
              <img
                src="/swas-logo.png"
                alt="SWAS TASKS"
                className="w-full h-full object-contain"
              />
            </div>
            <div>
              <p className="text-[15px] font-bold tracking-tight text-[#172B46] font-display">
                SWAS TASKS
              </p>
              <p className="text-[11px] font-medium text-[#75869D]">
                Authorized Staff Onboarding
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onExitToHome}
            className="text-[12px] font-semibold text-[#1265C8] hover:text-[#102B50] cursor-pointer"
          >
            Return to Home
          </button>
        </div>

        <div className="rounded-lg bg-white border border-slate-200 p-6 md:p-7 shadow-xs space-y-5">
          {verifying || !authReady ? (
            <div className="py-10 text-center space-y-2">
              <RefreshCw className="w-7 h-7 text-[#1265C8] animate-spin mx-auto" />
              <p className="typo-body text-[#75869D]">Validating invitation security token...</p>
            </div>
          ) : !inviteInfo?.valid ? (
            <div className="space-y-4 text-center py-4">
              <AlertTriangle className="w-10 h-10 text-[#B7791F] mx-auto" />
              <h1 className="typo-page-heading text-[#172B46]">Staff Invitation Unavailable</h1>
              <p className="typo-body text-[#42556F]">
                {inviteInfo?.error || 'This staff invitation link is invalid, expired, or has already been claimed.'}
              </p>
              <button
                type="button"
                onClick={onExitToHome}
                className="px-4 py-2 rounded-lg bg-[#1265C8] text-white typo-button hover:bg-[#102B50] cursor-pointer"
              >
                Go to SWAS TASKS Home
              </button>
            </div>
          ) : claimSuccess ? (
            <div className="space-y-4 text-center py-4">
              <CheckCircle2 className="w-11 h-11 text-[#15966B] mx-auto" />
              <h1 className="typo-page-heading text-[#172B46]">Staff Onboarding Submitted</h1>
              <p className="typo-body text-[#42556F]">
                Your account for <strong className="text-[#172B46]">{inviteInfo.departmentLabel}</strong>{' '}
                {inviteInfo.workplaceId ? (
                  <>
                    (Workplace <span className="font-mono text-[#172B46]">{inviteInfo.workplaceId}</span>){' '}
                  </>
                ) : null}
                has been linked with status{' '}
                <strong className="text-[#15966B]">WORKPLACE_PENDING_ACTIVATION</strong>. Once activated by the Super Administrator, signing in with{' '}
                <span className="font-semibold text-[#172B46]">{inviteInfo.staffEmail}</span> will route you straight to your Department Workplace.
              </p>
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#15966B]">
                  <ShieldCheck className="w-3.5 h-3.5" /> Verified Staff Invitation
                </span>
                <h1 className="typo-page-heading text-[#172B46]">
                  {inviteInfo.departmentLabel} Workplace
                </h1>
                <p className="typo-body text-[#42556F]">
                  Invited role: <strong className="text-[#172B46]">{inviteInfo.roleTitle}</strong> · Issued strictly for{' '}
                  <strong className="text-[#172B46]">{inviteInfo.staffEmail}</strong>
                  {inviteInfo.workplaceId ? (
                    <>
                      {' '}
                      · Pre-Provisioned ID: <span className="font-mono text-[#172B46]">{inviteInfo.workplaceId}</span>
                    </>
                  ) : null}
                </p>
              </div>

              {(authError || claimError) && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-[13px] text-[#D34552]">
                  {claimError || authError}
                </div>
              )}

              {verifyNotice && (
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-[13px] text-[#15966B]">
                  {verifyNotice}
                </div>
              )}

              {!firebaseUser ? (
                <div className="space-y-4">
                  <div className="flex rounded-lg bg-[#F3F6FA] p-1 border border-slate-200">
                    <button
                      type="button"
                      onClick={() => {
                        clearAuthError();
                        setAuthMode('signup');
                      }}
                      className={`flex-1 py-2 text-[12px] font-semibold rounded-md cursor-pointer ${
                        authMode === 'signup'
                          ? 'bg-[#1265C8] text-white'
                          : 'text-[#42556F] hover:text-[#172B46]'
                      }`}
                    >
                      Create Staff Account
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        clearAuthError();
                        setAuthMode('signin');
                      }}
                      className={`flex-1 py-2 text-[12px] font-semibold rounded-md cursor-pointer ${
                        authMode === 'signin'
                          ? 'bg-[#1265C8] text-white'
                          : 'text-[#42556F] hover:text-[#172B46]'
                      }`}
                    >
                      Sign In Existing Email
                    </button>
                  </div>

                  <form onSubmit={handleAuthSubmit} className="space-y-3">
                    <div>
                      <label className="block typo-label text-[#42556F] mb-1">
                        Invited Email Address
                      </label>
                      <input
                        type="email"
                        readOnly
                        value={inviteInfo.staffEmail || ''}
                        className="w-full px-3 py-2 rounded-lg bg-[#F3F6FA] border border-slate-200 text-[13px] text-[#75869D]"
                      />
                    </div>
                    {authMode === 'signup' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block typo-label text-[#42556F] mb-1">
                            Full Name
                          </label>
                          <input
                            type="text"
                            required
                            minLength={2}
                            maxLength={80}
                            value={displayName}
                            onChange={(e) => setDisplayName(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-[13px] text-[#172B46] focus:border-[#1265C8] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block typo-label text-[#42556F] mb-1">
                            Phone Number (optional)
                          </label>
                          <input
                            type="tel"
                            maxLength={24}
                            value={phone}
                            onChange={(e) => setPhone(e.target.value)}
                            placeholder="+2547..."
                            className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-[13px] text-[#172B46] focus:border-[#1265C8] focus:outline-none"
                          />
                        </div>
                      </div>
                    )}
                    <div>
                      <label className="block typo-label text-[#42556F] mb-1">
                        Password
                      </label>
                      <div className="relative">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder={authMode === 'signup' ? 'Create a strong password' : 'Enter your password'}
                          className="w-full px-3 py-2 pr-10 rounded-lg bg-white border border-slate-300 text-[13px] text-[#172B46] focus:border-[#1265C8] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute inset-y-0 right-0 px-3 flex items-center text-[#75869D] hover:text-[#172B46] cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                    <button
                      type="submit"
                      disabled={signingIn}
                      className="w-full py-2.5 rounded-lg bg-[#1265C8] hover:bg-[#102B50] text-white typo-button disabled:opacity-60 cursor-pointer"
                    >
                      {signingIn
                        ? 'Authenticating...'
                        : authMode === 'signup'
                          ? 'Register Staff Credentials'
                          : 'Sign In & Continue'}
                    </button>
                  </form>

                  <div className="relative flex items-center py-1">
                    <div className="flex-grow border-t border-slate-200" />
                    <span className="px-3 text-[11px] font-semibold text-[#75869D]">OR</span>
                    <div className="flex-grow border-t border-slate-200" />
                  </div>

                  <button
                    type="button"
                    disabled={signingIn}
                    onClick={() => void handleGoogleAuth()}
                    className="w-full py-2.5 rounded-lg bg-white border border-slate-300 text-[#172B46] typo-button hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
                  >
                    Continue with Google ({inviteInfo.staffEmail})
                  </button>
                </div>
              ) : !emailMatches ? (
                <div className="space-y-3 p-4 rounded-lg bg-red-50 border border-red-200">
                  <p className="text-[13px] text-[#D34552]">
                    You are currently signed in as <strong>{firebaseUser.email}</strong>, but this invitation can only be claimed by{' '}
                    <strong>{inviteInfo.staffEmail}</strong>.
                  </p>
                  <button
                    type="button"
                    onClick={() => void logout()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#102B50] text-white text-[12px] font-semibold hover:bg-[#1265C8] cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" /> Sign Out & Switch Account
                  </button>
                </div>
              ) : !firebaseUser.emailVerified ? (
                <div className="space-y-3 p-4 rounded-lg bg-[#E9F2FF] border border-[#1265C8]/25">
                  <div className="flex items-center gap-2 text-[#1265C8] text-[14px] font-semibold">
                    <Mail className="w-4 h-4" /> Verify Your Staff Email First
                  </div>
                  <p className="text-[13px] text-[#42556F]">
                    Click the verification link sent to <strong className="text-[#172B46]">{firebaseUser.email}</strong>, then refresh verification state.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void refreshVerificationState()}
                      className="px-3.5 py-2 rounded-lg bg-[#1265C8] text-white text-[12px] font-semibold hover:bg-[#102B50] cursor-pointer"
                    >
                      I Verified My Email
                    </button>
                    <button
                      type="button"
                      onClick={() => void resendVerificationEmail()}
                      className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-[#42556F] text-[12px] font-semibold hover:text-[#172B46] cursor-pointer"
                    >
                      Resend Verification Email
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 space-y-1 text-[13px]">
                    <p className="text-[#15966B] font-semibold">
                      Authenticated &amp; verified as {firebaseUser.email}
                    </p>
                    <p className="text-[#42556F]">
                      Confirm your name and submit onboarding to enter Super Administrator verification.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block typo-label text-[#42556F] mb-1">
                        Full Name
                      </label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        maxLength={80}
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-[13px] text-[#172B46] focus:border-[#1265C8] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block typo-label text-[#42556F] mb-1">
                        Work Phone (optional)
                      </label>
                      <input
                        type="tel"
                        maxLength={24}
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+2547..."
                        className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-[13px] text-[#172B46] focus:border-[#1265C8] focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      disabled={claimBusy}
                      onClick={() => void handleClaim()}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1265C8] hover:bg-[#102B50] text-white typo-button disabled:opacity-60 cursor-pointer"
                    >
                      <UserCheck className="w-4 h-4" />
                      {claimBusy ? 'Submitting...' : 'Confirm & Claim Staff Invitation'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void logout()}
                      className="text-[12px] text-[#75869D] hover:text-[#172B46] cursor-pointer"
                    >
                      Sign Out
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function PendingStaffVerificationScreen({
  staffProfile,
  onRefresh,
  onSignOut,
  onGoHome,
}: {
  staffProfile: StaffMemberRecord;
  onRefresh: () => Promise<void>;
  onSignOut: () => void;
  onGoHome: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const dept = getDepartmentDefinition(staffProfile.department);

  const handleRefresh = async () => {
    setBusy(true);
    try {
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F3F6FA] text-[#172B46] flex items-center justify-center px-4 py-10">
      <div className="max-w-lg w-full rounded-lg bg-white border border-slate-200 p-7 shadow-xs space-y-5">
        <div className="flex items-center gap-3">
          <span className="w-11 h-11 rounded-lg bg-[#E9F2FF] text-[#1265C8] flex items-center justify-center">
            <Clock className="w-6 h-6" />
          </span>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#1265C8]">
              Pending Verification
            </p>
            <h1 className="typo-section-heading text-[#172B46]">Staff Account Awaiting Activation</h1>
          </div>
        </div>

        <p className="typo-body text-[#42556F]">
          Your staff credentials for <strong className="text-[#172B46]">{staffProfile.email}</strong> are verified and assigned to{' '}
          <strong className="text-[#172B46]">{dept.label}</strong> ({staffProfile.roleTitle}). A Super Administrator must activate your provisioned workplace before your Department Workplace opens.
        </p>

        <div className="rounded-lg bg-[#F3F6FA] border border-slate-200 p-4 space-y-1.5 text-[12px] text-[#75869D]">
          <div className="flex items-center justify-between">
            <span>Assigned Department</span>
            <span className="font-semibold text-[#172B46]">{dept.label}</span>
          </div>
          <div className="flex items-center justify-between">
            <span>Role Title</span>
            <span className="font-semibold text-[#172B46]">{staffProfile.roleTitle}</span>
          </div>
          {staffProfile.workplaceId && (
            <div className="flex items-center justify-between">
              <span>Workplace ID</span>
              <span className="font-mono font-semibold text-[#172B46]">{staffProfile.workplaceId}</span>
            </div>
          )}
          <div className="flex items-center justify-between">
            <span>Current Status</span>
            <span className="font-semibold text-[#B7791F]">
              {staffProfile.status === 'INVITED' ? 'WORKPLACE_PENDING_ACTIVATION' : staffProfile.status}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRefresh()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1265C8] hover:bg-[#102B50] text-white typo-button disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            Check Activation Status
          </button>
          <button
            type="button"
            onClick={onGoHome}
            className="px-4 py-2 rounded-lg bg-white border border-slate-300 text-[#42556F] typo-button hover:text-[#172B46] cursor-pointer"
          >
            Public Home
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-50 border border-red-200 text-[#D34552] typo-button hover:bg-red-100 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}

export function RestrictedAccountScreen({
  email,
  reason,
  onSignOut,
  onGoHome,
}: {
  email?: string | null;
  reason?: string | null;
  onSignOut: () => void;
  onGoHome: () => void;
}) {
  return (
    <div className="min-h-screen bg-[#f4f7fb] flex items-center justify-center px-4 py-10">
      <div className="max-w-lg w-full swas-card rounded-[16px] p-7 space-y-5 border border-[#f1c7c7]">
        <div className="flex items-center gap-3">
          <span className="w-11 h-11 rounded-[12px] bg-[#fff0f0] text-[#d34552] flex items-center justify-center">
            <ShieldAlert className="w-6 h-6" />
          </span>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#d34552]">
              Access Restricted
            </p>
            <h1 className="swas-heading-section text-[#172b46]">Account Access Unavailable</h1>
          </div>
        </div>

        <p className="swas-body text-[#42556f]">
          {reason || 'Your access to this SWAS TASKS workspace has been suspended, rejected, or revoked.'}
        </p>

        {email && (
          <div className="p-3 rounded-[10px] bg-[#f8fafd] border border-[#e1e8f2] text-[12px] text-[#5b6d85] flex items-center justify-between">
            <span>Signed-in Account</span>
            <span className="font-semibold text-[#172b46]">{email}</span>
          </div>
        )}

        <p className="text-[12px] text-[#5b6d85]">
          If you believe this restriction is an error, contact{' '}
          <a
            href={`mailto:${OFFICIAL_EMAIL_IDENTITY.replyTo}`}
            className="text-[#1265c8] font-semibold hover:underline"
          >
            {OFFICIAL_EMAIL_IDENTITY.replyTo}
          </a>
          .
        </p>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={onGoHome}
            className="px-4 py-2 rounded-[9px] border border-[#d7e2ef] bg-white text-[13px] font-semibold text-[#1e3554] hover:border-[#1265c8] cursor-pointer"
          >
            Return Home
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[9px] bg-[#d34552] text-white text-[13px] font-semibold hover:bg-[#b8323e] cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}
