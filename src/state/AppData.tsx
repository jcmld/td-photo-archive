/**
 * Small reference tables (events, venues, departments, equipment...) loaded once
 * and shared. Photos are NEVER loaded here — they are always paged from the server.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { backend } from '../lib/backend';
import type {
  AppSettings, Department, Equipment, EquipmentCategory, EventFamily, EventRecord, EventSpace, Manufacturer, Room, Venue, Workspace,
} from '../lib/types';
import { DEFAULT_SETTINGS } from '../lib/types';

export interface AppDataValue {
  workspace: Workspace;
  settings: AppSettings;
  events: EventRecord[];
  families: EventFamily[];
  spaces: EventSpace[];
  venues: Venue[];
  rooms: Room[];
  departments: Department[];
  manufacturers: Manufacturer[];
  categories: EquipmentCategory[];
  equipment: Equipment[];
  refresh(): Promise<void>;
  setSettings(s: AppSettings): Promise<void>;
  deptName(id?: string | null): string;
  topDepartments: Department[];
  subDepartments(parentId: string): Department[];
}

const Ctx = createContext<AppDataValue | null>(null);

export function AppDataProvider({ workspace, children }: { workspace: Workspace; children: ReactNode }) {
  const [state, setState] = useState<Omit<AppDataValue, 'workspace' | 'refresh' | 'setSettings' | 'deptName' | 'topDepartments' | 'subDepartments'> | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [settings, events, families, spaces, venues, rooms, departments, manufacturers, categories, equipment] = await Promise.all([
        backend.getSettings(), backend.listEvents(), backend.listEventFamilies(), backend.listEventSpaces(), backend.listVenues(),
        backend.listRooms(), backend.listDepartments(), backend.listManufacturers(), backend.listEquipmentCategories(), backend.listEquipment(),
      ]);
      setState({ settings: settings ?? DEFAULT_SETTINGS, events, families, spaces, venues, rooms, departments, manufacturers, categories, equipment });
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const value = useMemo<AppDataValue | null>(() => {
    if (!state) return null;
    const byId = new Map(state.departments.map((d) => [d.id, d]));
    // Departments and subcategories are always shown in alphabetical order.
    const az = (a: Department, b: Department) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
    const active = state.departments.filter((d) => !d.archived_at).sort(az);
    return {
      ...state,
      workspace,
      refresh,
      setSettings: async (s) => { await backend.saveSettings(s); setState((st) => (st ? { ...st, settings: s } : st)); },
      deptName: (id) => {
        const d = id ? byId.get(id) : undefined;
        if (!d) return '';
        const p = d.parent_id ? byId.get(d.parent_id) : undefined;
        return p ? `${p.name} › ${d.name}` : d.name;
      },
      topDepartments: active.filter((d) => !d.parent_id),
      subDepartments: (pid) => active.filter((d) => d.parent_id === pid),
    };
  }, [state, workspace, refresh]);

  if (error && !state) {
    return (
      <div className="p-8 text-center">
        <p className="text-red-300">Could not load the archive: {error}</p>
        <button className="mt-4 rounded border border-line px-4 py-2" onClick={() => void refresh()}>Try again</button>
      </div>
    );
  }
  if (!value) return <div className="p-10 text-center text-muted">Loading archive…</div>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAppData(): AppDataValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAppData outside provider');
  return v;
}
