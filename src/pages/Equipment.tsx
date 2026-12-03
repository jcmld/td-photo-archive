import { useMemo, useState } from 'react';
import { backend } from '../lib/backend';
import { MANUFACTURER_SUGGESTIONS } from '../lib/departments';
import type { Equipment, VerificationStatus } from '../lib/types';
import { useAppData } from '../state/AppData';
import { Link, navigate } from '../router';
import { Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, TextArea, useAsync, useToast } from '../ui/components';
import { Gallery, rememberNav, Thumb, usePhotoPages, useImageUrl } from '../ui/photos';
import { Icon } from '../ui/Icons';

export function EquipmentPage() {
  const { equipment, manufacturers, topDepartments, categories, deptName } = useAppData();
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('');
  const [editing, setEditing] = useState<Partial<Equipment> | null>(null);
  const mName = useMemo(() => new Map(manufacturers.map((m) => [m.id, m.name])), [manufacturers]);
  const cName = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);

  const shown = equipment.filter((e) => (!dept || e.department_id === dept) &&
    (!q || [mName.get(e.manufacturer_id ?? ''), e.model, ...e.aliases, cName.get(e.category_id ?? '')].join(' ').toLowerCase().includes(q.toLowerCase())));

  return (
    <div>
      <PageHeader title="Equipment Library" subtitle="Confirmed production equipment. Specifications are only what you enter, with their source."
        actions={<>
          <ManufacturerSeeder />
          <Button variant="primary" icon="plus" onClick={() => setEditing({})}>New equipment record</Button>
        </>} />
      <div className="mb-4 flex flex-wrap gap-2">
        <Input className="max-w-xs" placeholder="Filter by manufacturer, model, alias…" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select className="max-w-xs" value={dept} onChange={(e) => setDept(e.target.value)}>
          <option value="">All departments</option>
          {topDepartments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </Select>
      </div>
      {equipment.length === 0 ? (
        <Empty title="No equipment records yet" action={<Button variant="primary" icon="plus" onClick={() => setEditing({})}>Create one</Button>}>
          Create records here, or from any photograph (“Equipment in this photograph” → Add → “Also create an Equipment Library record”). Once a model is confirmed, link future photographs to it.
        </Empty>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-bg2 text-left text-xs uppercase tracking-wider text-muted">
              <tr><th className="p-2 w-16" /><th className="p-2">Manufacturer / model</th><th className="p-2">Department</th><th className="p-2">Category</th><th className="p-2">Status</th></tr>
            </thead>
            <tbody>
              {shown.map((e) => (
                <tr key={e.id} className="cursor-pointer border-t border-line hover:bg-white/[0.03]" onClick={() => navigate(`/equipment/${e.id}`)}>
                  <td className="p-2"><RepThumb id={e.representative_photo_id} /></td>
                  <td className="p-2"><div className="font-medium">{[mName.get(e.manufacturer_id ?? ''), e.model].filter(Boolean).join(' ')}</div>
                    {e.aliases.length > 0 && <div className="text-xs text-muted">aka {e.aliases.join(', ')}</div>}</td>
                  <td className="p-2 text-muted">{deptName(e.department_id) || '—'}</td>
                  <td className="p-2 text-muted">{cName.get(e.category_id ?? '') ?? '—'}</td>
                  <td className="p-2"><Badge tone={e.verification_status === 'verified' ? 'ok' : 'neutral'}>{e.verification_status}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <EquipmentForm initial={editing} onClose={() => setEditing(null)} onSaved={(e) => navigate(`/equipment/${e.id}`)} />}
    </div>
  );
}

function RepThumb({ id }: { id?: string | null }) {
  const d = useAsync(async () => (id ? (await backend.getPhotoDetail(id))?.photo ?? null : null), [id]);
  const url = useImageUrl(d.data?.thumbnail_path);
  return <div className="h-10 w-14 overflow-hidden rounded bg-bg2">{url && <img src={url} alt="" className="h-full w-full object-cover" />}</div>;
}

function ManufacturerSeeder() {
  const { manufacturers, refresh } = useAppData();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const all = [...new Set(Object.values(MANUFACTURER_SUGGESTIONS).flat())];
  const missing = all.filter((n) => !manufacturers.some((m) => m.name.toLowerCase() === n.toLowerCase()));
  if (!missing.length) return null;
  return (
    <>
      <Button onClick={() => setOpen(true)}>Add common manufacturers</Button>
      <Modal open={open} title="Add common manufacturer names" onClose={() => setOpen(false)}
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" onClick={async () => {
          for (const name of missing) await backend.saveManufacturer({ name });
          await refresh(); setOpen(false); toast(`Added ${missing.length} manufacturers.`);
        }}>Add {missing.length}</Button></>}>
        <p className="text-sm text-muted">Adds manufacturer names only (no products or specifications), so they appear in pick lists:</p>
        <p className="mt-2 text-sm">{missing.join(', ')}</p>
      </Modal>
    </>
  );
}

export function EquipmentForm({ initial, onClose, onSaved }: { initial: Partial<Equipment>; onClose(): void; onSaved?(e: Equipment): void }) {
  const { manufacturers, categories, topDepartments, refresh } = useAppData();
  const toast = useToast();
  const [e, setE] = useState<Partial<Equipment>>({ aliases: [], specifications: {}, verification_status: 'unverified', ...initial });
  const [newMfr, setNewMfr] = useState('');
  const [newCat, setNewCat] = useState('');
  const [specs, setSpecs] = useState<[string, string][]>(Object.entries(initial.specifications ?? {}));

  const save = async () => {
    if (!e.model?.trim()) { toast('Model is required.', 'error'); return; }
    try {
      let manufacturer_id = e.manufacturer_id ?? null;
      if (manufacturer_id === '__new') manufacturer_id = newMfr.trim() ? (await backend.saveManufacturer({ name: newMfr.trim() })).id : null;
      let category_id = e.category_id ?? null;
      if (category_id === '__new') category_id = newCat.trim() ? (await backend.saveEquipmentCategory({ name: newCat.trim(), department_id: e.department_id ?? null })).id : null;
      const specifications = Object.fromEntries(specs.filter(([k, v]) => k.trim() && v.trim()).map(([k, v]) => [k.trim(), v.trim()]));
      if (Object.keys(specifications).length && !e.specification_source?.trim()) { toast('Add the specification source (e.g. manufacturer datasheet URL).', 'error'); return; }
      const saved = await backend.saveEquipment({ ...e, model: e.model.trim(), manufacturer_id, category_id, specifications });
      await refresh();
      toast('Equipment saved.');
      onSaved?.(saved);
      onClose();
    } catch (err) { toast((err as Error).message, 'error'); }
  };

  return (
    <Modal open wide title={e.id ? 'Edit equipment record' : 'New equipment record'} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Department"><Select value={e.department_id ?? ''} onChange={(x) => setE({ ...e, department_id: x.target.value || null })}>
          <option value="">—</option>{topDepartments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </Select></Field>
        <Field label="Category"><Select value={e.category_id ?? ''} onChange={(x) => setE({ ...e, category_id: x.target.value || null })}>
          <option value="">—</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="__new">+ New category…</option>
        </Select></Field>
        {e.category_id === '__new' && <Field label="New category" className="sm:col-span-2"><Input value={newCat} onChange={(x) => setNewCat(x.target.value)} placeholder="e.g. LED processor" /></Field>}
        <Field label="Manufacturer"><Select value={e.manufacturer_id ?? ''} onChange={(x) => setE({ ...e, manufacturer_id: x.target.value || null })}>
          <option value="">—</option>{manufacturers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}<option value="__new">+ New manufacturer…</option>
        </Select></Field>
        {e.manufacturer_id === '__new'
          ? <Field label="New manufacturer"><Input value={newMfr} onChange={(x) => setNewMfr(x.target.value)} /></Field>
          : <div />}
        <Field label="Model *"><Input value={e.model ?? ''} onChange={(x) => setE({ ...e, model: x.target.value })} placeholder="Exact model name as confirmed" /></Field>
        <Field label="Aliases" hint="Comma-separated: other names crews use."><Input value={(e.aliases ?? []).join(', ')} onChange={(x) => setE({ ...e, aliases: x.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} /></Field>
        <Field label="Verification">
          <Select value={e.verification_status} onChange={(x) => setE({ ...e, verification_status: x.target.value as VerificationStatus })}>
            <option value="unverified">Unverified</option><option value="verified">Verified</option><option value="needs_review">Needs review</option>
          </Select>
        </Field>
        <Field label="Manufacturer documentation URL"><Input type="url" value={e.documentation_url ?? ''} onChange={(x) => setE({ ...e, documentation_url: x.target.value || null })} /></Field>
        <div className="sm:col-span-2">
          <div className="mb-1 text-xs font-medium uppercase tracking-wider text-muted">Specifications (entered by you)</div>
          {specs.map(([k, v], i) => (
            <div key={i} className="mb-1 flex gap-2">
              <Input placeholder="Name (e.g. Weight)" value={k} onChange={(x) => setSpecs(specs.map((s, j) => (j === i ? [x.target.value, s[1]] : s)))} />
              <Input placeholder="Value with units" value={v} onChange={(x) => setSpecs(specs.map((s, j) => (j === i ? [s[0], x.target.value] : s)))} />
              <Button variant="ghost" onClick={() => setSpecs(specs.filter((_, j) => j !== i))}>✕</Button>
            </div>
          ))}
          <Button variant="ghost" icon="plus" onClick={() => setSpecs([...specs, ['', '']])}>Add specification</Button>
        </div>
        <Field label="Specification source" className="sm:col-span-2" hint="Required when specifications are entered."><Input value={e.specification_source ?? ''} onChange={(x) => setE({ ...e, specification_source: x.target.value || null })} placeholder="e.g. ROE BP2V2 datasheet rev 2024-03" /></Field>
        <Field label="Configuration examples" className="sm:col-span-2"><TextArea value={e.configuration_examples ?? ''} onChange={(x) => setE({ ...e, configuration_examples: x.target.value || null })} /></Field>
        <Field label="Technical notes" className="sm:col-span-2"><TextArea value={e.technical_notes ?? ''} onChange={(x) => setE({ ...e, technical_notes: x.target.value || null })} /></Field>
      </div>
    </Modal>
  );
}

export function EquipmentDetailPage({ id }: { id: string }) {
  const { equipment, manufacturers, categories, deptName, events, venues } = useAppData();
  const e = equipment.find((x) => x.id === id);
  const [editing, setEditing] = useState(false);
  const filters = useMemo(() => ({ equipment_id: id }), [id]);
  const pages = usePhotoPages('', filters, 'capture_desc');
  const usage = useAsync(() => backend.photosForEquipment(id, 500), [id]);
  if (!e) return <Empty title="Equipment record not found" action={<Link to="/equipment"><Button>Back</Button></Link>} />;
  const m = manufacturers.find((x) => x.id === e.manufacturer_id);
  const usedEvents = [...new Set((usage.data ?? []).map((p) => p.event_id).filter(Boolean))].map((eid) => events.find((x) => x.id === eid)).filter(Boolean);
  const usedVenues = [...new Set((usage.data ?? []).map((p) => p.venue_id).filter(Boolean))].map((vid) => venues.find((x) => x.id === vid)).filter(Boolean);
  const rep = pages.hits.find((h) => h.photo.id === e.representative_photo_id)?.photo ?? pages.hits[0]?.photo;

  return (
    <div className="space-y-5">
      <div className="text-xs text-muted"><Link to="/equipment" className="hover:text-text">Equipment Library</Link> › {e.model}</div>
      <PageHeader title={[m?.name, e.model].filter(Boolean).join(' ')} subtitle={[deptName(e.department_id), categories.find((c) => c.id === e.category_id)?.name].filter(Boolean).join(' · ')}
        actions={<Button icon="edit" onClick={() => setEditing(true)}>Edit</Button>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="overflow-hidden lg:col-span-1">
          {rep ? <Thumb photo={rep} large className="aspect-[4/3]" fit="contain" /> : <div className="flex aspect-[4/3] items-center justify-center text-muted/40"><Icon name="equipment" size={40} /></div>}
        </Card>
        <Card className="space-y-3 p-4 text-sm lg:col-span-2">
          <div className="flex flex-wrap gap-2">
            <Badge tone={e.verification_status === 'verified' ? 'ok' : 'neutral'}>{e.verification_status}</Badge>
            {e.aliases.map((a) => <Badge key={a}>{a}</Badge>)}
          </div>
          {Object.keys(e.specifications).length ? (
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-gold">Specifications</div>
              <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1">{Object.entries(e.specifications).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd>{v}</dd></div>)}</dl>
              <p className="mt-1 text-xs text-muted">Source: {e.specification_source || 'not recorded'}</p>
            </div>
          ) : <p className="text-muted">No specifications entered.</p>}
          {e.documentation_url && <a href={e.documentation_url} target="_blank" rel="noreferrer" className="text-gold underline">Manufacturer documentation</a>}
          {e.configuration_examples && <div><div className="text-xs font-semibold uppercase tracking-wider text-gold">Configuration examples</div><p className="whitespace-pre-wrap">{e.configuration_examples}</p></div>}
          {e.technical_notes && <div><div className="text-xs font-semibold uppercase tracking-wider text-gold">Technical notes</div><p className="whitespace-pre-wrap">{e.technical_notes}</p></div>}
          <div className="grid gap-3 sm:grid-cols-2">
            <div><div className="text-xs font-semibold uppercase tracking-wider text-gold">Events</div>
              {usedEvents.length ? usedEvents.map((x) => <div key={x!.id}><Link to={`/events/${x!.id}`} className="hover:text-gold">{x!.name}</Link></div>) : <p className="text-muted">—</p>}</div>
            <div><div className="text-xs font-semibold uppercase tracking-wider text-gold">Venues</div>
              {usedVenues.length ? usedVenues.map((x) => <div key={x!.id}><Link to={`/venues/${x!.id}`} className="hover:text-gold">{x!.name}</Link></div>) : <p className="text-muted">—</p>}</div>
          </div>
        </Card>
      </div>
      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gold">Photographs · {pages.total}</h2>
        <Gallery pages={pages} mode="grid" onOpen={(h, i) => { rememberNav(pages.hits.map((x) => x.photo.id), i); navigate(`/photo/${h.photo.id}`); }}
          emptyText="Link photographs to this record from a photo's “Equipment in this photograph” panel." />
      </section>
      {editing && <EquipmentForm initial={e} onClose={() => setEditing(false)} />}
    </div>
  );
}
