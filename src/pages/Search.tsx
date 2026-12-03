import { useState } from 'react';
import { FEATURES } from '../lib/featureFlags';
import { setQuery, useRoute } from '../router';
import { Badge, Button, Input, PageHeader } from '../ui/components';
import { PhotoBrowser } from '../ui/PhotoBrowser';

const EXAMPLES = [
  'broadcast camera setups', 'curved ROE LED walls', 'ground supported LED', 'Barco E2 rack', 'L-Acoustics front fill',
  'camera platform FOH', 'projection stacking', 'completed General Session', 'cable management', 'Venetian',
];

export function SearchPage() {
  const route = useRoute();
  const current = route.query.get('q') ?? '';
  const [q, setQ] = useState(current);
  const run = (text: string) => { setQ(text); setQuery(route, { q: text || null, sort: text ? 'relevance' : null }, false); };

  return (
    <div>
      <PageHeader title="Search" subtitle={<>Searches filenames, Lightroom titles, captions and keywords, your notes, departments, equipment records, events, venues and rooms. Each result shows why it matched.</>} />
      <form onSubmit={(e) => { e.preventDefault(); run(q.trim()); }} className="mb-3 flex gap-2">
        <Input type="search" autoFocus className="!py-3 !text-base" placeholder="e.g. Show me curved ROE LED walls" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button type="submit" variant="primary" icon="search">Search</Button>
      </form>
      <div className="mb-2 flex flex-wrap gap-1.5">
        {EXAMPLES.map((ex) => (
          <button key={ex} onClick={() => run(ex)} className="rounded-full border border-line px-2.5 py-1 text-xs text-muted hover:border-gold/60 hover:text-text">{ex}</button>
        ))}
      </div>
      <p className="mb-5 text-xs text-muted">
        <Badge>Keyword &amp; metadata search</Badge>{' '}
        {!FEATURES.semanticSearch && 'Semantic search, visible-text recognition and “find visually similar” arrive in Phase 2 with AI classification. Until then, results depend on Lightroom keywords, captions, departments and equipment you assign.'}
      </p>
      {current || route.query.get('f') ? (
        <PhotoBrowser query={current} defaultSort={current ? 'relevance' : 'capture_desc'} showReasons />
      ) : (
        <p className="text-sm text-muted">Type a search or pick an example above. Results only ever come from your own archive.</p>
      )}
    </div>
  );
}
