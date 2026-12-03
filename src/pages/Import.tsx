import { useEffect, useMemo, useRef, useState } from 'react';
import { backend } from '../lib/backend';
import type { ImportBatch, ImportItem } from '../lib/types';
import { PRODUCTION_PHASES } from '../lib/types';
import { analyse, collectSources, commit, readManifests, type AnalysedItem, type CollectResult, type CommitProgress } from '../lib/import/pipeline';
import { matchEvents } from '../lib/import/paths';
import { useAppData } from '../state/AppData';
import { Link, useRoute } from '../router';
import { Badge, Button, Card, cx, Field, formatCapture, formatLocal, Input, PageHeader, Select, Spinner, useAsync, useToast } from '../ui/components';
import { DepartmentPicker } from '../ui/DepartmentPicker';
import { Icon } from '../ui/Icons';
import { encodeFilters } from '../ui/FilterPanel';

type Stage = 'choose' | 'analysing' | 'preview' | 'committing' | 'done';

const KIND_LABEL: Record<string, [string, 'neutral' | 'gold' | 'warn' | 'ok' | 'danger']> = {
  independent: ['New', 'ok'], exact_duplicate: ['Exact duplicate', 'neutral'], updated_edit: ['Updated edit', 'gold'],
  alternate_crop: ['Alternate crop', 'warn'], virtual_copy: ['Virtual copy?', 'warn'], similar: ['Similar', 'warn'],
};

export function ImportPage() {
  const app = useAppData();
  const route = useRoute();
  const toast = useToast();
  const [stage, setStage] = useState<Stage>('choose');
  const [collected, setCollected] = useState<CollectResult | null>(null);
  const [items, setItems] = useState<AnalysedItem[]>([]);
  const [manifestErrors, setManifestErrors] = useState<string[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [commitProgress, setCommitProgress] = useState<CommitProgress | null>(null);
  const [itemStatus, setItemStatus] = useState<Record<string, { status: string; error?: string }>>({});
  const [resume, setResume] = useState<{ batch: ImportBatch; items: ImportItem[] } | null>(null);
  const [lastBatch, setLastBatch] = useState<ImportBatch | null>(null);
  const pauseRef = useRef(false);
  const [pausing, setPausing] = useState(false);

  // batch context
  const [eventId, setEventId] = useState(route.query.get('event') ?? '');
  const [spaceMode, setSpaceMode] = useState<'none' | 'folders' | string>('folders');
  const [phase, setPhase] = useState('');
  const [depts, setDepts] = useState<string[]>([]);
  const [batchName, setBatchName] = useState('');

  const event = app.events.find((e) => e.id === eventId) ?? null;
  const localOnly = event?.confidentiality === 'local_only';
  const batches = useAsync(() => backend.listImportBatches(), [stage]);

  const itemsRef = useRef(items);
  itemsRef.current = items;
  useEffect(() => () => itemsRef.current.forEach((i) => i.thumbUrl && URL.revokeObjectURL(i.thumbUrl)), []);

  const start = async (files: File[]) => {
    if (!files.length) return;
    try {
      const c = await collectSources(files);
      setCollected(c);
      if (!c.images.length) { toast('No JPEG files found in that selection.', 'error'); return; }
      if (!batchName) setBatchName(c.images[0].relativePath.split('/')[0] || `Import ${new Date().toLocaleDateString()}`);
      setStage('analysing');
      const m = await readManifests(c.manifests);
      setManifestErrors(m.errors);
      const res = await analyse(backend, c.images, { departments: app.departments, settings: app.settings, manifests: m.rows, onProgress: (done, total) => setProgress({ done, total }) });
      setItems(res);
      setStage('preview');
    } catch (e) {
      toast((e as Error).message, 'error');
      setStage('choose');
    }
  };

  // Suggest an existing event from folder names.
  const suggestion = useMemo(() => {
    if (eventId || !items.length) return null;
    const ctx = items.find((i) => i.pathContext.eventFolder)?.pathContext;
    return ctx ? matchEvents(ctx.eventFolder, ctx.year, app.events)[0] ?? null : null;
  }, [items, eventId, app.events]);

  const counts = useMemo(() => {
    const c = { create: 0, update: 0, skip: 0, review: 0, error: 0 };
    for (const i of items) {
      if (!i.ok) c.error++;
      else if (i.action === 'skip') c.skip++;
      else if (i.action === 'update_existing') c.update++;
      else c.create++;
      if (i.decision?.needsReview) c.review++;
    }
    return c;
  }, [items]);

  const run = async (subset?: AnalysedItem[], resumeWith: typeof resume = resume) => {
    pauseRef.current = false;
    setPausing(false);
    setStage('committing');
    try {
      const spaceId = spaceMode !== 'none' && spaceMode !== 'folders' ? spaceMode : null;
      const space = app.spaces.find((s) => s.id === spaceId);
      const res = await commit(backend, subset ?? items, {
        event, eventSpaceId: spaceId, venueId: event?.venue_id ?? null, roomId: space?.room_id ?? null,
        phase: (phase || null) as never, departmentIds: depts, createSpacesFromFolders: spaceMode === 'folders' && !!event,
        batchName: batchName || 'Import', source: collected?.images.some((i) => i.relativePath.includes('/')) ? 'folder' : 'files',
      }, app.settings, {
        onProgress: setCommitProgress,
        shouldPause: () => pauseRef.current,
        onItem: (key, status, error) => setItemStatus((s) => ({ ...s, [key]: { status, error } })),
      }, resumeWith ?? undefined);
      setLastBatch(res.batch);
      setResume(null);
      await app.refresh();
      setStage(res.paused ? 'preview' : 'done');
      toast(res.paused ? 'Import paused. Press Continue to carry on.' : `Import finished: ${res.progress.created} new, ${res.progress.updated} updated, ${res.progress.skipped} skipped, ${res.progress.failed} failed.`, res.progress.failed ? 'error' : 'ok');
      if (res.paused) setResume({ batch: res.batch, items: await backend.listImportItems(res.batch.id) });
    } catch (e) {
      toast((e as Error).message, 'error');
      setStage('preview');
    }
  };

  const reset = () => { setStage('choose'); setItems([]); setCollected(null); setItemStatus({}); setCommitProgress(null); setResume(null); setLastBatch(null); };

  const beginResume = async (b: ImportBatch) => {
    const its = await backend.listImportItems(b.id);
    setResume({ batch: b, items: its });
    setEventId(b.event_id ?? '');
    setPhase(b.production_phase ?? '');
    setDepts(b.options?.department_ids ?? []);
    setSpaceMode(b.options?.create_spaces_from_folders ? 'folders' : b.event_space_id ?? 'none');
    setBatchName(b.name);
    toast('Select the same files or folder again. Items already uploaded are skipped automatically.', 'info');
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Import" subtitle="Import JPEG exports from Lightroom Classic — single files, folders (structure preserved), ZIP archives, with optional CSV/JSON manifests. Your original files are only read, never changed." />

      {resume && stage === 'choose' && (
        <Card className="border-gold/50 p-4 text-sm">
          Resuming <b>{resume.batch.name}</b> — {resume.items.filter((i) => ['pending', 'uploading', 'failed'].includes(i.status)).length} of {resume.items.length} items left.
          Select the same files or folder again below. <button className="ml-2 underline" onClick={() => setResume(null)}>Cancel resume</button>
        </Card>
      )}

      {(stage === 'choose' || stage === 'analysing') && (
        <>
          <BatchContext {...{ eventId, setEventId, spaceMode, setSpaceMode, phase, setPhase, depts, setDepts, batchName, setBatchName }} disabled={stage === 'analysing'} />
          {localOnly ? (
            <Card className="border-amber-700/60 p-4 text-sm text-amber-200">
              This event is <b>Local Only</b>. Local Only photographs must never be uploaded to cloud storage or sent to external AI.
              Support for them needs the desktop companion (Phase 4), so import is disabled for this event.
            </Card>
          ) : stage === 'analysing' ? (
            <Card className="p-6">
              <Spinner label={`Reading metadata and checking for duplicates… ${progress.done} / ${progress.total}`} />
              <ProgressBar value={progress.total ? progress.done / progress.total : 0} />
            </Card>
          ) : (
            <DropZone onFiles={start} />
          )}
        </>
      )}

      {(stage === 'preview' || stage === 'committing' || stage === 'done') && (
        <>
          {stage === 'preview' && (
            <>
              <BatchContext {...{ eventId, setEventId, spaceMode, setSpaceMode, phase, setPhase, depts, setDepts, batchName, setBatchName }} />
              {suggestion && (
                <Card className="flex flex-wrap items-center gap-3 border-gold/50 p-3 text-sm">
                  <Icon name="events" className="text-gold" />
                  The folder names look like the existing event <b>{suggestion.event.name}</b>.
                  <Button variant="primary" onClick={() => setEventId(suggestion.event.id)}>Use this event</Button>
                </Card>
              )}
            </>
          )}

          <Card className="p-4">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <Badge tone="ok">{counts.create} new</Badge>
              <Badge tone="gold">{counts.update} update existing</Badge>
              <Badge>{counts.skip} skip</Badge>
              {counts.review > 0 && <Badge tone="warn">{counts.review} to review</Badge>}
              {counts.error > 0 && <Badge tone="danger">{counts.error} unreadable</Badge>}
              {collected && collected.skipped.length > 0 && <Badge title={collected.skipped.map((s) => `${s.path}: ${s.reason}`).join('\n')}>{collected.skipped.length} non-JPEG ignored</Badge>}
              <span className="flex-1" />
              {stage === 'preview' && (
                <>
                  <Button variant="ghost" onClick={reset}>Start over</Button>
                  <Button variant="primary" icon={resume ? 'play' : 'import'} disabled={localOnly || counts.create + counts.update === 0 && !resume} onClick={() => run()}>
                    {resume ? 'Continue import' : `Import ${counts.create + counts.update} photographs`}
                  </Button>
                </>
              )}
              {stage === 'committing' && (
                <Button icon="pause" disabled={pausing} onClick={() => { pauseRef.current = true; setPausing(true); }}>{pausing ? 'Pausing after current files…' : 'Pause'}</Button>
              )}
              {stage === 'done' && (
                <>
                  {items.some((i) => itemStatus[i.key]?.status === 'failed') && lastBatch && (
                    <Button icon="refresh" onClick={async () => {
                      const r = { batch: lastBatch, items: await backend.listImportItems(lastBatch.id) };
                      setResume(r);
                      void run(items.filter((i) => itemStatus[i.key]?.status === 'failed'), r);
                    }}>Retry failed</Button>
                  )}
                  <Link to={`/library?sort=imported_desc${event ? `&f=${encodeURIComponent(encodeFilters({ event_ids: [event.id] }) ?? '')}` : ''}`}><Button variant="primary">View in library</Button></Link>
                  <Button onClick={reset}>Import more</Button>
                </>
              )}
            </div>
            {commitProgress && (
              <div className="mt-3">
                <ProgressBar value={commitProgress.total ? commitProgress.done / commitProgress.total : 0} />
                <div className="mt-1 text-xs text-muted">
                  {commitProgress.done} / {commitProgress.total} · {commitProgress.created} new · {commitProgress.updated} updated · {commitProgress.skipped} skipped · {commitProgress.failed} failed
                  {stage === 'committing' && commitProgress.current && <> · {commitProgress.current}</>}
                </div>
              </div>
            )}
            {manifestErrors.length > 0 && <div className="mt-2 text-xs text-amber-300">{manifestErrors.join(' · ')}</div>}
          </Card>

          <PreviewTable items={items} setItems={setItems} status={itemStatus} editable={stage === 'preview'} />
        </>
      )}

      <section>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-gold">Import history</h2>
        {batches.data?.length ? (
          <div className="divide-y divide-line rounded-lg border border-line bg-card text-sm">
            {batches.data.slice(0, 15).map((b) => (
              <div key={b.id} className="flex flex-wrap items-center gap-3 px-4 py-2">
                <span className="min-w-0 flex-1 truncate">{b.name}</span>
                <span className="text-xs text-muted">{formatLocal(b.created_at)}</span>
                <span className="text-xs text-muted">{b.total_items} files</span>
                <Badge tone={b.status === 'completed' ? 'ok' : b.status === 'completed_with_errors' ? 'danger' : 'warn'}>{b.status.replace(/_/g, ' ')}</Badge>
                {['running', 'paused', 'completed_with_errors'].includes(b.status) && stage === 'choose' && (
                  <Button className="!py-1" icon="play" onClick={() => void beginResume(b)}>Resume</Button>
                )}
              </div>
            ))}
          </div>
        ) : <p className="text-sm text-muted">No imports yet.</p>}
        <p className="mt-2 text-xs text-muted">An interrupted import (closed tab, lost connection) shows as “running” or “paused”. Resume it and re-select the same files — nothing is uploaded twice.</p>
      </section>
    </div>
  );
}

function ProgressBar({ value }: { value: number }) {
  return <div className="mt-3 h-1.5 overflow-hidden rounded bg-bg2"><div className="h-full bg-gold transition-all" style={{ width: `${Math.round(value * 100)}%` }} /></div>;
}

function BatchContext(p: {
  eventId: string; setEventId(v: string): void; spaceMode: string; setSpaceMode(v: string): void; phase: string; setPhase(v: string): void;
  depts: string[]; setDepts(v: string[]): void; batchName: string; setBatchName(v: string): void; disabled?: boolean;
}) {
  const { events, spaces } = useAppData();
  const [showDepts, setShowDepts] = useState(false);
  const evSpaces = spaces.filter((s) => s.event_id === p.eventId);
  return (
    <Card className="p-4">
      <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-gold">Apply to this whole batch</h2>
      <fieldset disabled={p.disabled} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Event" hint={!events.length ? <Link to="/events" className="underline">Create an event first</Link> : undefined}>
          <Select value={p.eventId} onChange={(e) => p.setEventId(e.target.value)}>
            <option value="">No event (assign later)</option>
            {events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </Select>
        </Field>
        <Field label="Production space">
          <Select value={p.spaceMode} disabled={!p.eventId} onChange={(e) => p.setSpaceMode(e.target.value)}>
            <option value="folders">From sub-folder names</option>
            <option value="none">None</option>
            {evSpaces.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
        <Field label="Production phase">
          <Select value={p.phase} onChange={(e) => p.setPhase(e.target.value)}>
            <option value="">Not set</option>
            {PRODUCTION_PHASES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
        </Field>
        <Field label="Batch name"><Input value={p.batchName} onChange={(e) => p.setBatchName(e.target.value)} placeholder="e.g. GS load-in day 1" /></Field>
      </fieldset>
      <button type="button" className="mt-3 text-xs text-muted hover:text-text" onClick={() => setShowDepts(!showDepts)}>
        {showDepts ? '▾' : '▸'} Departments for every photo in this batch {p.depts.length ? <span className="text-gold">({p.depts.length})</span> : '(optional — Lightroom keywords that match department names are suggested automatically)'}
      </button>
      {showDepts && <div className="mt-2"><DepartmentPicker value={p.depts} onChange={p.setDepts} /></div>}
    </Card>
  );
}

function DropZone({ onFiles }: { onFiles(f: File[]): void }) {
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setOver(false);
    const out: File[] = [];
    const entries = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean) as FileSystemEntry[];
    if (!entries.length) { onFiles([...e.dataTransfer.files]); return; }
    const walk = async (entry: FileSystemEntry, path: string): Promise<void> => {
      if (entry.isFile) {
        const f = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
        Object.defineProperty(f, 'webkitRelativePath', { value: path + f.name });
        out.push(f);
      } else if (entry.isDirectory) {
        const reader = (entry as FileSystemDirectoryEntry).createReader();
        for (;;) {
          const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
          if (!batch.length) break;
          for (const c of batch) await walk(c, `${path}${entry.name}/`);
        }
      }
    };
    for (const en of entries) await walk(en, '');
    onFiles(out);
  };

  return (
    <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => void onDrop(e)}
      className={cx('rounded-lg border-2 border-dashed px-6 py-12 text-center transition', over ? 'border-gold bg-gold/5' : 'border-line')}>
      <Icon name="import" size={36} className="mx-auto text-gold" />
      <p className="mt-3 font-medium">Drop Lightroom JPEG exports, folders or a ZIP here</p>
      <p className="mt-1 text-sm text-muted">You'll see a preview with duplicate checks before anything is uploaded.</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <Button variant="primary" icon="library" onClick={() => files.current?.click()}>Choose files</Button>
        <Button icon="events" onClick={() => folder.current?.click()}>Choose a folder</Button>
      </div>
      <input ref={files} type="file" multiple hidden accept=".jpg,.jpeg,.zip,.csv,.json,image/jpeg" onChange={(e) => { onFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
      <input ref={folder} type="file" hidden multiple {...({ webkitdirectory: '', directory: '' } as Record<string, string>)} onChange={(e) => { onFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
    </div>
  );
}

function PreviewTable({ items, setItems, status, editable }: { items: AnalysedItem[]; setItems(i: AnalysedItem[]): void; status: Record<string, { status: string; error?: string }>; editable: boolean }) {
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? items : items.slice(0, 200);
  const setAction = (key: string, value: string) => setItems(items.map((i) => {
    if (i.key !== key) return i;
    if (value.startsWith('update:')) return { ...i, action: 'update_existing', decision: i.decision && { ...i.decision, matchedId: value.slice(7) } };
    return { ...i, action: value as AnalysedItem['action'] };
  }));
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full min-w-[760px] text-sm">
        <thead className="bg-bg2 text-left text-xs uppercase tracking-wider text-muted">
          <tr><th className="w-20 p-2" /><th className="p-2">File</th><th className="p-2">Captured</th><th className="p-2">Check</th><th className="p-2">Action</th><th className="p-2">Status</th></tr>
        </thead>
        <tbody>
          {shown.map((i) => {
            const st = status[i.key];
            const [label, tone] = i.decision ? KIND_LABEL[i.decision.kind] : (['—', 'neutral'] as const);
            return (
              <tr key={i.key} className="border-t border-line align-top">
                <td className="p-2">{i.thumbUrl ? <img src={i.thumbUrl} alt="" className="h-12 w-16 rounded object-cover" /> : <div className="h-12 w-16 rounded bg-bg2" />}</td>
                <td className="p-2">
                  <div className="font-medium">{i.record?.lr_title || i.source.name}</div>
                  <div className="break-all text-xs text-muted">{i.key}</div>
                  {i.record && i.record.original_filename !== i.source.name && <div className="text-xs text-muted">original: {i.record.original_filename}</div>}
                  {i.record?.had_gps && <div className="text-xs text-muted">GPS will be {i.record.gps_retained ? 'kept' : 'removed'}</div>}
                </td>
                <td className="whitespace-nowrap p-2 text-muted">{i.record?.capture_at ? formatCapture(i.record.capture_at) : '—'}</td>
                <td className="max-w-xs p-2">
                  {i.ok ? <><Badge tone={tone}>{label}</Badge><div className="mt-1 text-xs text-muted">{i.decision?.reason}</div></> : <span className="text-xs text-red-300">{i.error}</span>}
                </td>
                <td className="p-2">
                  {i.ok && editable ? (
                    <Select className="!w-auto !py-1" aria-label={`Action for ${i.source.name}`}
                      value={i.action === 'update_existing' ? `update:${i.decision?.matchedId}` : i.action}
                      onChange={(e) => setAction(i.key, e.target.value)}>
                      <option value="create">Import as new</option>
                      {i.decision?.alternatives?.length
                        ? i.decision.alternatives.map((a, n) => <option key={a.id} value={`update:${a.id}`}>Update copy {n + 1}{a.width ? ` (${a.width} × ${a.height})` : ''}</option>)
                        : i.decision?.matchedId && <option value={`update:${i.decision.matchedId}`}>Update existing</option>}
                      <option value="skip">Skip</option>
                    </Select>
                  ) : <span className="text-xs text-muted">{i.action === 'create' ? 'New' : i.action === 'update_existing' ? 'Update' : 'Skip'}</span>}
                </td>
                <td className="p-2 text-xs">
                  {st ? <span className={st.status === 'failed' ? 'text-red-300' : st.status === 'uploaded' || st.status === 'updated' ? 'text-emerald-300' : 'text-muted'} title={st.error}>{st.status}{st.error && ` — ${st.error}`}</span> : <span className="text-muted">waiting</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!showAll && items.length > 200 && <div className="p-3 text-center"><Button variant="ghost" onClick={() => setShowAll(true)}>Show all {items.length} rows</Button></div>}
    </div>
  );
}
