import { useEffect, useMemo, useState } from 'react';
import { backend } from '../lib/backend';
import { FEATURES } from '../lib/featureFlags';
import type { Equipment, Photo, PhotoDetail, PhotoEquipmentLink } from '../lib/types';
import { CONFIDENTIALITY_LEVELS, PRODUCTION_PHASES, phaseLabel } from '../lib/types';
import { useAppData } from '../state/AppData';
import { Link, navigate } from '../router';
import { Badge, Button, cameraName, Card, captureIso, cx, Empty, Field, formatBytes, formatCapture, formatLocal, IconButton, Input, Modal, Select, Spinner, Stars, TextArea, useAsync, useToast } from '../ui/components';
import { DepartmentPicker } from '../ui/DepartmentPicker';
import { readNav, rememberNav, Thumb, useImageUrl, VerificationBadge } from '../ui/photos';
import { ZoomImage } from '../ui/ZoomImage';
import { Icon } from '../ui/Icons';

export function PhotoDetailPage({ id }: { id: string }) {
  const app = useAppData();
  const toast = useToast();
  const detail = useAsync(() => backend.getPhotoDetail(id), [id]);
  const [full, setFull] = useState(false);
  const [modal, setModal] = useState<null | 'meta' | 'depts' | 'equip'>(null);
  const [editLink, setEditLink] = useState<Partial<PhotoEquipmentLink> | null>(null);
  const nav = readNav();
  const navIdx = nav ? nav.ids.indexOf(id) : -1;
  const prevId = navIdx > 0 ? nav!.ids[navIdx - 1] : null;
  const nextId = nav && navIdx >= 0 && navIdx < nav.ids.length - 1 ? nav.ids[navIdx + 1] : null;
  const go = (pid: string | null) => { if (pid && nav) { rememberNav(nav.ids, nav.ids.indexOf(pid)); navigate(`/photo/${pid}`, true); } };

  useEffect(() => { void backend.recordView(id); }, [id]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea,select') || modal) return;
      if (e.key === 'ArrowLeft') go(prevId);
      if (e.key === 'ArrowRight') go(nextId);
      if (e.key === 'f') setFull((x) => !x);
      if (e.key === 'Escape') setFull(false);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const d = detail.data;
  const url = useImageUrl(d?.photo.storage_path);

  if (detail.loading && !d) return <Spinner label="Loading photograph…" />;
  if (detail.error) return <p className="text-red-300">{detail.error}</p>;
  if (!d) return <Empty title="Photograph not found" action={<Link to="/library"><Button>Back to library</Button></Link>} />;
  const p = d.photo;

  const update = async (patch: Partial<Photo>, msg = 'Saved.') => {
    try { await backend.updatePhoto(p.id, patch); toast(msg); detail.reload(); }
    catch (e) { toast((e as Error).message, 'error'); }
  };

  const event = app.events.find((e) => e.id === p.event_id);
  const space = app.spaces.find((s) => s.id === p.event_space_id);
  const venue = app.venues.find((v) => v.id === p.venue_id);
  const room = app.rooms.find((r) => r.id === p.room_id);
  const effectiveConf = p.confidentiality ?? event?.confidentiality ?? 'standard';

  const download = async () => {
    if (!p.storage_path) return;
    const blob = await backend.downloadImage(p.storage_path);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = p.exported_filename.replace(/\.(jpe?g)?$/i, '') + '_reference.jpg';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <button className="hover:text-text" onClick={() => history.back()}>← Back</button>
        {event && <><span>·</span><Link to={`/events/${event.id}`} className="hover:text-text">{event.name}</Link></>}
        {space && <><span>›</span><span>{space.name}</span></>}
        {nav && navIdx >= 0 && <span className="ml-auto">{navIdx + 1} of {nav.ids.length}</span>}
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-3">
          <div className={cx(full ? 'fixed inset-0 z-50 bg-black' : 'relative')}>
            <ZoomImage src={url} alt={p.lr_title || p.original_filename} className={full ? 'h-full w-full' : 'h-[55vh] w-full rounded-lg md:h-[68vh]'} />
            <div className="absolute left-3 top-3 flex gap-1 rounded-md bg-black/60 backdrop-blur">
              <IconButton icon="chevronLeft" label="Previous (←)" disabled={!prevId} onClick={() => go(prevId)} />
              <IconButton icon="chevronRight" label="Next (→)" disabled={!nextId} onClick={() => go(nextId)} />
              <IconButton icon={full ? 'close' : 'expand'} label={full ? 'Exit full screen (Esc)' : 'Full screen (F)'} onClick={() => setFull(!full)} />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button icon="heart" variant={p.is_favorite ? 'primary' : 'secondary'} onClick={() => update({ is_favorite: !p.is_favorite }, p.is_favorite ? 'Removed from favorites.' : 'Added to favorites.')}>{p.is_favorite ? 'Favorite' : 'Add to favorites'}</Button>
            <Button icon="edit" onClick={() => setModal('meta')}>Edit metadata</Button>
            <Button icon="check" onClick={async () => { await backend.verifyPhoto(p.id); toast('Classification verified.'); detail.reload(); }}>Verify classification</Button>
            <Button icon="download" onClick={() => void download()}>Download reference</Button>
            <Button icon="copy" onClick={() => { void navigator.clipboard.writeText(p.original_filename); toast(`Copied “${p.original_filename}”.`); }}>Copy source filename</Button>
            {event && event.cover_photo_id !== p.id && (
              <Button icon="library" onClick={async () => { await backend.saveEvent({ id: event.id, cover_photo_id: p.id }); await app.refresh(); toast('Set as event cover.'); }}>Set as event cover</Button>
            )}
            <Button icon="boards" disabled title="Reference Boards — Phase 3">Add to board</Button>
            <Button icon="search" disabled={!FEATURES.visualSimilarity} title="Visual similarity search — Phase 2">Find similar</Button>
            <Button icon="compare" disabled title="Compare — Phase 3">Compare</Button>
            <Button icon="link" disabled={!FEATURES.locateInLightroom} title="Needs the Lightroom plug-in or local companion (Phase 4)">Locate in Lightroom</Button>
            {p.archive_status === 'active'
              ? <Button variant="danger" icon="trash" onClick={() => confirm('Move this photograph to Deleted? It can be restored from the Library (Show deleted).') && update({ archive_status: 'deleted', archived_at: new Date().toISOString() }, 'Moved to Deleted.')}>Delete</Button>
              : <Button icon="refresh" onClick={() => update({ archive_status: 'active', archived_at: null }, 'Restored.')}>Restore</Button>}
          </div>

          <Related photo={p} />
        </div>

        <div className="space-y-3">
          <Card className="p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h1 className="break-words text-lg font-semibold">{p.lr_title || p.original_filename}</h1>
                <div className="text-xs text-muted">{p.original_filename}{p.exported_filename !== p.original_filename && <> · exported as {p.exported_filename}</>}</div>
              </div>
              <VerificationBadge status={p.verification_status} />
            </div>
            {p.archive_status !== 'active' && <Badge tone="danger">Deleted — recoverable</Badge>}
            <dl className="mt-3 space-y-1.5 text-sm">
              <Row k="Captured">{formatCapture(captureIso(p))}{p.capture_at_corrected && <Badge tone="warn" title={`Original: ${formatCapture(captureIso({ ...p, capture_at_corrected: null }))}`}>corrected</Badge>}{p.metadata?.capture_time_assumed_utc && <span className="ml-1 text-xs text-muted">(no time zone in file)</span>}</Row>
              <Row k="Event">{event ? <Link to={`/events/${event.id}`} className="text-gold hover:underline">{event.name}</Link> : '—'}</Row>
              <Row k="Space">{space?.name ?? '—'}</Row>
              <Row k="Venue">{venue ? <Link to={`/venues/${venue.id}`} className="hover:text-gold">{venue.name}</Link> : '—'}{room && <> · {room.name}</>}</Row>
              <Row k="Phase">{phaseLabel(p.production_phase) || '—'}</Row>
              <Row k="Confidentiality">{CONFIDENTIALITY_LEVELS.find(([k]) => k === effectiveConf)?.[1]}{!p.confidentiality && event && <span className="text-xs text-muted"> (from event)</span>}</Row>
            </dl>
          </Card>

          <Card className="p-4">
            <SectionTitle title="Departments" action={<Button variant="ghost" className="!px-2 !py-1 text-xs" onClick={() => setModal('depts')}>Edit</Button>} />
            {d.departments.length ? (
              <div className="flex flex-wrap gap-1.5">
                {[...d.departments].sort((x, y) => app.deptName(x.department_id).localeCompare(app.deptName(y.department_id))).map((a) => (
                  <Badge key={a.department_id} tone={a.verification_status === 'verified' ? 'gold' : 'warn'}
                    title={`Source: ${a.source}${a.confidence ? `, confidence ${Math.round(a.confidence * 100)}%` : ''} — ${a.verification_status}`}>
                    {app.deptName(a.department_id)}{a.source !== 'user' && <span className="opacity-70"> · {a.source}</span>}
                  </Badge>
                ))}
              </div>
            ) : <p className="text-sm text-muted">Not classified yet.</p>}
          </Card>

          <Card className="p-4">
            <SectionTitle title="Equipment in this photograph" action={<Button variant="ghost" className="!px-2 !py-1 text-xs" onClick={() => setEditLink({ photo_id: p.id })}>Add</Button>} />
            <EquipmentLinks detail={d} onEdit={setEditLink} onChanged={detail.reload} />
            <p className="mt-2 text-[11px] text-muted">Production equipment visible in the picture. Not the camera that took it (see below).</p>
          </Card>

          <Card className="p-4">
            <SectionTitle title="Notes" />
            <NotesEditor value={p.user_notes ?? ''} onSave={(v) => update({ user_notes: v || null }, 'Notes saved.')} />
            <div className="mt-3 border-t border-line pt-3">
              <div className="text-[11px] uppercase tracking-wider text-muted">AI technical description</div>
              <p className="mt-1 text-sm text-muted">{p.ai_description || (FEATURES.aiClassification ? 'Not analysed yet.' : 'AI analysis is not enabled (Phase 2).')}</p>
            </div>
          </Card>

          <Card className="p-4">
            <SectionTitle title="Lightroom metadata" />
            <dl className="space-y-1.5 text-sm">
              <Row k="Title">{p.lr_title || '—'}</Row>
              <Row k="Caption">{p.lr_caption || '—'}</Row>
              <Row k="Rating"><Stars value={p.lr_rating} />{!p.lr_rating && '—'}</Row>
              {p.lr_label && <Row k="Label">{p.lr_label}</Row>}
              <Row k="Keywords">{p.lr_keywords.length ? <span className="flex flex-wrap gap-1">{p.lr_keywords.map((k) => <Badge key={k}>{k}</Badge>)}</span> : '—'}</Row>
              {p.lr_source_id && <Row k="Source ID"><span className="break-all font-mono text-xs">{p.lr_source_id}</span></Row>}
            </dl>
          </Card>

          <Card className="p-4">
            <SectionTitle title="Photographed with (EXIF)" />
            <dl className="space-y-1.5 text-sm">
              <Row k="Camera">{cameraName(p.exif_camera_make, p.exif_camera_model) || '—'}</Row>
              <Row k="Lens">{p.exif_lens_model || '—'}</Row>
              <Row k="Exposure">{[p.exif_focal_length_mm && `${p.exif_focal_length_mm} mm`, p.exif_aperture && `f/${p.exif_aperture}`, p.exif_exposure_time && `${p.exif_exposure_time} s`, p.exif_iso && `ISO ${p.exif_iso}`].filter(Boolean).join(' · ') || '—'}</Row>
            </dl>
          </Card>

          <Card className="p-4">
            <SectionTitle title="File" />
            <dl className="space-y-1.5 text-sm">
              <Row k="Dimensions">{p.width && p.height ? `${p.width} × ${p.height}` : '—'}{p.metadata?.reference?.resized && <span className="text-xs text-muted"> (stored at {p.metadata.reference.width} × {p.metadata.reference.height})</span>}</Row>
              <Row k="Stored size">{p.file_size ? formatBytes(p.file_size) : '—'}</Row>
              <Row k="Revision">{p.image_revision}</Row>
              <Row k="Folder">{p.relative_path ? <span className="break-all text-xs">{p.relative_path}</span> : '—'}</Row>
              <Row k="Location">{p.had_gps ? (p.gps_retained ? 'GPS retained (enabled in Settings)' : 'GPS removed on import') : 'No GPS in file'}</Row>
              <Row k="Checksum"><span className="font-mono text-xs" title={p.checksum_sha256}>{p.checksum_sha256.slice(0, 16)}…</span></Row>
              <Row k="Imported">{formatLocal(p.imported_at)}</Row>
            </dl>
            {d.revisions.length > 0 && (
              <div className="mt-3 border-t border-line pt-3 text-xs text-muted">
                <div className="mb-1 uppercase tracking-wider">Previous revisions</div>
                {d.revisions.map((r) => <div key={r.id}>r{r.revision} · {r.reason?.replace('_', ' ')} · replaced {formatLocal(r.created_at)}</div>)}
              </div>
            )}
          </Card>

          <History detail={d} />
        </div>
      </div>

      {modal === 'meta' && <MetaEditor photo={p} onClose={() => setModal(null)} onSaved={() => { setModal(null); detail.reload(); }} />}
      {modal === 'depts' && <DeptEditor detail={d} onClose={() => setModal(null)} onSaved={() => { setModal(null); detail.reload(); }} />}
      {editLink && <EquipmentLinkEditor link={editLink} photo={p} onClose={() => setEditLink(null)} onSaved={() => { setEditLink(null); detail.reload(); }} />}
    </div>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return <div className="flex gap-3"><dt className="w-[7.5rem] shrink-0 text-[11px] uppercase tracking-wide text-muted">{k}</dt><dd className="min-w-0 flex-1">{children}</dd></div>;
}
function SectionTitle({ title, action }: { title: string; action?: React.ReactNode }) {
  return <div className="mb-2 flex items-center justify-between"><h2 className="text-xs font-semibold uppercase tracking-wider text-gold">{title}</h2>{action}</div>;
}

function NotesEditor({ value, onSave }: { value: string; onSave(v: string): void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <div>
      <TextArea value={v} onChange={(e) => setV(e.target.value)} placeholder="Technical notes, installation method, problems, lessons learned…" />
      {v !== value && <Button variant="primary" className="mt-2" onClick={() => onSave(v)}>Save notes</Button>}
    </div>
  );
}

function Related({ photo }: { photo: Photo }) {
  const res = useAsync(async () => {
    if (!photo.event_id) return [];
    const f = photo.event_space_id ? { event_ids: [photo.event_id], event_space_id: photo.event_space_id } : { event_ids: [photo.event_id] };
    return (await backend.searchPhotos('', f, 'capture_asc', 200, 0)).hits.map((h) => h.photo);
  }, [photo.id, photo.event_id, photo.event_space_id]);
  const list = res.data ?? [];
  const idx = list.findIndex((x) => x.id === photo.id);
  const near = list.filter((x) => x.id !== photo.id).slice(Math.max(0, idx - 6), Math.max(0, idx - 6) + 12);
  if (!near.length) return null;
  return (
    <div>
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-gold">Related — same {photo.event_space_id ? 'space' : 'event'}, nearby in time</h2>
      <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
        {near.map((r) => <Link key={r.id} to={`/photo/${r.id}`}><Thumb photo={r} className="aspect-[4/3] rounded" /></Link>)}
      </div>
      <p className="mt-2 text-xs text-muted">Visually similar photographs (Phase 2) will appear here once image embeddings are enabled.</p>
    </div>
  );
}

function EquipmentLinks({ detail, onEdit, onChanged }: { detail: PhotoDetail; onEdit(l: PhotoEquipmentLink): void; onChanged(): void }) {
  const { equipment, manufacturers, categories } = useAppData();
  if (!detail.equipment.length) return <p className="text-sm text-muted">None recorded.</p>;
  return (
    <ul className="space-y-2">
      {detail.equipment.map((l) => {
        const eq = equipment.find((e) => e.id === l.equipment_id);
        const m = manufacturers.find((x) => x.id === eq?.manufacturer_id);
        const c = categories.find((x) => x.id === (l.category_id ?? eq?.category_id));
        return (
          <li key={l.id} className="flex items-start justify-between gap-2 rounded-md border border-line p-2 text-sm">
            <div className="min-w-0">
              {eq ? <Link to={`/equipment/${eq.id}`} className="font-medium text-gold hover:underline">{[m?.name, eq.model].filter(Boolean).join(' ')}</Link>
                  : <span className="font-medium">{[l.manufacturer_text, l.model_text].filter(Boolean).join(' ') || 'Unknown model'} <Badge tone="warn">not linked to a record</Badge></span>}
              <div className="text-xs text-muted">{[c?.name, l.configuration, l.quantity && `×${l.quantity}`].filter(Boolean).join(' · ')}</div>
              {l.evidence && <div className="text-xs text-muted">Evidence: {l.evidence}</div>}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Badge tone={l.verification_status === 'verified' ? 'ok' : 'warn'}>{l.source === 'ai' ? 'AI · ' : ''}{l.verification_status.replace('_', ' ')}</Badge>
              <IconButton icon="edit" label="Edit" onClick={() => onEdit(l)} />
              <IconButton icon="trash" label="Remove" onClick={async () => { await backend.deletePhotoEquipment(l.id); onChanged(); }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function EquipmentLinkEditor({ link, photo, onClose, onSaved }: { link: Partial<PhotoEquipmentLink>; photo: Photo; onClose(): void; onSaved(): void }) {
  const { equipment, manufacturers, categories, topDepartments, refresh } = useAppData();
  const toast = useToast();
  const [l, setL] = useState<Partial<PhotoEquipmentLink>>(link);
  const [createRecord, setCreateRecord] = useState(false);
  const [deptId, setDeptId] = useState('');
  const mName = useMemo(() => new Map(manufacturers.map((m) => [m.id, m.name])), [manufacturers]);
  const label = (e: Equipment) => [mName.get(e.manufacturer_id ?? ''), e.model].filter(Boolean).join(' ');

  const save = async () => {
    try {
      let equipment_id = l.equipment_id ?? null;
      let category_id = l.category_id ?? null;
      if (!equipment_id && createRecord) {
        if (!l.model_text?.trim()) { toast('Enter the model to create an equipment record.', 'error'); return; }
        const mfr = l.manufacturer_text?.trim() ? await backend.saveManufacturer({ name: l.manufacturer_text.trim() }) : null;
        const eq = await backend.saveEquipment({ model: l.model_text.trim(), manufacturer_id: mfr?.id ?? null, category_id, department_id: deptId || null,
          representative_photo_id: photo.id, verification_status: 'unverified' });
        equipment_id = eq.id;
        category_id = category_id ?? eq.category_id ?? null;
      }
      await backend.savePhotoEquipment({ ...l, photo_id: photo.id, equipment_id, category_id, source: 'user', verification_status: 'verified' });
      await refresh();
      toast('Equipment saved.');
      onSaved();
    } catch (e) { toast((e as Error).message, 'error'); }
  };

  return (
    <Modal open wide title={l.id ? 'Edit equipment in photo' : 'Add equipment visible in this photo'} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Confirmed equipment record" className="sm:col-span-2" hint="Pick a record from your Equipment Library, or describe it below.">
          <Select value={l.equipment_id ?? ''} onChange={(e) => setL({ ...l, equipment_id: e.target.value || null })}>
            <option value="">— none / not confirmed —</option>
            {equipment.map((e) => <option key={e.id} value={e.id}>{label(e)}</option>)}
          </Select>
        </Field>
        {!l.equipment_id && (
          <>
            <Field label="Manufacturer"><Input list="mfr-list" value={l.manufacturer_text ?? ''} onChange={(e) => setL({ ...l, manufacturer_text: e.target.value })} placeholder="e.g. ROE Visual" /></Field>
            <Field label="Model" hint="Leave blank if unknown — never guess."><Input value={l.model_text ?? ''} onChange={(e) => setL({ ...l, model_text: e.target.value })} /></Field>
            <datalist id="mfr-list">{manufacturers.map((m) => <option key={m.id} value={m.name} />)}</datalist>
          </>
        )}
        <Field label="Category">
          <Select value={l.category_id ?? ''} onChange={(e) => setL({ ...l, category_id: e.target.value || null })}>
            <option value="">—</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Quantity visible"><Input type="number" min={1} value={l.quantity ?? ''} onChange={(e) => setL({ ...l, quantity: e.target.value ? Number(e.target.value) : null })} /></Field>
        <Field label="Configuration" className="sm:col-span-2"><Input value={l.configuration ?? ''} onChange={(e) => setL({ ...l, configuration: e.target.value })} placeholder="e.g. 8 wide × 5 high, ground stacked, 10° curve" /></Field>
        <Field label="Supporting evidence" className="sm:col-span-2"><Input value={l.evidence ?? ''} onChange={(e) => setL({ ...l, evidence: e.target.value })} placeholder="e.g. model label visible on rear of tile" /></Field>
        {!l.equipment_id && (
          <div className="space-y-2 rounded-md border border-line p-3 sm:col-span-2">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-[#D4AF37]" checked={createRecord} onChange={(e) => setCreateRecord(e.target.checked)} /> Also create an Equipment Library record from this photo</label>
            {createRecord && (
              <Field label="Department">
                <Select value={deptId} onChange={(e) => setDeptId(e.target.value)}>
                  <option value="">—</option>
                  {topDepartments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </Select>
              </Field>
            )}
            <p className="text-xs text-muted">No specifications are filled in automatically. Add verified specs on the equipment page, with their source.</p>
          </div>
        )}
      </div>
    </Modal>
  );
}

function DeptEditor({ detail, onClose, onSaved }: { detail: PhotoDetail; onClose(): void; onSaved(): void }) {
  const toast = useToast();
  const [v, setV] = useState(detail.departments.filter((a) => a.verification_status !== 'rejected').map((a) => a.department_id));
  return (
    <Modal open wide title="Departments" onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={async () => {
        try { await backend.setPhotoDepartments(detail.photo.id, v); toast('Classification updated — saved as verified.'); onSaved(); }
        catch (e) { toast((e as Error).message, 'error'); }
      }}>Save</Button></>}>
      <p className="mb-3 text-sm text-muted">Your choices are saved as verified and will not be overwritten by future AI processing. Every change is kept in the history.</p>
      <DepartmentPicker value={v} onChange={setV} />
    </Modal>
  );
}

function MetaEditor({ photo, onClose, onSaved }: { photo: Photo; onClose(): void; onSaved(): void }) {
  const { events, spaces } = useAppData();
  const toast = useToast();
  const [p, setP] = useState<Partial<Photo>>({
    event_id: photo.event_id, event_space_id: photo.event_space_id, production_phase: photo.production_phase,
    lr_title: photo.lr_title, lr_caption: photo.lr_caption, confidentiality: photo.confidentiality,
    capture_at_corrected: photo.capture_at_corrected, lr_rating: photo.lr_rating,
  });
  const save = async () => {
    try {
      const ev = events.find((e) => e.id === p.event_id);
      await backend.updatePhoto(photo.id, { ...p, venue_id: ev?.venue_id ?? photo.venue_id ?? null,
        room_id: spaces.find((s) => s.id === p.event_space_id)?.room_id ?? photo.room_id ?? null });
      toast('Metadata saved.');
      onSaved();
    } catch (e) { toast((e as Error).message, 'error'); }
  };
  // Corrections are entered as wall-clock time where the photo was taken (same offset as the camera recorded).
  const offset: string | undefined = photo.metadata?.exif?.offset_time_original;
  const localCorrected = p.capture_at_corrected ? (captureIso({ ...photo, capture_at_corrected: p.capture_at_corrected }) ?? '').slice(0, 16) : '';
  return (
    <Modal open wide title="Edit metadata" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Event"><Select value={p.event_id ?? ''} onChange={(e) => setP({ ...p, event_id: e.target.value || null, event_space_id: null })}>
          <option value="">None</option>{events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </Select></Field>
        <Field label="Production space"><Select value={p.event_space_id ?? ''} disabled={!p.event_id} onChange={(e) => setP({ ...p, event_space_id: e.target.value || null })}>
          <option value="">None</option>{spaces.filter((s) => s.event_id === p.event_id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select></Field>
        <Field label="Production phase"><Select value={p.production_phase ?? ''} onChange={(e) => setP({ ...p, production_phase: (e.target.value || null) as Photo['production_phase'] })}>
          <option value="">Not set</option>{PRODUCTION_PHASES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select></Field>
        <Field label="Confidentiality override"><Select value={p.confidentiality ?? ''} onChange={(e) => setP({ ...p, confidentiality: (e.target.value || null) as Photo['confidentiality'] })}>
          <option value="">Same as event</option>{CONFIDENTIALITY_LEVELS.filter(([k]) => k !== 'local_only').map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select></Field>
        <Field label="Corrected capture time" hint={`Local time at the venue${offset ? ` (UTC${offset})` : ''}. Original stays on record: ${formatCapture(captureIso({ ...photo, capture_at_corrected: null }))}`}>
          <Input type="datetime-local" value={localCorrected} onChange={(e) => setP({ ...p, capture_at_corrected: e.target.value ? new Date(`${e.target.value}:00${offset ?? 'Z'}`).toISOString() : null })} />
        </Field>
        <Field label="Rating"><Select value={p.lr_rating ?? ''} onChange={(e) => setP({ ...p, lr_rating: e.target.value ? Number(e.target.value) : null })}>
          <option value="">None</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{'★'.repeat(n)}</option>)}
        </Select></Field>
        <Field label="Title" className="sm:col-span-2" hint="Lightroom is the master: a later re-export from Lightroom will replace title and caption."><Input value={p.lr_title ?? ''} onChange={(e) => setP({ ...p, lr_title: e.target.value || null })} /></Field>
        <Field label="Caption" className="sm:col-span-2"><TextArea value={p.lr_caption ?? ''} onChange={(e) => setP({ ...p, lr_caption: e.target.value || null })} /></Field>
      </div>
    </Modal>
  );
}

function History({ detail }: { detail: PhotoDetail }) {
  const { deptName } = useAppData();
  const [open, setOpen] = useState(false);
  if (!detail.history.length) return null;
  const describe = (h: PhotoDetail['history'][0]) => {
    if (h.table_name === 'photo_department_associations') {
      const dep = deptName((h.new_data ?? h.old_data)?.department_id);
      return h.action === 'delete' ? `Removed department ${dep}` : h.action === 'insert' ? `Added department ${dep}` : `Updated department ${dep}`;
    }
    if (h.table_name === 'photo_equipment_associations') return `${h.action === 'delete' ? 'Removed' : h.action === 'insert' ? 'Added' : 'Edited'} equipment`;
    if (h.table_name === 'photos' && h.action === 'update' && h.old_data && h.new_data) {
      const changed = Object.keys(h.new_data).filter((k) => !['updated_at', 'search_tsv'].includes(k) && JSON.stringify(h.new_data[k]) !== JSON.stringify(h.old_data[k]));
      return changed.length ? `Changed ${changed.slice(0, 4).join(', ')}${changed.length > 4 ? '…' : ''}` : 'Updated';
    }
    return h.action === 'insert' ? 'Imported' : `${h.action}`;
  };
  return (
    <Card className="p-4">
      <button className="flex w-full items-center justify-between text-xs font-semibold uppercase tracking-wider text-gold" onClick={() => setOpen(!open)}>
        Change history ({detail.history.length}) <Icon name={open ? 'chevronLeft' : 'chevronRight'} size={14} />
      </button>
      {open && (
        <ul className="mt-2 space-y-1 text-xs text-muted">
          {detail.history.map((h) => <li key={String(h.id)}>{formatLocal(h.created_at)} — {describe(h)}</li>)}
        </ul>
      )}
    </Card>
  );
}

