import { collection, doc, getDocs, query, setDoc, where } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import type { User } from 'firebase/auth';
import { db, storage } from './firebase';
import { parseJsonApiResponse } from './apiClient';
import type { FileAssetCategory, FileAssetRecord } from '../types/marketplace';

const IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/svg+xml',
  'image/gif',
]);

const DOCUMENT_AND_IMAGE_MIME_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'text/csv',
]);

export function sanitizeStorageFileName(fileName: string, fallbackName = 'asset'): string {
  const cleaned = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 48);
  return cleaned || fallbackName;
}

export function validateFileForCategory(
  file: File,
  category: FileAssetCategory
): { storageFolder: string; maxBytes: number } {
  const isImageOnly =
    category === 'branding_logo' || category === 'branding_background' || category === 'avatar';

  if (isImageOnly && !IMAGE_MIME_TYPES.has(file.type)) {
    throw new Error('Only PNG, JPG, WebP, GIF, or SVG image files are supported.');
  }
  if (!isImageOnly && !DOCUMENT_AND_IMAGE_MIME_TYPES.has(file.type)) {
    throw new Error(
      'Unsupported file format. Allowed formats: PDF, DOC, DOCX, PNG, JPG, WEBP, CSV, or TXT.'
    );
  }

  const maxBytes =
    category === 'branding_logo' || category === 'avatar'
      ? 2 * 1024 * 1024
      : category === 'branding_background'
        ? 5 * 1024 * 1024
        : category === 'report'
          ? 25 * 1024 * 1024
          : 10 * 1024 * 1024;

  if (file.size <= 0 || file.size > maxBytes) {
    const mb = Math.round(maxBytes / (1024 * 1024));
    throw new Error(`File size must be greater than 0 and under ${mb} MB.`);
  }

  return {
    storageFolder: category,
    maxBytes,
  };
}

function buildStoragePath(params: {
  uid: string;
  category: FileAssetCategory;
  safeName: string;
  relatedEntityId?: string;
}): string {
  const ts = Date.now();
  switch (params.category) {
    case 'branding_logo':
      return `branding/logo_${ts}_${params.safeName}`;
    case 'branding_background':
      return `branding/background_${ts}_${params.safeName}`;
    case 'avatar':
      return `avatars/${params.uid}/${ts}_${params.safeName}`;
    case 'staff_document':
      return `staff/${params.uid}/${ts}_${params.safeName}`;
    case 'task_attachment':
      return `tasks/${params.relatedEntityId || params.uid}/${ts}_${params.safeName}`;
    case 'submission_deliverable':
      return `submissions/${params.uid}/${params.relatedEntityId || 'general'}/${ts}_${params.safeName}`;
    case 'finance_receipt':
      return `finance/${params.uid}/${ts}_${params.safeName}`;
    case 'dispute_evidence':
      return `disputes/${params.relatedEntityId || params.uid}/${ts}_${params.safeName}`;
    case 'report':
      return `reports/${params.relatedEntityId || 'export'}/${ts}_${params.safeName}`;
  }
}

export async function uploadAndRegisterFile(params: {
  user: User;
  file: File;
  category: FileAssetCategory;
  relatedEntityType?: string;
  relatedEntityId?: string;
  visibility?: 'private' | 'workspace' | 'public';
}): Promise<FileAssetRecord> {
  const { user, file, category, relatedEntityType, relatedEntityId, visibility } = params;
  validateFileForCategory(file, category);

  const safeName = sanitizeStorageFileName(file.name, `${category}.bin`);
  const storagePath = buildStoragePath({
    uid: user.uid,
    category,
    safeName,
    relatedEntityId,
  });

  const storageRef = ref(storage, storagePath);
  await uploadBytes(storageRef, file, { contentType: file.type });
  const downloadUrl = await getDownloadURL(storageRef);

  const token = await user.getIdToken();
  try {
    const res = await fetch('/api/files', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        storagePath,
        downloadUrl,
        category,
        relatedEntityType,
        relatedEntityId,
        visibility,
      }),
    });
    const parsed = (await res.json().catch(() => ({}))) as {
      fileAsset?: FileAssetRecord;
      data?: { fileAsset?: FileAssetRecord };
    };
    if (res.ok) {
      const asset = parsed.fileAsset || parsed.data?.fileAsset;
      if (asset) return asset;
    }
  } catch {
    // Fallback to direct Firestore metadata write below when backend IAM is pending
  }

  const nowMs = Date.now();
  const fallbackId = `file_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const fallbackRecord: FileAssetRecord = {
    id: fallbackId,
    fileName: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
    storagePath,
    downloadUrl,
    category,
    visibility: visibility || (category.startsWith('branding_') ? 'public' : 'workspace'),
    uploadedBy: user.uid,
    uploadedByEmail: user.email || undefined,
    ...(relatedEntityType ? { relatedEntityType } : {}),
    ...(relatedEntityId ? { relatedEntityId } : {}),
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };

  await setDoc(doc(db, 'fileAssets', fallbackId), fallbackRecord).catch(() => undefined);
  return fallbackRecord;
}

export async function fetchRegisteredFileAssets(
  user: User,
  category?: FileAssetCategory
): Promise<FileAssetRecord[]> {
  const token = await user.getIdToken();
  const qs = category ? `?category=${encodeURIComponent(category)}` : '';
  try {
    const res = await fetch(`/api/files${qs}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const parsed = (await res.json()) as {
        fileAssets?: FileAssetRecord[];
        data?: { fileAssets?: FileAssetRecord[] };
      };
      const items = parsed.fileAssets || parsed.data?.fileAssets || [];
      return Array.isArray(items) ? items : [];
    }
  } catch {
    // Fallback to Firestore client SDK below
  }

  try {
    const baseQuery = category
      ? query(collection(db, 'fileAssets'), where('category', '==', category))
      : query(collection(db, 'fileAssets'), where('uploadedBy', '==', user.uid));
    const snap = await getDocs(baseQuery);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<FileAssetRecord, 'id'>) }))
      .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  } catch {
    return [];
  }
}

export async function deleteRegisteredFileAsset(user: User, assetId: string): Promise<void> {
  const token = await user.getIdToken();
  const url = `/api/files/${encodeURIComponent(assetId)}`;
  const res = await fetch(url, {
    method: 'DELETE',
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
  });
  await parseJsonApiResponse(res, url);
}
