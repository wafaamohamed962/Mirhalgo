import { randomUUID } from 'node:crypto';
import { detectMime, type AllowedMime } from '@mirhalgo/shared';
import { db } from '../lib/supabase.js';
import { HttpError } from '../middleware/errorHandler.js';
import type { FileArg } from '../types/database.js';
import { cleanOriginalName, type IncomingFile } from './companyFiles.js';
import { reencodeImage, type ImageMime } from './images.js';

/*
 * MW_006 files (shipment updates and documents, inquiry replies, support tickets, document
 * replacements): PDF or image only, the type from the real content (magic bytes), images
 * re-encoded (EXIF and appended data removed), random names in the private `company-files`
 * bucket, and downloads only through signed URLs of 5 minutes or less (spec §14).
 */

export const COMPANY_FILES_BUCKET = 'company-files';
export const SIGNED_URL_SECONDS = 300;

const EXTENSIONS: Record<AllowedMime, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const typeNotAllowed = () => new HttpError(400, 'FILE_TYPE_NOT_ALLOWED', 'File type not allowed');
const tooLarge = () => new HttpError(413, 'FILE_TOO_LARGE', 'File too large');

export type CheckedFile = { buffer: Buffer; mime: AllowedMime; name: string; extension: string };

/** Content check + re-encoding of one PDF / image. */
export async function checkPortalFile(file: IncomingFile, maxBytes: number): Promise<CheckedFile> {
  if (file.size > maxBytes) throw tooLarge();
  const mime = detectMime(file.buffer.subarray(0, 16));
  if (!mime || !(mime in EXTENSIONS)) throw typeNotAllowed();
  let buffer = file.buffer;
  let finalMime = mime as AllowedMime;
  if (finalMime !== 'application/pdf') {
    try {
      ({ buffer, mime: finalMime } = await reencodeImage(buffer, finalMime as ImageMime));
    } catch {
      throw typeNotAllowed();
    }
    if (buffer.length > maxBytes) throw tooLarge();
  }
  const extension = EXTENSIONS[finalMime];
  return {
    buffer,
    mime: finalMime,
    extension,
    name: cleanOriginalName(file.originalname, `file.${extension}`),
  };
}

/** Uploads a checked file under `{companyId}/{folder}/{uuid}.{ext}`; returns the row values. */
export async function storePortalFile(
  companyId: string,
  folder: 'shipments' | 'inquiries' | 'support' | 'documents',
  file: IncomingFile,
  maxBytes: number,
  bucket = COMPANY_FILES_BUCKET,
): Promise<NonNullable<FileArg>> {
  const checked = await checkPortalFile(file, maxBytes);
  const path = `${companyId}/${folder}/${randomUUID()}.${checked.extension}`;
  const { error } = await db.storage
    .from(bucket)
    .upload(path, checked.buffer, { contentType: checked.mime, upsert: false });
  if (error) throw error;
  return { path, name: checked.name, mime: checked.mime, size: checked.buffer.length };
}

/** A short-lived download link (≤ 5 minutes), with the original file name. */
export async function signedUrl(
  path: string,
  name: string,
  bucket = COMPANY_FILES_BUCKET,
): Promise<{ url: string; expiresIn: number }> {
  const { data, error } = await db.storage
    .from(bucket)
    .createSignedUrl(path, SIGNED_URL_SECONDS, { download: name });
  if (error || !data) throw error ?? new Error('signed url failed');
  return { url: data.signedUrl, expiresIn: SIGNED_URL_SECONDS };
}

/** Best effort cleanup after a failed write (never throws). */
export async function removePortalFile(path: string | undefined, bucket = COMPANY_FILES_BUCKET) {
  if (!path) return;
  const { error } = await db.storage.from(bucket).remove([path]);
  if (error) console.error(`storage: could not remove a ${bucket} file: ${error.message}`);
}
