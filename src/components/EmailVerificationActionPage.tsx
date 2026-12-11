import React, { useMemo, useState } from 'react';
import { applyActionCode } from 'firebase/auth';
import { CheckCircle2, MailCheck, ShieldAlert } from 'lucide-react';
import { auth } from '../lib/firebase';

type VerificationStatus = 'ready' | 'verifying' | 'success' | 'error';

export function EmailVerificationActionPage() {
  const [status, setStatus] = useState<VerificationStatus>('ready');
  const [message, setMessage] = useState('');

  const actionCode = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('oobCode')?.trim() || '';
  }, []);

  const mode = useMemo(() => new URLSearchParams(window.location.search).get('mode'), []);

  async function confirmVerification() {
    if (mode !== 'verifyEmail' || !actionCode) {
      setStatus('error');
      setMessage('This verification link is incomplete or invalid. Request a new verification email from SWAS TASKS.');
      return;
    }

    setStatus('verifying');
    setMessage('');
    try {
      await applyActionCode(auth, actionCode);
      setStatus('success');
      setMessage('Your email address has been verified successfully. You can now sign in to SWAS TASKS.');
    } catch (error) {
      const code = (error as { code?: string })?.code;
      setStatus('error');
      if (code === 'auth/expired-action-code' || code === 'auth/invalid-action-code') {
        setMessage('This verification link has expired or has already been used. Return to SWAS TASKS and request a new verification email.');
      } else {
        setMessage('We could not verify this email right now. Check your internet connection and try again, or request a new verification email.');
      }
    }
  }

  const isSuccess = status === 'success';
  const isError = status === 'error';

  return (
    <main className="min-h-screen bg-[#f3f6fa] flex items-center justify-center px-5 py-10">
      <section className="max-w-md w-full swas-card rounded-[16px] p-8 space-y-5 text-center">
        <div className={`w-14 h-14 rounded-full flex items-center justify-center mx-auto ${isSuccess ? 'bg-[#e7f8f0] text-[#15966b]' : isError ? 'bg-[#fff0f0] text-[#d34552]' : 'bg-[#e9f2ff] text-[#1265c8]'}`}>
          {isSuccess ? <CheckCircle2 className="w-7 h-7" /> : isError ? <ShieldAlert className="w-7 h-7" /> : <MailCheck className="w-7 h-7" />}
        </div>
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#1265c8]">SWAS TASKS · Account Security</p>
          <h1 className="swas-heading-page text-[#172b46]">
            {isSuccess ? 'Email verified' : isError ? 'Verification link issue' : 'Confirm your email address'}
          </h1>
          <p className="swas-body text-[#52647c]">
            {message || 'Click the button below to securely confirm your email address and activate email verification for your account.'}
          </p>
        </div>

        {status === 'ready' && (
          <button type="button" onClick={() => void confirmVerification()} disabled={!actionCode || mode !== 'verifyEmail'} className="w-full py-3 px-4 swas-btn-primary swas-btn-text rounded-[9px] disabled:opacity-50 disabled:cursor-not-allowed">
            Verify Email Address
          </button>
        )}
        {status === 'verifying' && (
          <button type="button" disabled className="w-full py-3 px-4 swas-btn-primary swas-btn-text rounded-[9px] opacity-70">
            Verifying email...
          </button>
        )}
        {(isSuccess || isError) && (
          <a href="/#/login" className="block w-full py-3 px-4 swas-btn-primary swas-btn-text rounded-[9px] text-center">
            {isSuccess ? 'Continue to Sign In' : 'Return to SWAS TASKS'}
          </a>
        )}
        <p className="text-[11px] text-[#8290a3]">
          If you did not request this email, you can safely close this page.
        </p>
      </section>
    </main>
  );
}
