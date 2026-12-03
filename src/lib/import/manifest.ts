/**
 * Optional CSV / JSON metadata manifests that travel with an import.
 * Rows are matched to photos by filename (case-insensitive, extension-insensitive).
 *
 * Recognised columns (any order, header names case-insensitive):
 *   filename, title, caption, keywords, rating, event, room, space, phase,
 *   departments, notes, capture_date
 * List columns (keywords, departments) accept ; or | separators.
 */

export interface ManifestRow {
  filename: string;
  title?: string;
  caption?: string;
  keywords?: string[];
  rating?: number;
  event?: string;
  space?: string;
  phase?: string;
  departments?: string[];
  notes?: string;
  captureDate?: string;
}

export function manifestKey(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? filename;
  return base.replace(/\.[^.]+$/, '').toLowerCase();
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

const ALIASES: Record<string, keyof ManifestRow> = {
  filename: 'filename', file: 'filename', 'file name': 'filename', name: 'filename',
  title: 'title', caption: 'caption', description: 'caption',
  keywords: 'keywords', tags: 'keywords', rating: 'rating', stars: 'rating',
  event: 'event', room: 'space', space: 'space', 'production space': 'space',
  phase: 'phase', 'production phase': 'phase',
  departments: 'departments', department: 'departments',
  notes: 'notes', note: 'notes', capture_date: 'captureDate', 'capture date': 'captureDate', date: 'captureDate',
};

const splitList = (v: string) => v.split(/[;|]/).map((x) => x.trim()).filter(Boolean);

function toRow(obj: Record<string, unknown>): ManifestRow | null {
  const out: Partial<ManifestRow> = {};
  for (const [k, raw] of Object.entries(obj)) {
    const key = ALIASES[k.trim().toLowerCase()];
    if (!key || raw === null || raw === undefined || raw === '') continue;
    if (key === 'keywords' || key === 'departments') out[key] = Array.isArray(raw) ? raw.map(String) : splitList(String(raw));
    else if (key === 'rating') { const n = Number(raw); if (Number.isFinite(n)) out.rating = Math.max(-1, Math.min(5, Math.round(n))); }
    else (out as Record<string, unknown>)[key] = String(raw).trim();
  }
  return out.filename ? (out as ManifestRow) : null;
}

export function parseManifest(text: string, kind: 'csv' | 'json'): { rows: Map<string, ManifestRow>; errors: string[] } {
  const rows = new Map<string, ManifestRow>();
  const errors: string[] = [];
  let objects: Record<string, unknown>[] = [];

  if (kind === 'json') {
    try {
      const data = JSON.parse(text);
      objects = Array.isArray(data) ? data : Array.isArray(data?.photos) ? data.photos : [];
      if (!objects.length) errors.push('JSON manifest has no array of photos.');
    } catch (e) {
      errors.push(`JSON manifest could not be read: ${(e as Error).message}`);
    }
  } else {
    const table = parseCsv(text);
    const header = table.shift() ?? [];
    objects = table.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
  }

  objects.forEach((o, i) => {
    const row = toRow(o);
    if (!row) errors.push(`Row ${i + 1}: no filename column.`);
    else rows.set(manifestKey(row.filename), row);
  });
  return { rows, errors };
}
