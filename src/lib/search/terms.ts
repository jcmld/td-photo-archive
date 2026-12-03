/**
 * Natural-language query -> search terms. Mirrors public.search_terms() in
 * migration 0002 so the demo backend and the database behave the same.
 */
const FILLER = new Set(['show', 'me', 'find', 'all', 'any', 'photo', 'photos', 'photograph', 'photographs', 'picture', 'pictures',
  'image', 'images', 'of', 'the', 'a', 'an', 'with', 'for', 'from', 'in', 'at', 'on', 'and', 'or', 'to', 'my',
  'examples', 'example', 'some', 'that', 'this', 'is', 'are', 'where', 'look', 'looking', 'get', 'give', 'list']);

const SOFT = new Set(['setup', 'setups', 'configuration', 'configurations', 'config', 'configs', 'deployment', 'deployments',
  'installation', 'installations', 'layout', 'layouts', 'use', 'used', 'using', 'good', 'best']);

function stem(w: string): string {
  if (/^[0-9]/.test(w)) return w;
  if (/ies$/.test(w) && w.length > 4) return w.replace(/ies$/, 'y');
  if (/(ss|us)$/.test(w)) return w;
  if (/s$/.test(w) && w.length > 3) return w.replace(/s$/, '');
  return w;
}

export function searchTerms(query: string): { required: string[]; soft: string[] } {
  const words = Array.from(new Set((query || '').toLowerCase().split(/[^\p{L}\p{N}.\-]+/u).filter(Boolean)));
  const required: string[] = [];
  const soft: string[] = [];
  for (const w of words) {
    if (FILLER.has(w)) continue;
    (SOFT.has(w) ? soft : required).push(stem(w));
  }
  if (!required.length && soft.length) return { required: soft, soft: [] };
  return { required, soft };
}

export const PART_WEIGHTS: Record<string, number> = {
  Equipment: 5, Department: 4, Keywords: 4, Title: 4, Event: 3, Venue: 3, Room: 3, Caption: 3, Notes: 3, Tags: 3, 'AI description': 2,
};

export function matchReasons(parts: Record<string, string>, terms: string[]): { reasons: string[]; score: number } {
  const reasons = new Set<string>();
  let score = 0;
  for (const t of terms) {
    for (const [k, v] of Object.entries(parts)) {
      if (v && v.toLowerCase().includes(t)) {
        reasons.add(`${k} matched "${t}"`);
        score += PART_WEIGHTS[k] ?? 1;
      }
    }
  }
  return { reasons: [...reasons].sort(), score };
}
