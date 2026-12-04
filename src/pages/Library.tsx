import { useState } from 'react';
import { setQuery, useRoute } from '../router';
import { Input, PageHeader } from '../ui/components';
import { PhotoBrowser } from '../ui/PhotoBrowser';

export function LibraryPage() {
  const route = useRoute();
  const [q, setQ] = useState(route.query.get('q') ?? '');
  return (
    <div>
      <PageHeader title="Photo Library" subtitle="Every reference photograph in your archive. Press Select, then tap photos to sort them into departments." />
      <PhotoBrowser
        query={route.query.get('q') ?? ''}
        defaultSort="capture_desc"
        header={
          <form className="mb-3" onSubmit={(e) => { e.preventDefault(); setQuery(route, { q }); }}>
            <Input type="search" placeholder="Quick filter by filename, keyword, caption…" value={q} onChange={(e) => { setQ(e.target.value); if (!e.target.value) setQuery(route, { q: null }); }} />
          </form>
        }
      />
    </div>
  );
}
