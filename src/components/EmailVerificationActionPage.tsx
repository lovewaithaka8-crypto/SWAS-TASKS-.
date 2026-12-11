import React, { useMemo, useState } from 'react';
import {
  applyActionCode,
  checkActionCode,
  confirmPasswordReset,
  verifyPasswordResetCode,
} from 'firebase/auth';
import { CheckCircle2, MailCheck, ShieldAlert, KeyRound } from 'lucide-react';
import { auth } from '../lib/firebase';

type ActionMode = 'verifyEmail' | 'resetPassword' | 'recoverEmail';
type ActionStatus = 'ready' | 'verifying' | 'success' | 'error';

export function EmailVerificationActionPage() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const mode = params.get('mode') as ActionMode | null;
  const actionCode = params.get('oobCode')?.trim() || '';
  const [status, setStatus] = useState<ActionStatus>('ready');
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  async function confirmVerification() {
    if (!actionCode) return showInvalidLink();
    setStatus('verifying');
    try {
      if (mode === 'verifyEmail') {
        await applyActionCode(auth, actionCode);
        setMessage('Your email address has been verified successfully. You can now sign in to SWAS TASKS.');
      } else if (mode === 'recoverEmail') {
        const info = await checkActionCode(auth, actionCode);
        await applyActionCode(auth, actionCode);
        setMessage(`The previous email address ${info.data.email || ''} has been restored. If you did not request this change, reset your password immediately.`);
      } else {
        return showInvalidLink();
      }
      setStatus('success');
    } catch (error) {
      showFirebaseError(error);
    }
  }

  function showInvalidLink() {
    setStatus('error');
    setMessage('This link is incomplete or invalid. Return to SWAS TASKS and request a new email.');
  }

  function showFirebaseError(error: unknown) {
    const code = (error as { code?: string })?.code;
    setStatus('error');
    if (code === 'auth/expired-action-code' || code === 'auth/invalid-action-code') {
      setMessage('This link has expired or has already been used. Return to SWAS TASKS and request a new email.');
    } else {
      setMessage('We could not complete this request. Check your connection and try again.');
    }
  }

  async function resetPassword() {
    if (!actionCode) return showInvalidLink();
    if (newPassword.length < 8) {
      setMessage('Your new password must contain at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setMessage('The passwords do not match.');
      return;
    }
    setStatus('verifying');
    try {
      await confirmPasswordReset(auth, actionCode, newPassword);
      setStatus('success');
      setMessage('Your password has been changed successfully. You can now sign in using your new password.');
    } catch (error) {
      showFirebaseError(error);
    }
  }

  const isSuccess = status === 'success';
  const isError = status === 'error';
  const heading = mode === 'verifyEmail'
    ? (isSuccess ? 'Email verified' : isError ? 'Verification link issue' : 'Confirm your email address')
    : mode === 'resetPassword'
      ? (isSuccess ? 'Password updated' : isError ? 'Reset link issue' : 'Choose a new password')
      : mode === 'recoverEmail'
        ? (isSuccess ? 'Email restored' : isError ? 'Recovery link issue' : 'Restore previous email')
        : 'Invalid email action';
  const Icon = isSuccess ? CheckCircle2 : isError ? ShieldAlert : mode === 'resetPassword' ? KeyRound : MailCheck;

  return (
    <main className="min-h-screen bg-[#f3f6fa] flex items-center justify-center px-5 py-10">
      <section className="max-w-md w-full swas-card rounded-[16px] p-8 space-y-5 text-center">
        <div className={`w-14 h-14 rounded-full flex items-center justify-center mx-auto ${isSuccess ? 'bg-[#e7f8f0] text-[#15966b]' : isError ? 'bg-[#fff0f0] text-[#d34552]' : 'bg-[#e9f2ff] text-[#1265c8]'}`}>
          <Icon className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#1265c8]">SWAS TASKS · Account Security</p>
          <h1 className="swas-heading-page text-[#172b46]">{heading}</h1>
          <p className="swas-body text-[#52647c]">
            {message || (mode === 'verifyEmail'
              ? 'Click below to securely confirm your email address.'
              : mode === 'resetPassword'
                ? 'Enter a new password for your SWAS TASKS account.'
                : mode === 'recoverEmail'
                  ? 'Click below to restore the previous email address on your account.'
                  : 'This email action is not supported. Request a fresh link from SWAS TASKS.')}
          </p>
        </div>

        {mode === 'resetPassword' && status === 'ready' && (
          <form className="space-y-3 text-left" onSubmit={(event) => { event.preventDefault(); void resetPassword(); }}>
            <label className="block text-[12px] font-semibold text-[#42556f]">New password</label>
            <input type="password" autoComplete="new-password" minLength={8} required value={newPassword} onChange={(event) => setNewPassword(event.target.value)} className="w-full px-3.5 py-3 border border-[#d7e2ef] rounded-[9px] bg-white" placeholder="At least 8 characters" />
            <label className="block text-[12px] font-semibold text-[#42556f]">Confirm new password</label>
            <input type="password" autoComplete="new-password" minLength={8} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="w-full px-3.5 py-3 border border-[#d7e2ef] rounded-[9px] bg-white" placeholder="Repeat your new password" />
            <button type="submit" className="w-full py-3 px-4 swas-btn-primary swas-btn-text rounded-[9px]">Update Password</button>
          </form>
        )}
        {mode !== 'resetPassword' && status === 'ready' && (
          <button type="button" onClick={() => void confirmVerification()} disabled={!actionCode || !['verifyEmail', 'recoverEmail'].includes(mode || '')} className="w-full py-3 px-4 swas-btn-primary swas-btn-text rounded-[9px] disabled:opacity-50 disabled:cursor-not-allowed">
            {mode === 'recoverEmail' ? 'Restore Previous Email' : 'Verify Email Address'}
          </button>
        )}
        {status === 'verifying' && (
          <button type="button" disabled className="w-full py-3 px-4 swas-btn-primary swas-btn-text rounded-[9px] opacity-70">Processing securely...</button>
        )}
        {(isSuccess || isError) && (
          <a href="/#/login" className="block w-full py-3 px-4 swas-btn-primary swas-btn-text rounded-[9px] text-center">
            {isSuccess ? 'Continue to Sign In' : 'Return to SWAS TASKS'}
          </a>
        )}
        <p className="text-[11px] text-[#8290a3]">If you did not request this email, you can safely close this page.</p>
      </section>
    </main>
  );
}
