/**
 * Duplicate classification (spec §25). A matching filename alone is never proof.
 *
 * Evidence, strongest first:
 *   1. exact SHA-256 checksum                  -> exact_duplicate       (skip, no review)
 *   2. same persistent Lightroom/XMP source id -> updated_edit / alternate_crop / virtual_copy
 *   3. same original filename + capture time   -> updated_edit (if images look the same) or review
 *   4. perceptual hash very close              -> similar               (import, flag for review)
 *   otherwise                                  -> independent
 */

export type DuplicateKind = 'exact_duplicate' | 'updated_edit' | 'alternate_crop' | 'virtual_copy' | 'similar' | 'independent';

export interface DuplicateSubject {
  id?: string;
  checksum: string;
  lrSourceId?: string | null;
  lrInstanceId?: string | null;
  originalFilename: string;
  captureRaw?: string | null;
  width?: number | null;
  height?: number | null;
  phash?: string | null;
}

export interface DuplicateDecision {
  kind: DuplicateKind;
  matchedId?: string;
  needsReview: boolean;
  /** what the importer should do by default */
  action: 'skip' | 'update_existing' | 'create' | 'ask';
  reason: string;
  /** when several archive photos could be the target (virtual copies), all of them */
  alternatives?: { id: string; width?: number | null; height?: number | null }[];
}

export function hammingHex(a?: string | null, b?: string | null): number {
  if (!a || !b || a.length !== b.length) return Infinity;
  let d = 0;
  for (let i = 0; i < a.length; i += 4) {
    let x = parseInt(a.slice(i, i + 4), 16) ^ parseInt(b.slice(i, i + 4), 16);
    while (x) { d += x & 1; x >>>= 1; }
  }
  return d;
}

function aspect(s: DuplicateSubject): number | undefined {
  return s.width && s.height ? s.width / s.height : undefined;
}

function sameAspect(a: DuplicateSubject, b: DuplicateSubject, tolerance = 0.02): boolean | undefined {
  const x = aspect(a);
  const y = aspect(b);
  if (x === undefined || y === undefined) return undefined;
  return Math.abs(x - y) / y <= tolerance;
}

export const PHASH_SAME = 6;      // <= this many differing bits: visually the same picture
export const PHASH_SIMILAR = 8;   // <= this: worth flagging as similar (bursts, re-shoots)

export function classifyDuplicate(incoming: DuplicateSubject, candidates: DuplicateSubject[]): DuplicateDecision {
  // 1. exact bytes
  const exact = candidates.find((c) => c.checksum === incoming.checksum);
  if (exact) {
    return { kind: 'exact_duplicate', matchedId: exact.id, needsReview: false, action: 'skip', reason: 'Identical file already in the archive (same checksum).' };
  }

  // 2. persistent source identifier
  if (incoming.lrSourceId) {
    const bySource = candidates.filter((c) => c.lrSourceId && c.lrSourceId === incoming.lrSourceId);
    if (bySource.length > 1) {
      // Prefer the copy with the same aspect ratio as the default target.
      const best = bySource.find((c) => sameAspect(incoming, c)) ?? bySource[0];
      return { kind: 'virtual_copy', matchedId: best.id, needsReview: true, action: 'ask',
               reason: `${bySource.length} archive photos share this Lightroom source — likely virtual copies. Choose which one this updates, or import as new.`,
               alternatives: bySource.map((c) => ({ id: c.id!, width: c.width, height: c.height })) };
    }
    if (bySource.length === 1) {
      const m = bySource[0];
      const aspectSame = sameAspect(incoming, m);
      if (aspectSame === false) {
        return { kind: 'alternate_crop', matchedId: m.id, needsReview: true, action: 'ask',
                 reason: 'Same Lightroom source photo but a different crop/aspect ratio.' };
      }
      if (incoming.lrInstanceId && m.lrInstanceId && incoming.lrInstanceId === m.lrInstanceId) {
        return { kind: 'updated_edit', matchedId: m.id, needsReview: false, action: 'update_existing',
                 reason: 'Same Lightroom export instance re-rendered (metadata or file change).' };
      }
      return { kind: 'updated_edit', matchedId: m.id, needsReview: false, action: 'update_existing',
               reason: 'Same Lightroom source photo with a new edit — will become a new revision; tags and notes are kept.' };
    }
  }

  // 3. original filename + capture timestamp (both required)
  if (incoming.captureRaw) {
    const byName = candidates.filter((c) =>
      c.originalFilename.toLowerCase() === incoming.originalFilename.toLowerCase() && c.captureRaw === incoming.captureRaw);
    if (byName.length) {
      const m = byName[0];
      const dist = hammingHex(incoming.phash, m.phash);
      const aspectSame = sameAspect(incoming, m);
      if (aspectSame === false) {
        return { kind: 'alternate_crop', matchedId: m.id, needsReview: true, action: 'ask',
                 reason: 'Same original file and capture time but a different crop.' };
      }
      if (dist <= PHASH_SAME) {
        return { kind: 'updated_edit', matchedId: m.id, needsReview: false, action: 'update_existing',
                 reason: 'Same original file, capture time and picture — treated as an updated export.' };
      }
      return { kind: 'updated_edit', matchedId: m.id, needsReview: true, action: 'ask',
               reason: 'Same original filename and capture time, but the picture looks different (could be a burst frame or a heavy edit).' };
    }
  }

  // 4. perceptual similarity only
  let best: { c: DuplicateSubject; d: number } | undefined;
  for (const c of candidates) {
    const d = hammingHex(incoming.phash, c.phash);
    if (d <= PHASH_SIMILAR && (!best || d < best.d)) best = { c, d };
  }
  if (best) {
    return { kind: 'similar', matchedId: best.c.id, needsReview: true, action: 'create',
             reason: `Looks similar to an existing photo (${best.d} of 64 bits differ). Imported as new and flagged for review.` };
  }

  const nameOnly = candidates.some((c) => c.originalFilename.toLowerCase() === incoming.originalFilename.toLowerCase());
  return { kind: 'independent', needsReview: false, action: 'create',
           reason: nameOnly ? 'Filename matches another photo but capture data differs — treated as a different photo.' : 'New photo.' };
}

/**
 * dHash: 64-bit difference hash from a 9x8 grayscale thumbnail (row-major, 72 values 0..255).
 * Returns 16 hex characters.
 */
export function dHashFromGray9x8(gray: ArrayLike<number>): string {
  if (gray.length !== 72) throw new Error('dHash needs 9x8 = 72 grayscale values');
  let hex = '';
  let nibble = 0;
  let bits = 0;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      nibble = (nibble << 1) | (gray[y * 9 + x] > gray[y * 9 + x + 1] ? 1 : 0);
      if (++bits === 4) { hex += nibble.toString(16); nibble = 0; bits = 0; }
    }
  }
  return hex;
}
