/**
 * Folder-path helpers. The recommended Lightroom export layout is
 *   <Year>/<Event>/<Production space>/<file>.jpg
 * but any structure is accepted; these helpers only make suggestions.
 */

export interface PathContext {
  folders: string[];
  year?: number;
  eventFolder?: string;
  spaceFolder?: string;
}

export function splitRelativePath(path: string): { folders: string[]; filename: string } {
  const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
  const filename = parts.pop() ?? '';
  return { folders: parts, filename };
}

export function suggestContextFromPath(path: string): PathContext {
  const { folders } = splitRelativePath(path);
  const ctx: PathContext = { folders };
  const yearIdx = folders.findIndex((f) => /^(19|20)\d{2}$/.test(f.trim()));
  if (yearIdx >= 0) {
    ctx.year = Number(folders[yearIdx]);
    ctx.eventFolder = folders[yearIdx + 1];
    ctx.spaceFolder = folders[yearIdx + 2];
  } else if (folders.length) {
    // No year folder: deepest folder is usually the space, its parent the event.
    ctx.eventFolder = folders.length >= 2 ? folders[folders.length - 2] : folders[0];
    ctx.spaceFolder = folders.length >= 2 ? folders[folders.length - 1] : undefined;
    const y = /\b(19|20)\d{2}\b/.exec(ctx.eventFolder ?? '');
    if (y) ctx.year = Number(y[0]);
  }
  return ctx;
}

const normalise = (s: string) => s.toLowerCase().replace(/[_\-.]+/g, ' ').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  const t = ` ${normalise(s)} `;
  for (let i = 0; i < t.length - 1; i++) {
    const g = t.slice(i, i + 2);
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}

/** Sørensen–Dice similarity on character bigrams, 0..1. */
export function similarity(a: string, b: string): number {
  const A = bigrams(a);
  const B = bigrams(b);
  let inter = 0;
  let total = 0;
  A.forEach((n, g) => { inter += Math.min(n, B.get(g) ?? 0); total += n; });
  B.forEach((n) => { total += n; });
  return total ? (2 * inter) / total : 0;
}

export interface EventLike { id: string; name: string; edition_year?: number | null; start_date?: string | null }

/** Ranks existing events against a folder name (and year if known). */
export function matchEvents(folderName: string | undefined, year: number | undefined, events: EventLike[], minScore = 0.55) {
  if (!folderName) return [];
  return events
    .map((e) => {
      let score = similarity(folderName, e.name);
      const eventYear = e.edition_year ?? (e.start_date ? Number(e.start_date.slice(0, 4)) : undefined);
      if (year && eventYear) score += year === eventYear ? 0.15 : -0.25;
      return { event: e, score: Math.min(1, score) };
    })
    .filter((m) => m.score >= minScore)
    .sort((a, b) => b.score - a.score);
}
