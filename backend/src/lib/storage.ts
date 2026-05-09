/**
 * Local filesystem storage — replaces Cloudflare R2.
 *
 * Files are stored under STORAGE_PATH (default: ./data/storage/).
 * The key structure mirrors the original R2 key layout so no other code
 * needs to change.
 */

import fs from "fs";
import path from "path";
import crypto from "crypto";

const STORAGE_ROOT = process.env.STORAGE_PATH ?? path.join(process.cwd(), "data", "storage");
fs.mkdirSync(STORAGE_ROOT, { recursive: true });

export const storageEnabled = true;

function fullPath(key: string): string {
  // Sanitise the key to prevent path traversal
  const safe = key.replace(/\.\./g, "_").replace(/^\/+/, "");
  return path.join(STORAGE_ROOT, safe);
}

// ---------------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------------

export async function uploadFile(
  key: string,
  content: ArrayBuffer,
  _contentType: string,
): Promise<void> {
  const dest = fullPath(key);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, Buffer.from(content));
}

// ---------------------------------------------------------------------------
// Download
// ---------------------------------------------------------------------------

export async function downloadFile(key: string): Promise<ArrayBuffer | null> {
  const src = fullPath(key);
  try {
    const buf = fs.readFileSync(src);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Delete
// ---------------------------------------------------------------------------

export async function deleteFile(key: string): Promise<void> {
  const src = fullPath(key);
  try {
    fs.unlinkSync(src);
  } catch {
    // Ignore if file doesn't exist
  }
}

// ---------------------------------------------------------------------------
// "Signed" URL — for local storage we issue a short-lived download token
// served by the backend itself via GET /download/:token
// ---------------------------------------------------------------------------

// In-memory token store (survives only the current process).
// For persistent tokens across restarts use the download_tokens DB table.
const _tokens = new Map<string, { key: string; expires: number; filename?: string }>();

export async function getSignedUrl(
  key: string,
  expiresIn = 3600,
  downloadFilename?: string,
): Promise<string | null> {
  const token = crypto.randomBytes(32).toString("hex");
  _tokens.set(token, {
    key,
    expires: Date.now() + expiresIn * 1000,
    filename: downloadFilename,
  });

  const baseUrl = process.env.BACKEND_URL ?? `http://localhost:${process.env.PORT ?? 3001}`;
  return `${baseUrl}/download/${token}`;
}

export function resolveDownloadToken(
  token: string,
): { key: string; filename?: string } | null {
  const entry = _tokens.get(token);
  if (!entry) return null;
  if (Date.now() > entry.expires) {
    _tokens.delete(token);
    return null;
  }
  return { key: entry.key, filename: entry.filename };
}

export function readFileForDownload(key: string): Buffer | null {
  const src = fullPath(key);
  try {
    return fs.readFileSync(src);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Utility helpers (unchanged)
// ---------------------------------------------------------------------------

export function normalizeDownloadFilename(name: string): string {
  const trimmed = name.trim();
  const base = trimmed || "download";
  return base.replace(/[\x00-\x1F\x7F]/g, "_").replace(/[\\/]/g, "_");
}

export function sanitizeDispositionFilename(name: string): string {
  return normalizeDownloadFilename(name)
    .replace(/["\\]/g, "_")
    .replace(/[^\x20-\x7E]/g, "_");
}

export function encodeRFC5987(str: string): string {
  return encodeURIComponent(str).replace(
    /['()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
}

export function buildContentDisposition(
  kind: "inline" | "attachment",
  filename: string,
): string {
  const normalized = normalizeDownloadFilename(filename);
  return `${kind}; filename="${sanitizeDispositionFilename(normalized)}"; filename*=UTF-8''${encodeRFC5987(normalized)}`;
}

// ---------------------------------------------------------------------------
// Storage key helpers (unchanged)
// ---------------------------------------------------------------------------

export function storageKey(
  userId: string,
  docId: string,
  filename: string,
): string {
  return `documents/${userId}/${docId}/source${storageExtension(filename, ".bin")}`;
}

export function pdfStorageKey(
  userId: string,
  docId: string,
  stem: string,
): string {
  return `documents/${userId}/${docId}/${stem}.pdf`;
}

export function generatedDocKey(
  userId: string,
  docId: string,
  filename: string,
): string {
  return `generated/${userId}/${docId}/generated${storageExtension(filename, ".docx")}`;
}

export function versionStorageKey(
  userId: string,
  docId: string,
  versionSlug: string,
  filename: string,
): string {
  return `documents/${userId}/${docId}/versions/${versionSlug}${storageExtension(filename, ".bin")}`;
}

function storageExtension(filename: string, fallback: string): string {
  const lastDot = filename.lastIndexOf(".");
  if (lastDot < 0) return fallback;
  const ext = filename.slice(lastDot).toLowerCase();
  return /^\.[a-z0-9]{1,16}$/.test(ext) ? ext : fallback;
}
