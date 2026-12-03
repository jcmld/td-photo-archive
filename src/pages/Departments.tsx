import { useState } from 'react';
import { backend } from '../lib/backend';
import type { Department } from '../lib/types';
import { useAppData } from '../state/AppData';
import { Link } from '../router';
import { Button, Card, Field, Input, Modal, PageHeader, Select, useAsync, useToast } from '../ui/components';
import { Icon } from '../ui/Icons';
import { encodeFilters } from '../ui/FilterPanel';

const ICONS = ['camera', 'led', 'projector', 'switcher', 'speaker', 'light', 'rigging', 'scenic', 'stage', 'power', 'comms', 'network', 'seating', 'infrastructure', 'design', 'crew', 'safety', 'departments'];

export function DepartmentsPage() {
  const { topDepartments, subDepartments, departments, refresh } = useAppData();
  const toast = useToast();
  const [edit, setEdit] = useState<Partial<Department> | null>(null);
  const stats = useAsync(() => backend.dashboardStats(), [departments.length]);
  const count = (id: string) => stats.data?.department_counts.find((d) => d.id === id)?.count;
  const archived = departments.filter((d) => d.archived_at);

  const move = async (d: Department, dir: -1 | 1) => {
    const list = d.parent_id ? subDepartments(d.parent_id) : topDepartments;
    const i = list.findIndex((x) => x.id === d.id);
    const other = list[i + dir];
    if (!other) return;
    await backend.saveDepartment({ id: d.id, sort_order: other.sort_order });
    await backend.saveDepartment({ id: other.id, sort_order: d.sort_order });
    await refresh();
  };

  return (
    <div>
      <PageHeader title="Departments" subtitle="The classification hierarchy. Rename, extend or reorder it — a photo can belong to several departments and subcategories."
        actions={<Button variant="primary" icon="plus" onClick={() => setEdit({ parent_id: null, icon: 'departments' })}>New department</Button>} />
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {topDepartments.map((d, i) => (
          <Card key={d.id} className="p-4">
            <div className="flex items-center gap-3">
              <span className="text-gold"><Icon name={d.icon ?? 'departments'} size={22} /></span>
              <Link to={`/library?f=${encodeURIComponent(encodeFilters({ department_ids: [d.id] }) ?? '')}`} className="flex-1 font-medium hover:text-gold">{d.name}</Link>
              <span className="text-xs text-muted">{count(d.id)?.toLocaleString() ?? ''}</span>
              <button className="px-1 text-muted hover:text-text disabled:opacity-20" disabled={i === 0} onClick={() => move(d, -1)} aria-label="Move up">▲</button>
              <button className="px-1 text-muted hover:text-text disabled:opacity-20" disabled={i === topDepartments.length - 1} onClick={() => move(d, 1)} aria-label="Move down">▼</button>
              <button className="text-muted hover:text-text" onClick={() => setEdit(d)} aria-label={`Edit ${d.name}`}><Icon name="edit" size={15} /></button>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {subDepartments(d.id).map((s) => (
                <button key={s.id} onClick={() => setEdit(s)} className="rounded-full border border-line px-2 py-0.5 text-xs text-muted hover:border-gold/60 hover:text-text">{s.name}</button>
              ))}
              <button onClick={() => setEdit({ parent_id: d.id })} className="rounded-full border border-dashed border-line px-2 py-0.5 text-xs text-muted hover:text-gold">+ subcategory</button>
            </div>
          </Card>
        ))}
      </div>
      {archived.length > 0 && (
        <div className="mt-6 text-sm text-muted">
          Archived: {archived.map((d) => (
            <button key={d.id} className="mr-2 underline hover:text-text" onClick={async () => { await backend.saveDepartment({ id: d.id, archived_at: null }); await refresh(); toast(`Restored ${d.name}.`); }}>{d.name}</button>
          ))}
        </div>
      )}
      {edit && <DeptForm initial={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function DeptForm({ initial, onClose }: { initial: Partial<Department>; onClose(): void }) {
  const { topDepartments, refresh } = useAppData();
  const toast = useToast();
  const [d, setD] = useState(initial);
  const save = async () => {
    if (!d.name?.trim()) return;
    try {
      await backend.saveDepartment({ ...d, name: d.name.trim(), slug: d.slug ?? d.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') });
      await refresh();
      toast('Saved.');
      onClose();
    } catch (e) { toast((e as Error).message, 'error'); }
  };
  const archive = async () => {
    if (!d.id || !confirm(`Archive “${d.name}”? Existing photo classifications are kept; it is just hidden from pick lists.`)) return;
    await backend.saveDepartment({ id: d.id, archived_at: new Date().toISOString() });
    await refresh();
    onClose();
  };
  return (
    <Modal open title={d.id ? `Edit ${d.parent_id ? 'subcategory' : 'department'}` : d.parent_id ? 'New subcategory' : 'New department'} onClose={onClose}
      footer={<>{d.id && <Button variant="danger" onClick={archive}>Archive</Button>}<Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="space-y-3">
        <Field label="Name"><Input autoFocus value={d.name ?? ''} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
        {d.parent_id !== null && d.parent_id !== undefined && (
          <Field label="Belongs to"><Select value={d.parent_id} onChange={(e) => setD({ ...d, parent_id: e.target.value })}>
            {topDepartments.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select></Field>
        )}
        {!d.parent_id && (
          <Field label="Icon">
            <div className="flex flex-wrap gap-1">
              {ICONS.map((i) => (
                <button key={i} type="button" onClick={() => setD({ ...d, icon: i })} aria-label={i}
                  className={`rounded-md border p-2 ${d.icon === i ? 'border-gold text-gold' : 'border-line text-muted hover:text-text'}`}><Icon name={i} /></button>
              ))}
            </div>
          </Field>
        )}
      </div>
    </Modal>
  );
}
