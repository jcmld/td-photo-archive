/** Multi-select over the department hierarchy. A photo may belong to many departments/subcategories. */
import { useState } from 'react';
import { useAppData } from '../state/AppData';
import { cx } from './components';
import { Icon } from './Icons';

export function DepartmentPicker({ value, onChange }: { value: string[]; onChange(v: string[]): void }) {
  const { topDepartments, subDepartments } = useAppData();
  const [open, setOpen] = useState<string | null>(null);
  const sel = new Set(value);
  const toggle = (id: string) => {
    const n = new Set(sel);
    if (n.has(id)) n.delete(id); else n.add(id);
    onChange([...n]);
  };
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {topDepartments.map((d) => {
        const subs = subDepartments(d.id);
        const subSel = subs.filter((s) => sel.has(s.id)).length;
        return (
          <div key={d.id} className={cx('rounded-md border', sel.has(d.id) || subSel ? 'border-gold/60' : 'border-line')}>
            <div className="flex items-center gap-2 px-2 py-1.5">
              <input type="checkbox" className="accent-[#D4AF37]" checked={sel.has(d.id)} onChange={() => toggle(d.id)} aria-label={d.name} />
              <span className="text-gold"><Icon name={d.icon ?? 'departments'} size={15} /></span>
              <button type="button" className="flex-1 text-left text-sm" onClick={() => setOpen(open === d.id ? null : d.id)}>
                {d.name}{subSel ? <span className="text-gold"> · {subSel}</span> : null}
              </button>
              {subs.length > 0 && <button type="button" className="text-xs text-muted" onClick={() => setOpen(open === d.id ? null : d.id)}>{open === d.id ? '▴' : '▾'}</button>}
            </div>
            {open === d.id && (
              <div className="flex flex-wrap gap-1 border-t border-line px-2 py-2">
                {subs.map((s) => (
                  <button key={s.id} type="button" onClick={() => toggle(s.id)}
                    className={cx('rounded-full border px-2 py-0.5 text-xs', sel.has(s.id) ? 'border-gold bg-gold/15 text-gold' : 'border-line text-muted hover:text-text')}>
                    {s.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
