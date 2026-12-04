import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { cert, getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage, type Storage } from 'firebase-admin/storage';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const INTENDED_FIREBASE_PROJECT_ID = 'swas-tasks-control-centre';

interface FallbackAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
}

function readFallbackAppletConfig(): FallbackAppletConfig {
  try {
    const configPath = path.resolve(__dirname, '../../firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return {};
    const raw = fs.readFileSync(configPath, 'utf-8');
    return JSON.parse(raw) as FallbackAppletConfig;
  } catch {
    return {};
  }
}

export interface ParsedServiceAccountResult {
  serviceAccount: Record<string, string> | null;
  error: string | null;
  source?: 'service_account_json' | 'split_env_vars';
}

export function parseServiceAccountJson(rawInput: string): ParsedServiceAccountResult {
  const raw = rawInput.trim();
  if (!raw) {
    return { serviceAccount: null, error: null };
  }

  let jsonText = raw;
  if (!raw.startsWith('{')) {
    try {
      const decoded = Buffer.from(raw, 'base64').toString('utf-8').trim();
      if (decoded.startsWith('{')) {
        jsonText = decoded;
      }
    } catch {
      return {
        serviceAccount: null,
        error: 'FIREBASE_SERVICE_ACCOUNT_JSON is neither valid JSON nor base64-encoded JSON.',
      };
    }
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return {
      serviceAccount: null,
      error: 'FIREBASE_SERVICE_ACCOUNT_JSON contains invalid JSON.',
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      serviceAccount: null,
      error: 'FIREBASE_SERVICE_ACCOUNT_JSON must be a JSON object.',
    };
  }

  const record = parsed as Record<string, unknown>;
  const projectId = typeof record.project_id === 'string' ? record.project_id.trim() : '';
  const clientEmail = typeof record.client_email === 'string' ? record.client_email.trim() : '';
  const privateKeyRaw = typeof record.private_key === 'string' ? record.private_key : '';
  const privateKey = privateKeyRaw.replace(/\\n/g, '\n').trim();

  if (!projectId || !clientEmail || !privateKey) {
    return {
      serviceAccount: null,
      error:
        'FIREBASE_SERVICE_ACCOUNT_JSON is missing one or more required fields (project_id, client_email, private_key).',
    };
  }

  if (!privateKey.includes('-----BEGIN')) {
    return {
      serviceAccount: null,
      error: 'FIREBASE_SERVICE_ACCOUNT_JSON private_key is not a valid PEM private key.',
    };
  }

  const normalized: Record<string, string> = {};
  for (const [k, v] of Object.entries(record)) {
    if (typeof v === 'string') {
      normalized[k] = k === 'private_key' ? privateKey : v;
    }
  }
  normalized.project_id = projectId;
  normalized.client_email = clientEmail;
  normalized.private_key = privateKey;

  return { serviceAccount: normalized, error: null, source: 'service_account_json' };
}

export function parseSplitServiceAccountEnv(
  env: NodeJS.ProcessEnv,
  resolvedProjectIdHint?: string
): ParsedServiceAccountResult {
  const clientEmail = (env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKeyRaw = (env.FIREBASE_PRIVATE_KEY || '').trim();
  if (!clientEmail && !privateKeyRaw) {
    return { serviceAccount: null, error: null };
  }
  if (!clientEmail || !privateKeyRaw) {
    return {
      serviceAccount: null,
      error:
        'Both FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY must be set when using split Firebase Admin credentials.',
    };
  }

  const unquotedKey = privateKeyRaw.replace(/^["']|["']$/g, '');
  const privateKey = unquotedKey.replace(/\\n/g, '\n').trim();
  if (!privateKey.includes('-----BEGIN')) {
    return {
      serviceAccount: null,
      error: 'FIREBASE_PRIVATE_KEY is not a valid PEM private key.',
    };
  }

  const projectId = (
    env.FIREBASE_PROJECT_ID ||
    env.VITE_FIREBASE_PROJECT_ID ||
    resolvedProjectIdHint ||
    INTENDED_FIREBASE_PROJECT_ID
  ).trim();

  return {
    serviceAccount: {
      project_id: projectId,
      client_email: clientEmail,
      private_key: privateKey,
    },
    error: null,
    source: 'split_env_vars',
  };
}

export type CredentialSource =
  | 'service_account_json'
  | 'split_env_vars'
  | 'google_application_credentials'
  | 'adc_default';

export interface ResolvedFirebaseAdminConfig {
  resolvedProjectId: string;
  resolvedDatabaseId: string;
  resolvedStorageBucket: string;
  serviceAccount: Record<string, string> | null;
  credentialSource: CredentialSource;
  credentialError: string | null;
  projectMismatchWithServiceAccount: boolean;
  configuredViaEnv: boolean;
  hasExplicitServiceAccountJson: boolean;
  hasSplitEnvCredentials: boolean;
  hasGoogleApplicationCredentialsFile: boolean;
}

export function resolveFirebaseAdminConfig(
  env: NodeJS.ProcessEnv,
  fallbackConfig: FallbackAppletConfig
): ResolvedFirebaseAdminConfig {
  const envProjectId = (env.FIREBASE_PROJECT_ID || env.VITE_FIREBASE_PROJECT_ID || '').trim();
  const envDatabaseId = (env.FIREBASE_DATABASE_ID || env.VITE_FIREBASE_DATABASE_ID || '').trim();
  const envStorageBucket = (env.FIREBASE_STORAGE_BUCKET || env.VITE_FIREBASE_STORAGE_BUCKET || '').trim();
  const hasGoogleApplicationCredentialsFile = Boolean(
    (env.GOOGLE_APPLICATION_CREDENTIALS || '').trim()
  );

  const parsedSa = parseServiceAccountJson(env.FIREBASE_SERVICE_ACCOUNT_JSON || '');
  const parsedSplit = !parsedSa.serviceAccount && !parsedSa.error
    ? parseSplitServiceAccountEnv(env, envProjectId || fallbackConfig.projectId)
    : { serviceAccount: null, error: null };

  const serviceAccount = parsedSa.serviceAccount || parsedSplit.serviceAccount;
  const credentialError = parsedSa.error || parsedSplit.error || null;

  const resolvedProjectId =
    envProjectId ||
    serviceAccount?.project_id ||
    fallbackConfig.projectId ||
    INTENDED_FIREBASE_PROJECT_ID;

  // Never inherit the fallback AI Studio starter database ID when an explicit project
  // (via FIREBASE_PROJECT_ID, VITE_FIREBASE_PROJECT_ID, or service account project_id) is used.
  const usingExplicitProject = Boolean(envProjectId || serviceAccount?.project_id);
  const resolvedDatabaseId = usingExplicitProject
    ? envDatabaseId || '(default)'
    : envDatabaseId || fallbackConfig.firestoreDatabaseId || '(default)';

  const resolvedStorageBucket =
    envStorageBucket ||
    (!usingExplicitProject ? fallbackConfig.storageBucket || '' : '') ||
    `${resolvedProjectId}.firebasestorage.app`;

  const projectMismatchWithServiceAccount = Boolean(
    envProjectId && serviceAccount?.project_id && envProjectId !== serviceAccount.project_id
  );

  const credentialSource: CredentialSource = parsedSa.serviceAccount
    ? 'service_account_json'
    : parsedSplit.serviceAccount
      ? 'split_env_vars'
      : hasGoogleApplicationCredentialsFile
        ? 'google_application_credentials'
        : 'adc_default';

  return {
    resolvedProjectId,
    resolvedDatabaseId,
    resolvedStorageBucket,
    serviceAccount,
    credentialSource,
    credentialError,
    projectMismatchWithServiceAccount,
    configuredViaEnv: Boolean(
      envProjectId || serviceAccount || hasGoogleApplicationCredentialsFile
    ),
    hasExplicitServiceAccountJson: Boolean(parsedSa.serviceAccount),
    hasSplitEnvCredentials: Boolean(parsedSplit.serviceAccount),
    hasGoogleApplicationCredentialsFile,
  };
}

const fallback = readFallbackAppletConfig();
const resolved = resolveFirebaseAdminConfig(process.env, fallback);

let initCredentialError: string | null = resolved.credentialError;

function getOrInitializeAdminApp(): App {
  if (getApps().length > 0) {
    return getApp();
  }
  if (resolved.serviceAccount) {
    try {
      return initializeApp({
        credential: cert(resolved.serviceAccount as never),
        projectId: resolved.resolvedProjectId,
        storageBucket: resolved.resolvedStorageBucket,
      });
    } catch {
      initCredentialError =
        'Failed to initialize Firebase Admin SDK using configured service account credentials.';
      return getApps().length > 0
        ? getApp()
        : initializeApp({
            projectId: resolved.resolvedProjectId,
            storageBucket: resolved.resolvedStorageBucket,
          });
    }
  }
  return initializeApp({
    projectId: resolved.resolvedProjectId,
    storageBucket: resolved.resolvedStorageBucket,
  });
}

const adminApp: App = getOrInitializeAdminApp();
const adminAuth: Auth = getAuth(adminApp);
const adminDb: Firestore =
  !resolved.resolvedDatabaseId || resolved.resolvedDatabaseId === '(default)'
    ? getFirestore(adminApp)
    : getFirestore(adminApp, resolved.resolvedDatabaseId);
const adminStorage: Storage = getStorage(adminApp);

export { adminApp, adminAuth, adminDb, adminStorage };

export const firebaseProjectInfo = {
  intendedProjectId: INTENDED_FIREBASE_PROJECT_ID,
  activeProjectId: resolved.resolvedProjectId,
  activeDatabaseId: resolved.resolvedDatabaseId,
  storageBucket: resolved.resolvedStorageBucket,
  matchesIntendedProject: resolved.resolvedProjectId === INTENDED_FIREBASE_PROJECT_ID,
  configuredViaEnv: resolved.configuredViaEnv,
  credentialSource: resolved.credentialSource,
  hasExplicitServiceAccountJson: resolved.hasExplicitServiceAccountJson,
  hasSplitEnvCredentials: resolved.hasSplitEnvCredentials,
  hasGoogleApplicationCredentialsFile: resolved.hasGoogleApplicationCredentialsFile,
  serviceAccountEmail: resolved.serviceAccount?.client_email || null,
};

export function logAdminSdkStartupDiagnostics(): void {
  const statusLabel = initCredentialError
    ? `CREDENTIAL_WARNING (${initCredentialError})`
    : 'INITIALIZED';
  console.info(
    `[FirebaseAdmin] status=${statusLabel} activeProject=${resolved.resolvedProjectId} intendedProject=${INTENDED_FIREBASE_PROJECT_ID} matchesIntended=${firebaseProjectInfo.matchesIntendedProject} db=${resolved.resolvedDatabaseId} credentialSource=${resolved.credentialSource}`
  );
  if (resolved.projectMismatchWithServiceAccount) {
    console.warn(
      '[FirebaseAdmin] FIREBASE_PROJECT_ID differs from configured service account project_id.'
    );
  }
}

export function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { code?: unknown; message?: unknown };
  const code = record.code;
  const msg = String(record.message || '').toLowerCase();
  return (
    code === 7 ||
    code === 'permission-denied' ||
    code === 'PERMISSION_DENIED' ||
    msg.includes('permission_denied') ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('caller does not have permission') ||
    msg.includes('could not load the default credentials') ||
    msg.includes('could not refresh access token') ||
    msg.includes('unable to detect a project id')
  );
}

export interface FirebaseAdminHealthResult {
  intendedProjectId: string;
  activeProjectId: string;
  activeDatabaseId: string;
  storageBucket: string;
  matchesIntendedProject: boolean;
  configuredViaEnv: boolean;
  credentialSource: CredentialSource;
  hasExplicitServiceAccountJson: boolean;
  hasSplitEnvCredentials: boolean;
  hasGoogleApplicationCredentialsFile: boolean;
  serviceAccountEmail: string | null;
  status: 'connected' | 'permission_denied' | 'credentials_missing' | 'error';
  firestoreReadable: boolean;
  firestoreWritable: boolean | null;
  storageBucketAccessible: boolean | null;
  detail: string;
  checkedAt: string;
}

export async function checkAdminFirestoreHealth(
  options: { checkWrite?: boolean; checkStorage?: boolean } = {}
): Promise<FirebaseAdminHealthResult> {
  const checkedAt = new Date().toISOString();

  if (initCredentialError) {
    return {
      ...firebaseProjectInfo,
      status: 'credentials_missing',
      firestoreReadable: false,
      firestoreWritable: null,
      storageBucketAccessible: null,
      detail: initCredentialError,
      checkedAt,
    };
  }

  let firestoreWritable: boolean | null = null;
  let storageBucketAccessible: boolean | null = null;

  try {
    await adminDb.collection('adminSettings').doc('autoApproval').get();

    if (options.checkWrite) {
      try {
        const probeRef = adminDb.collection('_health').doc('admin_sdk_probe');
        await probeRef.set({ checkedAtMs: Date.now(), source: resolved.credentialSource });
        await probeRef.delete();
        firestoreWritable = true;
      } catch {
        firestoreWritable = false;
      }
    }

    if (options.checkStorage && resolved.resolvedStorageBucket) {
      try {
        const [exists] = await adminStorage.bucket(resolved.resolvedStorageBucket).exists();
        storageBucketAccessible = Boolean(exists);
      } catch {
        storageBucketAccessible = false;
      }
    }

    const mismatchNote = resolved.projectMismatchWithServiceAccount
      ? ' Warning: FIREBASE_PROJECT_ID does not match configured service account project_id.'
      : '';
    const detail = firebaseProjectInfo.matchesIntendedProject
      ? `Firebase Admin SDK connected to project "${resolved.resolvedProjectId}" (database "${resolved.resolvedDatabaseId}", source "${resolved.credentialSource}").${mismatchNote}`
      : `Connected to fallback project "${resolved.resolvedProjectId}" (database "${resolved.resolvedDatabaseId}"), not intended project "${INTENDED_FIREBASE_PROJECT_ID}". Configure FIREBASE_PROJECT_ID and credentials for "${INTENDED_FIREBASE_PROJECT_ID}".${mismatchNote}`;

    return {
      ...firebaseProjectInfo,
      status: 'connected',
      firestoreReadable: true,
      firestoreWritable,
      storageBucketAccessible,
      detail,
      checkedAt,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const lower = msg.toLowerCase();
    const credsMissing =
      lower.includes('could not load the default credentials') ||
      lower.includes('could not refresh access token') ||
      lower.includes('unable to detect a project id') ||
      lower.includes('metadata server');
    const permDenied = isPermissionDeniedError(err) && !credsMissing;
    const targetNote = firebaseProjectInfo.matchesIntendedProject
      ? ''
      : ` [Active project "${resolved.resolvedProjectId}" != intended "${INTENDED_FIREBASE_PROJECT_ID}". Set FIREBASE_PROJECT_ID=${INTENDED_FIREBASE_PROJECT_ID} and grant roles/datastore.user or configure FIREBASE_SERVICE_ACCOUNT_JSON / FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY.]`;

    return {
      ...firebaseProjectInfo,
      status: credsMissing ? 'credentials_missing' : permDenied ? 'permission_denied' : 'error',
      firestoreReadable: false,
      firestoreWritable: null,
      storageBucketAccessible: null,
      detail: `${msg}${targetNote}`,
      checkedAt,
    };
  }
}
