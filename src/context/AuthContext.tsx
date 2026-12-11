import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  GoogleAuthProvider,
  linkWithCredential,
  linkWithPhoneNumber,
  linkWithPopup,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  RecaptchaVerifier,
  sendEmailVerification,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
  updatePassword,
  updateProfile,
  type AuthCredential,
  type ConfirmationResult,
  type User,
} from 'firebase/auth';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../lib/firebase';
import { SUPER_ADMIN_EMAIL } from '../lib/emailConfig';
import { getDepartmentDefinition } from '../lib/controlCentreCatalog';
import {
  fetchSessionContext,
  recordAuthenticatedLogin,
  subscribeMyStaffProfile,
} from '../lib/controlCentreService';
import {
  dispatchPlatformEmail,
  requestAntiEnumerationPasswordReset,
  triggerServerEmailEvent,
} from '../lib/emailService';
import {
  createUserAccountDocs,
  pushNotification,
  syncGoogleProfileMetadataIfNeeded,
} from '../lib/marketplaceService';
import {
  registerOperationalProfile,
  syncVerificationStateBackend,
} from '../lib/operationalService';
import { recordPolicyAcceptances } from '../lib/policyService';
import { normalizePhoneToE164 } from '../lib/validation';
import type {
  AuthorizedWorkspaceOption,
  PolicyDocument,
  PublicProfile,
  SessionContextResponse,
  StaffMemberRecord,
  UserPrivate,
  UserRole,
  WorkspacePortalType,
} from '../types/marketplace';

interface PendingPolicyAcceptanceInput {
  policy: PolicyDocument;
  context: string;
}

export interface PendingOnboarding {
  role: UserRole;
  displayName?: string;
  username?: string;
  phone?: string;
  country?: string;
  businessName?: string;
  acceptedPolicies?: PendingPolicyAcceptanceInput[];
}

export interface PendingGoogleLink {
  email: string;
  credential: AuthCredential;
}

const PENDING_KEY = 'swas_pending_onboarding';

function savePendingOnboarding(data: PendingOnboarding) {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(data));
  } catch {
    // ignore storage quota errors
  }
}

function readPendingOnboarding(): PendingOnboarding | null {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    return raw ? (JSON.parse(raw) as PendingOnboarding) : null;
  } catch {
    return null;
  }
}

function clearPendingOnboarding() {
  try {
    localStorage.removeItem(PENDING_KEY);
  } catch {
    // ignore
  }
}

function friendlyAuthError(err: unknown, context: 'google' | 'email' | 'phone' = 'email'): string {
  const code = (err as { code?: string })?.code;
  const currentHost =
    typeof window !== 'undefined' && window.location?.hostname
      ? window.location.hostname
      : 'this domain';

  if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
    if (context === 'google') {
      return `Google Sign-In is not enabled in Firebase Authentication for project swas-tasks-control-centre. Enable the Google provider in Firebase Console and authorize "${currentHost}" under Authorized domains.`;
    }
    if (context === 'phone') {
      return 'Phone SMS authentication is not enabled in Firebase Authentication yet. Enable the Phone provider in Firebase Console (Authentication → Sign-in method).';
    }
    return 'Email & Password authentication is not yet enabled in Firebase Console (Authentication → Sign-in method → Email/Password). Enable the provider in Firebase Console or use Continue with Google below.';
  }

  const map: Record<string, string> = {
    'auth/email-already-in-use':
      'An account already exists with this email address. Try signing in or using Continue with Google.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/weak-password': 'Password must be at least 6 characters (8+ recommended).',
    'auth/invalid-credential': 'Incorrect email or password.',
    'auth/user-not-found': 'No account found with that email address.',
    'auth/wrong-password': 'Incorrect password.',
    'auth/too-many-requests': 'Too many attempts. Wait a moment and try again.',
    'auth/invalid-phone-number':
      'Enter a valid Kenyan mobile number (e.g., 0712345678 or 0112345678) or international E.164 format (e.g., +254712345678).',
    'auth/missing-phone-number':
      'Enter a Kenyan mobile number (e.g., 0712345678) or international E.164 format (e.g., +254712345678).',
    'auth/invalid-verification-code':
      'The 6-digit SMS verification code is incorrect. Check the SMS and try again.',
    'auth/code-expired': 'The SMS verification code has expired. Request a new code.',
    'auth/captcha-check-failed':
      'Security verification failed. Refresh the page and try again.',
    'auth/quota-exceeded':
      'SMS verification quota reached temporarily. Try again later or sign in with Email or Google.',
    'auth/popup-closed-by-user':
      'Google sign-in was closed before finishing. Click Continue with Google to try again.',
    'auth/cancelled-popup-request':
      'Another Google sign-in window is already open. Complete or close it and try again.',
    'auth/popup-blocked':
      'Your browser blocked the Google sign-in popup. Allow popups for this site and try again.',
    'auth/unauthorized-domain':
      `This domain ("${currentHost}") is not yet authorized in Firebase Authentication. Add "${currentHost}" under Firebase Console → Authentication → Settings → Authorized domains.`,
    'auth/account-exists-with-different-credential':
      'An account with this email already exists using Email & Password. Enter your existing SWAS TASKS password below to securely link Google Sign-In.',
    'auth/credential-already-in-use':
      'This sign-in credential is already linked to another SWAS TASKS account.',
    'auth/provider-already-linked': 'This authentication method is already linked to your account.',
    'auth/network-request-failed':
      'Network error while connecting to authentication servers. Check your connection and try again.',
    'auth/user-disabled':
      'This account has been disabled. Contact SWAS TASKS support for assistance.',
    'auth/requires-recent-login': 'Please verify your current credentials before updating.',
  };
  return (code && map[code]) || (err instanceof Error ? err.message : 'Authentication failed.');
}

interface AuthContextValue {
  firebaseUser: User | null;
  userPrivate: UserPrivate | null;
  publicProfile: PublicProfile | null;
  isSuperAdmin: boolean;
  sessionContext: SessionContextResponse | null;
  staffProfile: StaffMemberRecord | null;
  authorizedWorkspaces: AuthorizedWorkspaceOption[];
  activeWorkspace: WorkspacePortalType | null;
  defaultPortal: WorkspacePortalType | 'pending_staff' | 'restricted' | null;
  restrictionReason: string | null;
  switchWorkspace: (portal: WorkspacePortalType) => void;
  refreshSessionContext: () => Promise<void>;
  profileLoaded: boolean;
  needsOnboarding: boolean;
  authReady: boolean;
  signingIn: boolean;
  authError: string | null;
  emailAuthUnavailable: boolean;
  pendingGoogleLink: PendingGoogleLink | null;
  clearAuthError: () => void;
  clearPendingGoogleLink: () => void;
  signInWithGoogle: (onboarding?: PendingOnboarding, rememberMe?: boolean) => Promise<boolean>;
  completePendingGoogleLink: (password: string) => Promise<boolean>;
  linkGoogleToCurrentUser: () => Promise<void>;
  registerWithEmail: (params: {
    email: string;
    password: string;
    displayName: string;
    username: string;
    phone: string;
    country: string;
    role: UserRole;
    businessName?: string;
    acceptedPolicies?: PendingPolicyAcceptanceInput[];
  }) => Promise<boolean>;
  registerStaffAccountWithEmail: (params: {
    email: string;
    password: string;
    displayName: string;
  }) => Promise<User | null>;
  loginWithEmail: (email: string, password: string, rememberMe?: boolean) => Promise<boolean>;
  sendPhoneSignInOtp: (
    phoneNumber: string,
    containerId?: string,
    rememberMe?: boolean
  ) => Promise<boolean>;
  confirmPhoneSignInOtp: (code: string) => Promise<boolean>;
  sendPhoneLinkOtp: (phoneNumber: string, containerId?: string) => Promise<void>;
  confirmPhoneLinkOtp: (code: string) => Promise<string>;
  resetPhoneAuthChallenge: () => void;
  resetPassword: (email: string) => Promise<boolean>;
  changeAccountPassword: (currentPassword: string, newPassword: string) => Promise<void>;
  reauthenticateCurrentUser: (password?: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshVerificationState: () => Promise<boolean>;
  completeOnboarding: (onboarding: PendingOnboarding) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userPrivate, setUserPrivate] = useState<UserPrivate | null>(null);
  const [publicProfile, setPublicProfile] = useState<PublicProfile | null>(null);
  const [hasAdminDoc, setHasAdminDoc] = useState(false);
  const [firestoreStaffProfile, setFirestoreStaffProfile] = useState<StaffMemberRecord | null>(null);
  const [sessionContext, setSessionContext] = useState<SessionContextResponse | null>(null);
  const [selectedWorkspaceOverride, setSelectedWorkspaceOverride] =
    useState<WorkspacePortalType | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [emailAuthUnavailable, setEmailAuthUnavailable] = useState(false);
  const [pendingGoogleLink, setPendingGoogleLink] = useState<PendingGoogleLink | null>(null);
  const recordedLoginUidRef = useRef<string | null>(null);
  const recaptchaVerifierRef = useRef<RecaptchaVerifier | null>(null);
  const phoneConfirmationRef = useRef<ConfirmationResult | null>(null);

  const loadSessionContextForUser = useCallback(async (user: User) => {
    try {
      const ctx = await fetchSessionContext(user);
      setSessionContext(ctx);
      if (user.emailVerified && recordedLoginUidRef.current !== user.uid) {
        recordedLoginUidRef.current = user.uid;
        void recordAuthenticatedLogin(user).catch(() => {});
      }
    } catch {
      setSessionContext(null);
    }
  }, []);

  const refreshSessionContext = useCallback(async () => {
    const target = auth.currentUser || firebaseUser;
    if (!target) return;
    await loadSessionContextForUser(target);
  }, [firebaseUser, loadSessionContextForUser]);

  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        setUserPrivate(null);
        setPublicProfile(null);
        setHasAdminDoc(false);
        setFirestoreStaffProfile(null);
        setSessionContext(null);
        setSelectedWorkspaceOverride(null);
        recordedLoginUidRef.current = null;
        setProfileLoaded(false);
      }
    });
    return () => unsubAuth();
  }, []);

  useEffect(() => {
    if (!authReady || !firebaseUser) return;

    setProfileLoaded(false);
    const userPath = `users/${firebaseUser.uid}`;
    const pubPath = `publicProfiles/${firebaseUser.uid}`;

    const unsubPrivate = onSnapshot(
      doc(db, 'users', firebaseUser.uid),
      async (snap) => {
        if (snap.exists()) {
          setUserPrivate(snap.data() as UserPrivate);
          setProfileLoaded(true);
          clearPendingOnboarding();
        } else {
          // If verified and pending onboarding exists (e.g. just verified email or signed up with role), auto-create docs
          const pending = readPendingOnboarding();
          if (firebaseUser.emailVerified && pending) {
            await provisionAccountDocsWithFallback(firebaseUser, pending);
            clearPendingOnboarding();
          } else {
            setUserPrivate(null);
            setProfileLoaded(true);
          }
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, userPath);
      }
    );

    const unsubPublic = onSnapshot(
      doc(db, 'publicProfiles', firebaseUser.uid),
      (snap) => {
        setPublicProfile(snap.exists() ? (snap.data() as PublicProfile) : null);
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, pubPath);
      }
    );

    const unsubStaff = subscribeMyStaffProfile(firebaseUser.uid, (staff) => {
      setFirestoreStaffProfile(staff);
    });

    let cancelled = false;
    getDoc(doc(db, 'admins', firebaseUser.uid))
      .then((snap) => {
        if (!cancelled) {
          setHasAdminDoc(snap.exists() && snap.data()?.enabled !== false);
        }
      })
      .catch(() => {
        if (!cancelled) setHasAdminDoc(false);
      });

    void loadSessionContextForUser(firebaseUser);

    return () => {
      cancelled = true;
      unsubPrivate();
      unsubPublic();
      unsubStaff();
    };
  }, [authReady, firebaseUser, loadSessionContextForUser]);

  const isSuperAdmin = Boolean(
    firebaseUser?.emailVerified &&
      (firebaseUser.email?.trim().toLowerCase() === SUPER_ADMIN_EMAIL ||
        hasAdminDoc ||
        sessionContext?.isSuperAdmin)
  );

  const staffProfile: StaffMemberRecord | null = useMemo(() => {
    if (sessionContext && sessionContext.iamAvailable) {
      return sessionContext.staffProfile || firestoreStaffProfile;
    }
    return firestoreStaffProfile || sessionContext?.staffProfile || null;
  }, [sessionContext, firestoreStaffProfile]);

  const { authorizedWorkspaces, defaultPortal, restrictionReason } = useMemo(() => {
    if (!firebaseUser) {
      return {
        authorizedWorkspaces: [] as AuthorizedWorkspaceOption[],
        defaultPortal: null as WorkspacePortalType | 'pending_staff' | 'restricted' | null,
        restrictionReason: null as string | null,
      };
    }

    const liveStatus = userPrivate?.accountStatus || null;
    const liveUserRestricted =
      liveStatus === 'SUSPENDED' || liveStatus === 'REJECTED' || liveStatus === 'CLOSED';
    const liveStaffProfile = firestoreStaffProfile || sessionContext?.staffProfile || null;
    const liveStaffRestricted = Boolean(
      liveStaffProfile &&
        (liveStaffProfile.status === 'SUSPENDED' || liveStaffProfile.status === 'REVOKED')
    );

    // If backend Admin SDK succeeded cleanly, trust its authoritative workspaces,
    // while immediately honoring real-time Firestore onSnapshot suspensions/revocations without reload.
    if (sessionContext && sessionContext.iamAvailable) {
      if (!isSuperAdmin && (liveUserRestricted || liveStaffRestricted)) {
        const filtered = (sessionContext.authorizedWorkspaces || []).filter((w) => {
          if (liveUserRestricted && (w.id === 'worker' || w.id === 'client')) return false;
          if (liveStaffRestricted && w.id === 'department_workplace') return false;
          return true;
        });
        if (filtered.length === 0) {
          return {
            authorizedWorkspaces: [] as AuthorizedWorkspaceOption[],
            defaultPortal: 'restricted' as const,
            restrictionReason:
              (liveStaffRestricted
                ? liveStaffProfile?.suspendedReason ||
                  `Staff access status is ${liveStaffProfile?.status}.`
                : userPrivate?.suspendedReason ||
                  userPrivate?.statusReason ||
                  `Your account status is ${liveStatus}.`) || 'Account access restricted.',
          };
        }
        return {
          authorizedWorkspaces: filtered,
          defaultPortal: filtered[0].id,
          restrictionReason: null,
        };
      }

      return {
        authorizedWorkspaces: sessionContext.authorizedWorkspaces || [],
        defaultPortal: sessionContext.defaultWorkspace,
        restrictionReason: sessionContext.restrictionReason || null,
      };
    }

    // Graceful client-side derivation when IAM on external project isn't bound to runtime service account yet
    const list: AuthorizedWorkspaceOption[] = [];
    if (isSuperAdmin) {
      list.push({
        id: 'control_centre',
        label: 'Central Control Centre',
        description: 'Private Super Administrator governance and platform operations console.',
      });
    }
    if (firebaseUser.emailVerified && staffProfile && staffProfile.status === 'ACTIVE') {
      const dept = getDepartmentDefinition(staffProfile.department);
      list.push({
        id: 'department_workplace',
        label: `${dept.label} Workplace`,
        description: dept.workplaceDescription,
        department: staffProfile.department,
      });
    }

    const role = userPrivate?.role || null;
    const status = userPrivate?.accountStatus || null;
    const userRestricted =
      status === 'SUSPENDED' || status === 'REJECTED' || status === 'CLOSED';
    if (role && !userRestricted) {
      list.push({
        id: role,
        label: role === 'client' ? 'Client Workspace' : 'Worker Workspace',
        description:
          role === 'client'
            ? 'Post tasks, evaluate bids, and approve completed work.'
            : 'Browse tasks, submit deliverables, and manage KES payouts.',
      });
    }

    let derivedDefault: WorkspacePortalType | 'pending_staff' | 'restricted' = 'worker';
    let reason: string | null = null;
    if (isSuperAdmin) {
      derivedDefault = 'control_centre';
    } else if (staffProfile) {
      if (staffProfile.status === 'ACTIVE') {
        derivedDefault = 'department_workplace';
      } else if (
        staffProfile.status === 'PENDING_VERIFICATION' ||
        staffProfile.status === 'INVITED'
      ) {
        derivedDefault = 'pending_staff';
      } else {
        derivedDefault = 'restricted';
        reason =
          staffProfile.suspendedReason ||
          `Staff access status is ${staffProfile.status}. Contact your Super Administrator.`;
      }
    } else if (userRestricted) {
      derivedDefault = 'restricted';
      reason =
        userPrivate?.suspendedReason ||
        userPrivate?.statusReason ||
        `Your account status is ${status}.`;
    } else if (role === 'client') {
      derivedDefault = 'client';
    } else {
      derivedDefault = 'worker';
    }

    return {
      authorizedWorkspaces: list,
      defaultPortal: derivedDefault,
      restrictionReason: reason,
    };
  }, [firebaseUser, sessionContext, isSuperAdmin, staffProfile, firestoreStaffProfile, userPrivate]);

  const activeWorkspace: WorkspacePortalType | null = useMemo(() => {
    if (!defaultPortal) return null;
    if (defaultPortal === 'pending_staff' || defaultPortal === 'restricted') {
      // Allow multi-role user who happens to have another valid workspace to see defaultPortal status
      // unless they explicitly switched to an authorized workspace
      if (
        selectedWorkspaceOverride &&
        authorizedWorkspaces.some((w) => w.id === selectedWorkspaceOverride)
      ) {
        return selectedWorkspaceOverride;
      }
      return null;
    }
    if (
      selectedWorkspaceOverride &&
      authorizedWorkspaces.some((w) => w.id === selectedWorkspaceOverride)
    ) {
      return selectedWorkspaceOverride;
    }
    return defaultPortal;
  }, [defaultPortal, selectedWorkspaceOverride, authorizedWorkspaces]);

  const switchWorkspace = useCallback(
    (portal: WorkspacePortalType) => {
      if (authorizedWorkspaces.some((w) => w.id === portal)) {
        setSelectedWorkspaceOverride(portal);
      }
    },
    [authorizedWorkspaces]
  );

  const needsOnboarding = Boolean(
    authReady &&
      firebaseUser &&
      firebaseUser.emailVerified &&
      profileLoaded &&
      !userPrivate &&
      !isSuperAdmin &&
      !staffProfile
  );

  async function provisionAccountDocsWithFallback(
    user: User,
    onboarding: PendingOnboarding
  ): Promise<void> {
    const fallbackUsername =
      onboarding.username?.trim() ||
      `user_${user.uid.slice(0, 8).toLowerCase()}`;
    const displayName =
      onboarding.displayName?.trim() ||
      user.displayName ||
      user.email?.split('@')[0] ||
      'SWAS Member';
    try {
      await registerOperationalProfile(user, {
        role: onboarding.role,
        displayName,
        username: fallbackUsername,
        phone: onboarding.phone?.trim() || '',
        country: onboarding.country?.trim() || 'KE',
        businessName: onboarding.businessName,
      });
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('already taken')) {
        throw err;
      }
      // If backend Admin SDK lacks IAM permissions on externally owned Firebase project, fallback to verified client rules
      if (user.emailVerified) {
        await createUserAccountDocs(
          user,
          onboarding.role,
          onboarding.displayName,
          onboarding.businessName,
          {
            username: onboarding.username,
            phone: onboarding.phone,
            country: onboarding.country,
          }
        );
      }
    }
  }

  async function signInWithGoogle(
    onboarding?: PendingOnboarding,
    rememberMe = true
  ): Promise<boolean> {
    setSigningIn(true);
    setAuthError(null);
    setPendingGoogleLink(null);
    try {
      await setPersistence(auth, rememberMe ? browserLocalPersistence : browserSessionPersistence);
      if (onboarding) {
        savePendingOnboarding({
          role: onboarding.role,
          displayName: onboarding.displayName,
          username: onboarding.username,
          phone: onboarding.phone,
          country: onboarding.country,
          businessName: onboarding.businessName,
        });
      }
      const cred = await signInWithPopup(auth, googleProvider);
      if (onboarding?.acceptedPolicies && onboarding.acceptedPolicies.length > 0) {
        await recordPolicyAcceptances(cred.user.uid, onboarding.acceptedPolicies);
      }
      if (onboarding && cred.user.emailVerified) {
        await provisionAccountDocsWithFallback(cred.user, onboarding);
        clearPendingOnboarding();
        if (cred.user.email) {
          void triggerServerEmailEvent(cred.user, 'account_registered', undefined, {
            role: onboarding.role,
          });
        }
      } else if (cred.user.emailVerified) {
        await syncGoogleProfileMetadataIfNeeded(cred.user);
        void syncVerificationStateBackend(cred.user).catch(() => {});
        if (cred.user.email) {
          void triggerServerEmailEvent(cred.user, 'login_security');
        }
      }
      return true;
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/account-exists-with-different-credential') {
        const pendingCred = GoogleAuthProvider.credentialFromError(err as never);
        const conflictEmail = (err as { customData?: { email?: string } })?.customData?.email || '';
        if (pendingCred && conflictEmail) {
          setPendingGoogleLink({ email: conflictEmail, credential: pendingCred });
        }
      }
      setAuthError(friendlyAuthError(err, 'google'));
      return false;
    } finally {
      setSigningIn(false);
    }
  }

  async function completePendingGoogleLink(password: string): Promise<boolean> {
    if (!pendingGoogleLink) return false;
    setSigningIn(true);
    setAuthError(null);
    try {
      const userCred = await signInWithEmailAndPassword(auth, pendingGoogleLink.email, password);
      await linkWithCredential(userCred.user, pendingGoogleLink.credential);
      await syncGoogleProfileMetadataIfNeeded(userCred.user);
      setPendingGoogleLink(null);
      return true;
    } catch (err) {
      setAuthError(friendlyAuthError(err, 'email'));
      return false;
    } finally {
      setSigningIn(false);
    }
  }

  async function linkGoogleToCurrentUser(): Promise<void> {
    if (!auth.currentUser) {
      throw new Error('Sign in before linking a Google account.');
    }
    try {
      const result = await linkWithPopup(auth.currentUser, googleProvider);
      await syncGoogleProfileMetadataIfNeeded(result.user);
      setFirebaseUser(result.user);
      await pushNotification({
        userId: result.user.uid,
        actorId: result.user.uid,
        type: 'security_alert',
        title: 'Google Account Linked',
        body: 'You can now sign in to your SWAS TASKS account using Google.',
        linkRoute: 'security',
      });
    } catch (err) {
      throw new Error(friendlyAuthError(err, 'google'));
    }
  }

  async function registerWithEmail(params: {
    email: string;
    password: string;
    displayName: string;
    username: string;
    phone: string;
    country: string;
    role: UserRole;
    businessName?: string;
    acceptedPolicies?: PendingPolicyAcceptanceInput[];
  }): Promise<boolean> {
    setSigningIn(true);
    setAuthError(null);
    try {
      const normalizedPhone = normalizePhoneToE164(params.phone, params.country || 'KE');
      const onboardingData: PendingOnboarding = {
        role: params.role,
        displayName: params.displayName,
        username: params.username,
        phone: normalizedPhone,
        country: params.country,
        businessName: params.businessName,
      };
      savePendingOnboarding(onboardingData);
      const cred = await createUserWithEmailAndPassword(auth, params.email.trim(), params.password);
      await updateProfile(cred.user, { displayName: params.displayName.trim() });
      if (params.acceptedPolicies && params.acceptedPolicies.length > 0) {
        await recordPolicyAcceptances(cred.user.uid, params.acceptedPolicies);
      }
      await provisionAccountDocsWithFallback(cred.user, onboardingData).catch(() => {});
      await sendEmailVerification(cred.user, {
        url: 'https://swastasks-hub.vercel.app/#/login',
        handleCodeInApp: false,
      });
      setEmailAuthUnavailable(false);
      return true;
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
        setEmailAuthUnavailable(true);
      }
      clearPendingOnboarding();
      setAuthError(friendlyAuthError(err, 'email'));
      return false;
    } finally {
      setSigningIn(false);
    }
  }

  async function registerStaffAccountWithEmail(params: {
    email: string;
    password: string;
    displayName: string;
  }): Promise<User | null> {
    setSigningIn(true);
    setAuthError(null);
    clearPendingOnboarding();
    try {
      const cred = await createUserWithEmailAndPassword(auth, params.email.trim(), params.password);
      await updateProfile(cred.user, { displayName: params.displayName.trim() });
      await sendEmailVerification(cred.user, {
        url: 'https://swastasks-hub.vercel.app/#/login',
        handleCodeInApp: false,
      });
      setEmailAuthUnavailable(false);
      return cred.user;
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
        setEmailAuthUnavailable(true);
      }
      setAuthError(friendlyAuthError(err, 'email'));
      return null;
    } finally {
      setSigningIn(false);
    }
  }

  async function loginWithEmail(
    email: string,
    password: string,
    rememberMe = true
  ): Promise<boolean> {
    setSigningIn(true);
    setAuthError(null);
    try {
      await setPersistence(auth, rememberMe ? browserLocalPersistence : browserSessionPersistence);
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      setEmailAuthUnavailable(false);
      if (cred.user.emailVerified && cred.user.email) {
        void triggerServerEmailEvent(cred.user, 'login_security');
      }
      return true;
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
        setEmailAuthUnavailable(true);
      }
      setAuthError(friendlyAuthError(err, 'email'));
      return false;
    } finally {
      setSigningIn(false);
    }
  }

  function clearRecaptchaVerifier() {
    if (recaptchaVerifierRef.current) {
      try {
        recaptchaVerifierRef.current.clear();
      } catch {
        // ignore clear error
      }
      recaptchaVerifierRef.current = null;
    }
  }

  function resetPhoneAuthChallenge() {
    phoneConfirmationRef.current = null;
    clearRecaptchaVerifier();
  }

  function getOrCreateRecaptchaVerifier(containerId: string): RecaptchaVerifier {
    clearRecaptchaVerifier();
    const verifier = new RecaptchaVerifier(auth, containerId, { size: 'invisible' });
    recaptchaVerifierRef.current = verifier;
    return verifier;
  }

  async function syncVerifiedPhoneBackend(user: User): Promise<void> {
    try {
      const token = await user.getIdToken(true);
      await fetch('/api/auth/sync-phone-verification', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
    } catch {
      // non-fatal when backend IAM is unconfigured in preview
    }
  }

  async function sendPhoneSignInOtp(
    phoneNumber: string,
    containerId = 'swas-recaptcha-container',
    rememberMe = true
  ): Promise<boolean> {
    setSigningIn(true);
    setAuthError(null);
    try {
      const normalized = normalizePhoneToE164(phoneNumber, 'KE');
      await setPersistence(auth, rememberMe ? browserLocalPersistence : browserSessionPersistence);
      const verifier = getOrCreateRecaptchaVerifier(containerId);
      const confirmation = await signInWithPhoneNumber(auth, normalized, verifier);
      phoneConfirmationRef.current = confirmation;
      return true;
    } catch (err) {
      clearRecaptchaVerifier();
      setAuthError(friendlyAuthError(err, 'phone'));
      return false;
    } finally {
      setSigningIn(false);
    }
  }

  async function confirmPhoneSignInOtp(code: string): Promise<boolean> {
    if (!phoneConfirmationRef.current) {
      setAuthError('Request an SMS verification code first.');
      return false;
    }
    setSigningIn(true);
    setAuthError(null);
    try {
      const trimmed = code.trim();
      if (!/^\d{4,8}$/.test(trimmed)) {
        throw new Error('Enter the 6-digit SMS code sent to your phone.');
      }
      const cred = await phoneConfirmationRef.current.confirm(trimmed);
      phoneConfirmationRef.current = null;
      clearRecaptchaVerifier();
      await syncVerifiedPhoneBackend(cred.user);
      return true;
    } catch (err) {
      setAuthError(friendlyAuthError(err, 'phone'));
      return false;
    } finally {
      setSigningIn(false);
    }
  }

  async function sendPhoneLinkOtp(
    phoneNumber: string,
    containerId = 'swas-security-recaptcha'
  ): Promise<void> {
    if (!auth.currentUser) {
      throw new Error('Sign in before verifying a phone number.');
    }
    try {
      const normalized = normalizePhoneToE164(phoneNumber, 'KE');
      const verifier = getOrCreateRecaptchaVerifier(containerId);
      const confirmation = await linkWithPhoneNumber(auth.currentUser, normalized, verifier);
      phoneConfirmationRef.current = confirmation;
    } catch (err) {
      clearRecaptchaVerifier();
      throw new Error(friendlyAuthError(err, 'phone'));
    }
  }

  async function confirmPhoneLinkOtp(code: string): Promise<string> {
    if (!auth.currentUser || !phoneConfirmationRef.current) {
      throw new Error('Request an SMS verification code first.');
    }
    try {
      const trimmed = code.trim();
      if (!/^\d{4,8}$/.test(trimmed)) {
        throw new Error('Enter the 6-digit SMS verification code.');
      }
      const cred = await phoneConfirmationRef.current.confirm(trimmed);
      phoneConfirmationRef.current = null;
      clearRecaptchaVerifier();
      await cred.user.reload();
      await syncVerifiedPhoneBackend(cred.user);
      setFirebaseUser(auth.currentUser);
      await loadSessionContextForUser(cred.user);
      await pushNotification({
        userId: cred.user.uid,
        actorId: cred.user.uid,
        type: 'security_alert',
        title: 'Phone Number Verified',
        body: `Your phone number (${cred.user.phoneNumber || 'verified'}) is now linked and verified.`,
        linkRoute: 'security',
      });
      return cred.user.phoneNumber || '';
    } catch (err) {
      throw new Error(friendlyAuthError(err, 'phone'));
    }
  }

  async function resetPassword(email: string): Promise<boolean> {
    setSigningIn(true);
    setAuthError(null);
    try {
      await requestAntiEnumerationPasswordReset(email);
      return true;
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? err.message
          : 'Unable to process password reset request. Please wait a moment and try again.'
      );
      return false;
    } finally {
      setSigningIn(false);
    }
  }

  async function changeAccountPassword(currentPassword: string, newPassword: string): Promise<void> {
    if (!firebaseUser || !firebaseUser.email) {
      throw new Error('No email-authenticated user found.');
    }
    const isPasswordProvider = firebaseUser.providerData.some(
      (p) => p.providerId === 'password'
    );
    if (!isPasswordProvider) {
      throw new Error(
        'This account uses Google Sign-In. Manage your password directly in your Google Account security settings.'
      );
    }
    if (newPassword.length < 8) {
      throw new Error('New password must be at least 8 characters long.');
    }

    try {
      const cred = EmailAuthProvider.credential(firebaseUser.email, currentPassword);
      await reauthenticateWithCredential(firebaseUser, cred);
      await updatePassword(firebaseUser, newPassword);
      await pushNotification({
        userId: firebaseUser.uid,
        actorId: firebaseUser.uid,
        type: 'security_alert',
        title: 'Password Updated',
        body: 'Your SWAS TASKS account password was updated successfully.',
        linkRoute: 'security',
      });
      if (firebaseUser.email) {
        void dispatchPlatformEmail({
          user: firebaseUser,
          surface: 'website',
          category: 'login_security',
          recipientEmail: firebaseUser.email,
          subject: '[SWAS TASKS] Security Notice: Password Changed',
          bodyText:
            'Your SWAS TASKS account password was updated. If you did not perform this change, contact swastaskorg@gmail.com immediately.',
        });
      }
    } catch (err) {
      throw new Error(friendlyAuthError(err, 'email'));
    }
  }

  async function reauthenticateCurrentUser(password?: string): Promise<void> {
    if (!auth.currentUser) {
      throw new Error('Sign in before confirming your identity.');
    }
    const user = auth.currentUser;
    const hasPassword = user.providerData.some((p) => p.providerId === 'password');
    const hasGoogle = user.providerData.some((p) => p.providerId === 'google.com');

    try {
      if (password && hasPassword && user.email) {
        const cred = EmailAuthProvider.credential(user.email, password);
        await reauthenticateWithCredential(user, cred);
        return;
      }
      if (hasGoogle) {
        await reauthenticateWithPopup(user, googleProvider);
        return;
      }
      if (hasPassword && user.email) {
        throw new Error('Enter your account password to verify this payout change.');
      }
      throw new Error('Re-authentication provider unavailable.');
    } catch (err) {
      throw new Error(friendlyAuthError(err, hasGoogle && !password ? 'google' : 'email'));
    }
  }

  async function resendVerificationEmail(): Promise<void> {
    if (!firebaseUser) return;
    await sendEmailVerification(firebaseUser, {
      url: 'https://swastasks-hub.vercel.app/#/login',
      handleCodeInApp: false,
    });
  }

  async function refreshVerificationState(): Promise<boolean> {
    if (!firebaseUser) return false;
    await firebaseUser.reload();
    await firebaseUser.getIdToken(true);
    const refreshed = auth.currentUser;
    if (refreshed) {
      setFirebaseUser(refreshed);
      if (refreshed.emailVerified) {
        const pending = readPendingOnboarding();
        if (pending) {
          await provisionAccountDocsWithFallback(refreshed, pending);
          clearPendingOnboarding();
        }
        await syncVerificationStateBackend(refreshed).catch(() => {});
        await loadSessionContextForUser(refreshed);
        return true;
      }
    }
    return false;
  }

  async function completeOnboarding(onboarding: PendingOnboarding): Promise<void> {
    if (!firebaseUser) return;
    if (onboarding.acceptedPolicies && onboarding.acceptedPolicies.length > 0) {
      await recordPolicyAcceptances(firebaseUser.uid, onboarding.acceptedPolicies);
    }
    await provisionAccountDocsWithFallback(firebaseUser, onboarding);
    clearPendingOnboarding();
    if (firebaseUser.email) {
      void triggerServerEmailEvent(firebaseUser, 'account_registered', undefined, {
        role: onboarding.role,
      });
    }
  }

  async function logout(): Promise<void> {
    clearPendingOnboarding();
    setPendingGoogleLink(null);
    setAuthError(null);
    await signOut(auth);
  }

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        userPrivate,
        publicProfile,
        isSuperAdmin,
        sessionContext,
        staffProfile,
        authorizedWorkspaces,
        activeWorkspace,
        defaultPortal,
        restrictionReason,
        switchWorkspace,
        refreshSessionContext,
        profileLoaded,
        needsOnboarding,
        authReady,
        signingIn,
        authError,
        emailAuthUnavailable,
        pendingGoogleLink,
        clearAuthError: () => setAuthError(null),
        clearPendingGoogleLink: () => setPendingGoogleLink(null),
        signInWithGoogle,
        completePendingGoogleLink,
        linkGoogleToCurrentUser,
        registerWithEmail,
        registerStaffAccountWithEmail,
        loginWithEmail,
        sendPhoneSignInOtp,
        confirmPhoneSignInOtp,
        sendPhoneLinkOtp,
        confirmPhoneLinkOtp,
        resetPhoneAuthChallenge,
        resetPassword,
        changeAccountPassword,
        reauthenticateCurrentUser,
        resendVerificationEmail,
        refreshVerificationState,
        completeOnboarding,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
