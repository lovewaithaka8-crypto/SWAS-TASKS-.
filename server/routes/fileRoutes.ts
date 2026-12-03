import crypto from 'node:crypto';
import type { Express, Response } from 'express';
import { adminDb, adminStorage, firebaseProjectInfo, isPermissionDeniedError } from '../lib/firebaseAdmin';
import { sendApiError, sendApiSuccess } from '../lib/apiResponse';
import {
  actorCanAccessDepartment,
  requireVerifiedActor,
  type ControlRequest,
} from '../lib/departments';

export type FileAssetCategory =
  | 'branding_logo'
  | 'branding_background'
  | 'avatar'
  | 'staff_document'
  | 'task_attachment'
  | 'submission_deliverable'
  | 'finance_receipt'
  | 'dispute_evidence'
  | 'report';

const VALID_FILE_CATEGORIES = new Set<FileAssetCategory>([
  'branding_logo',
  'branding_background',
  'avatar',
  'staff_document',
  'task_attachment',
  'submission_deliverable',
  'finance_receipt',
  'dispute_evidence',
  'report',
]);

const ALLOWED_STORAGE_PREFIXES = [
  'branding/',
  'avatars/',
  'staff/',
  'tasks/',
  'submissions/',
  'finance/',
  'disputes/',
  'reports/',
] as const;

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/svg+xml',
  'image/gif',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/csv',
  'text/plain',
]);

const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB

function makeAssetId(): string {
  return `file_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function isValidStorageDownloadUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isSafeStoragePath(storagePath: string): boolean {
  if (!storagePath || storagePath.length > 500) return false;
  if (storagePath.includes('..') || storagePath.startsWith('/')) return false;
  return ALLOWED_STORAGE_PREFIXES.some((prefix) => storagePath.startsWith(prefix));
}

function canActorReadAllFiles(req: ControlRequest): boolean {
  const actor = req.actor;
  if (!actor) return false;
  if (actor.isSuperAdmin) return true;
  return (
    actorCanAccessDepartment(actor, 'task_monitoring', 'view') ||
    actorCanAccessDepartment(actor, 'bids_assignments', 'view') ||
    actorCanAccessDepartment(actor, 'finance_control', 'view') ||
    actorCanAccessDepartment(actor, 'platform_settings', 'view') ||
    actorCanAccessDepartment(actor, 'activity_logs', 'view')
  );
}

function handleFileError(res: Response, err: unknown, fallback: string): void {
  if (isPermissionDeniedError(err)) {
    sendApiError(
      res,
      503,
      'FIREBASE_ADMIN_IAM_REQUIRED',
      'Backend Firebase Admin SDK lacks Firestore permissions on swas-tasks-control-centre.',
      { detail: err instanceof Error ? err.message : String(err) }
    );
    return;
  }
  sendApiError(res, 500, 'FILE_REGISTRY_ERROR', err instanceof Error ? err.message : fallback);
}

export function registerFileRoutes(app: Express): void {
  app.get('/api/files', requireVerifiedActor, async (req: ControlRequest, res: Response) => {
    try {
      const actor = req.actor!;
      const categoryFilter = String(req.query.category || '').trim();
      const canReadAll = canActorReadAllFiles(req);

      const baseQuery = canReadAll
        ? adminDb.collection('fileAssets')
        : adminDb.collection('fileAssets').where('uploadedBy', '==', actor.uid);

      const snap = await baseQuery.get();
      let files: Array<Record<string, unknown> & { id: string }> = snap.docs.map((d) => ({
        ...(d.data() as Record<string, unknown>),
        id: d.id,
      }));

      if (categoryFilter && VALID_FILE_CATEGORIES.has(categoryFilter as FileAssetCategory)) {
        files = files.filter((f) => f.category === categoryFilter);
      }

      files.sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));
      files = files.slice(0, 200);

      sendApiSuccess(res, {
        fileAssets: files,
        storageBucket: firebaseProjectInfo.storageBucket,
      });
    } catch (err) {
      handleFileError(res, err, 'Unable to load file assets registry.');
    }
  });

  app.post('/api/files', requireVerifiedActor, async (req: ControlRequest, res: Response) => {
    try {
      const actor = req.actor!;
      const body = (req.body || {}) as {
        fileName?: string;
        mimeType?: string;
        sizeBytes?: number;
        storagePath?: string;
        downloadUrl?: string;
        category?: string;
        relatedEntityType?: string;
        relatedEntityId?: string;
        visibility?: 'private' | 'workspace' | 'public';
      };

      const fileName = String(body.fileName || '').trim().slice(0, 160);
      const mimeType = String(body.mimeType || '').trim().toLowerCase().slice(0, 120);
      const sizeBytes = Number(body.sizeBytes || 0);
      const storagePath = String(body.storagePath || '').trim().slice(0, 500);
      const downloadUrl = String(body.downloadUrl || '').trim().slice(0, 1000);
      const category = String(body.category || '').trim() as FileAssetCategory;
      const relatedEntityType = String(body.relatedEntityType || '').trim().slice(0, 60);
      const relatedEntityId = String(body.relatedEntityId || '').trim().slice(0, 128);

      if (!fileName) {
        sendApiError(res, 400, 'INVALID_FILE_NAME', 'File name is required.');
        return;
      }
      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        sendApiError(res, 400, 'UNSUPPORTED_MIME_TYPE', `Unsupported file type "${mimeType || 'unknown'}".`);
        return;
      }
      if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_FILE_SIZE_BYTES) {
        sendApiError(res, 400, 'INVALID_FILE_SIZE', 'File size must be between 1 byte and 25 MB.');
        return;
      }
      if (!isSafeStoragePath(storagePath)) {
        sendApiError(res, 400, 'INVALID_STORAGE_PATH', 'Invalid Firebase Storage object path.');
        return;
      }
      if (!isValidStorageDownloadUrl(downloadUrl)) {
        sendApiError(res, 400, 'INVALID_DOWNLOAD_URL', 'Valid HTTPS downloadUrl is required.');
        return;
      }
      if (!VALID_FILE_CATEGORIES.has(category)) {
        sendApiError(res, 400, 'INVALID_FILE_CATEGORY', 'Unsupported file asset category.');
        return;
      }

      // Enforce per-path authorization
      if (storagePath.startsWith('branding/')) {
        const canBrand =
          actor.isSuperAdmin || actorCanAccessDepartment(actor, 'platform_settings', 'edit');
        if (!canBrand) {
          sendApiError(res, 403, 'FORBIDDEN', 'Only Super Admins or Platform Settings staff may register branding assets.');
          return;
        }
      } else if (
        storagePath.startsWith('avatars/') ||
        storagePath.startsWith('staff/') ||
        storagePath.startsWith('submissions/')
      ) {
        const ownerSegment = storagePath.split('/')[1] || '';
        if (!actor.isSuperAdmin && ownerSegment !== actor.uid) {
          sendApiError(res, 403, 'FORBIDDEN', 'Cannot register Storage asset under another user directory.');
          return;
        }
      } else if (storagePath.startsWith('finance/')) {
        const ownerSegment = storagePath.split('/')[1] || '';
        const canFinance =
          actor.isSuperAdmin || actorCanAccessDepartment(actor, 'finance_control', 'edit');
        if (!canFinance && ownerSegment !== actor.uid) {
          sendApiError(res, 403, 'FORBIDDEN', 'Unauthorized finance Storage directory.');
          return;
        }
      }

      const id = makeAssetId();
      const nowMs = Date.now();
      const visibility =
        body.visibility === 'public' || body.visibility === 'workspace'
          ? body.visibility
          : storagePath.startsWith('branding/')
            ? 'public'
            : 'workspace';

      const record = {
        id,
        fileName,
        mimeType,
        sizeBytes: Math.round(sizeBytes),
        storagePath,
        bucketName: firebaseProjectInfo.storageBucket,
        downloadUrl,
        category,
        visibility,
        uploadedBy: actor.uid,
        uploadedByEmail: actor.email,
        ...(relatedEntityType ? { relatedEntityType } : {}),
        ...(relatedEntityId ? { relatedEntityId } : {}),
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      };

      await adminDb.collection('fileAssets').doc(id).set(record);

      sendApiSuccess(res, { fileAsset: record }, { status: 201, message: 'File asset metadata saved.' });
    } catch (err) {
      handleFileError(res, err, 'Failed to register uploaded file metadata.');
    }
  });

  app.delete('/api/files/:id', requireVerifiedActor, async (req: ControlRequest, res: Response) => {
    try {
      const actor = req.actor!;
      const id = String(req.params.id || '').trim();
      if (!id) {
        sendApiError(res, 400, 'INVALID_FILE_ID', 'File asset ID is required.');
        return;
      }

      const ref = adminDb.collection('fileAssets').doc(id);
      const snap = await ref.get();
      if (!snap.exists) {
        sendApiError(res, 404, 'FILE_ASSET_NOT_FOUND', 'File asset record not found.');
        return;
      }

      const existing = snap.data() as Record<string, unknown>;
      const isOwner = existing.uploadedBy === actor.uid;
      if (!actor.isSuperAdmin && !isOwner) {
        sendApiError(res, 403, 'FORBIDDEN', 'You can only delete files you uploaded.');
        return;
      }

      const storagePath = String(existing.storagePath || '').trim();
      const bucketName = String(existing.bucketName || firebaseProjectInfo.storageBucket || '').trim();
      if (storagePath && bucketName) {
        await adminStorage.bucket(bucketName).file(storagePath).delete({ ignoreNotFound: true }).catch(() => undefined);
      }

      await ref.delete();
      sendApiSuccess(res, { deletedId: id }, { message: 'File asset deleted.' });
    } catch (err) {
      handleFileError(res, err, 'Failed to delete file asset.');
    }
  });
}
