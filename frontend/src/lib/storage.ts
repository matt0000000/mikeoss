/**
 * Storage is handled entirely by the backend.
 * This file is kept as a stub so any future imports don't break.
 */

export const storageEnabled = false;

export function storageKey(userId: string, docId: string, filename: string): string {
    return `documents/${userId}/${docId}/${filename}`;
}

export function pdfStorageKey(userId: string, docId: string, stem: string): string {
    return `documents/${userId}/${docId}/${stem}.pdf`;
}

export function generatedDocKey(userId: string, docId: string, filename: string): string {
    return `generated/${userId}/${docId}/${filename}`;
}
