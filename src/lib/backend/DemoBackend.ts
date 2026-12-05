/**
 * DEMONSTRATION ENVIRONMENT — in-memory only.
 * Starts empty (no fictional events). Everything disappears when the tab is closed
 * or reloaded. The UI shows a permanent "Demo mode" banner while this is active.
 */
import type { Backend, Session } from './Backend';
import type {
  AppSettings, AuditEntry, DashboardStats, Department, Equipment, EquipmentCategory, EventFamily, EventRecord,
  EventSpace, ImportBatch, ImportItem, Manufacturer, Photo, PhotoDepartmentLink, PhotoDetail, PhotoEquipmentLink,
  PhotoFilters, PhotoRevision, PhotoSort, Room, SearchPage, Venue, Workspace,
} from '../types';
import { DEFAULT_SETTINGS } from '../types';
import type { DuplicateSubject } from '../import/duplicates';
import { matchReasons, searchTerms } from '../search/terms';
import { DEFAULT_DEPARTMENTS } from '../departments';

const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();

export class DemoBackend implements Backend {
  readonly mode = 'demo' as const;
  private ws = 'demo-workspace';
  private session: Session | null = null;
  private listeners = new Set<(s: Session | null) => void>();
  private settings: AppSettings = { ...DEFAULT_SETTINGS };

  private events: EventRecord[] = [];
  private families: EventFamily[] = [];
  private spaces: EventSpace[] = [];
  private venues: Venue[] = [];
  private rooms: Room[] = [];
  private departments: Department[] = [];
  private manufacturers: Manufacturer[] = [];
  private categories: EquipmentCategory[] = [];
  private equipment: Equipment[] = [];
  private photos: Photo[] = [];
  private pda: (PhotoDepartmentLink & { updated_at?: string })[] = [];
  private pea: PhotoEquipmentLink[] = [];
  private revisions: PhotoRevision[] = [];
  private batches: ImportBatch[] = [];
  private items: ImportItem[] = [];
  private audit: AuditEntry[] = [];
  private views = new Map<string, string>();
  private blobs = new Map<string, Blob>();
  private urls = new Map<string, string>();

  constructor() {
    let order = 0;
    for (const d of DEFAULT_DEPARTMENTS) {
      const id = uid();
      order += 10;
      this.departments.push({ id, workspace_id: this.ws, parent_id: null, name: d.name, slug: slug(d.name), icon: d.icon, sort_order: order, is_system: true });
      d.subs.forEach((s, i) => this.departments.push({ id: uid(), workspace_id: this.ws, parent_id: id, name: s, slug: slug(s), sort_order: (i + 1) * 10, is_system: true }));
    }
  }

  workspaceId() { return this.ws; }
  private log(table: string, id: string, action: string, old_data?: unknown, new_data?: unknown) {
    this.audit.unshift({ id: uid(), table_name: table, action, created_at: now(), old_data, new_data, ...{ record_id: id } } as AuditEntry);
  }

  // auth — demo has a single local user
  async getSession() { return this.session; }
  onAuthChange(cb: (s: Session | null) => void) { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  private emit() { this.listeners.forEach((l) => l(this.session)); }
  async signInWithPassword(email: string) { this.session = { userId: 'demo-user', email }; this.emit(); }
  async signUp(email: string) { await this.signInWithPassword(email); return { needsConfirmation: false }; }
  async sendMagicLink(email: string) { await this.signInWithPassword(email); }
  async signOut() { this.session = null; this.emit(); }

  async ensureWorkspace(): Promise<Workspace> { return { id: this.ws, name: 'Demo archive (this browser only)' }; }
  async getSettings() { return { ...this.settings }; }
  async saveSettings(s: AppSettings) { this.settings = { ...s }; }

  private active() { return this.photos.filter((p) => p.archive_status === 'active'); }

  async dashboardStats(): Promise<DashboardStats> {
    const act = this.active();
    const years = [...new Set(act.map((p) => (p.capture_at_corrected ?? p.capture_at)?.slice(0, 4)).filter(Boolean).map(Number))].sort();
    const weekAgo = Date.now() - 7 * 864e5;
    const tops = this.departments.filter((d) => !d.parent_id && !d.archived_at);
    return {
      total_photos: act.length,
      total_events: this.events.filter((e) => e.archive_status === 'active').length,
      total_venues: this.venues.filter((v) => !v.archived_at).length,
      total_equipment: this.equipment.filter((e) => !e.archived_at).length,
      total_departments: tops.length,
      years,
      recently_imported_7d: act.filter((p) => Date.parse(p.imported_at) > weekAgo).length,
      unclassified: act.filter((p) => !this.pda.some((a) => a.photo_id === p.id)).length,
      needs_verification: act.filter((p) => p.verification_status === 'ai_suggested' || p.verification_status === 'needs_review').length,
      favorites: act.filter((p) => p.is_favorite).length,
      deleted_recoverable: this.photos.filter((p) => p.archive_status === 'deleted').length,
      storage_bytes: [...this.blobs.values()].reduce((s, b) => s + b.size, 0),
      ai_jobs: {},
      department_counts: tops.map((d) => {
        const ids = new Set([d.id, ...this.departments.filter((s) => s.parent_id === d.id).map((s) => s.id)]);
        const count = new Set(this.pda.filter((a) => ids.has(a.department_id) && act.some((p) => p.id === a.photo_id)).map((a) => a.photo_id)).size;
        return { id: d.id, name: d.name, icon: d.icon ?? null, count };
      }),
    };
  }
  async recentlyViewed(limit: number) {
    return [...this.views.entries()].sort((a, b) => b[1].localeCompare(a[1])).slice(0, limit)
      .map(([id]) => this.photos.find((p) => p.id === id && p.archive_status === 'active')).filter(Boolean) as Photo[];
  }
  async recordView(photoId: string) { this.views.set(photoId, now()); }

  private upsert<T extends { id: string }>(arr: T[], row: Partial<T>, table: string): T {
    if (row.id) {
      const i = arr.findIndex((x) => x.id === row.id);
      if (i >= 0) {
        const old = arr[i];
        arr[i] = { ...old, ...row, updated_at: now() } as T;
        this.log(table, row.id, 'update', old, arr[i]);
        return arr[i];
      }
    }
    const created = { workspace_id: this.ws, created_at: now(), ...row, id: row.id ?? uid() } as unknown as T;
    arr.push(created);
    this.log(table, created.id, 'insert', undefined, created);
    return created;
  }

  async listEvents() { return this.events.filter((e) => e.archive_status !== 'deleted').sort((a, b) => (b.start_date ?? '').localeCompare(a.start_date ?? '')); }
  async getEvent(id: string) { return this.events.find((e) => e.id === id) ?? null; }
  async saveEvent(e: Partial<EventRecord>) { return this.upsert(this.events, { confidentiality: 'standard', archive_status: 'active', ...e }, 'events'); }
  async listEventFamilies() { return [...this.families].sort((a, b) => a.name.localeCompare(b.name)); }
  async saveEventFamily(f: Partial<EventFamily>) { return this.upsert(this.families, f, 'event_families'); }
  async listEventSpaces(eventId?: string) { return this.spaces.filter((s) => !eventId || s.event_id === eventId).sort((a, b) => a.sort_order - b.sort_order); }
  async saveEventSpace(s: Partial<EventSpace>) { return this.upsert(this.spaces, { sort_order: 0, space_type: 'custom', ...s }, 'event_spaces'); }
  async deleteEventSpace(id: string) { this.spaces = this.spaces.filter((s) => s.id !== id); this.photos.forEach((p) => { if (p.event_space_id === id) p.event_space_id = null; }); }
  async listVenues() { return this.venues.filter((v) => !v.archived_at).sort((a, b) => a.name.localeCompare(b.name)); }
  async saveVenue(v: Partial<Venue>) { return this.upsert(this.venues, { venue_type: 'other', ...v }, 'venues'); }
  async listRooms(venueId?: string) { return this.rooms.filter((r) => !venueId || r.venue_id === venueId).sort((a, b) => a.name.localeCompare(b.name)); }
  async saveRoom(r: Partial<Room>) { return this.upsert(this.rooms, { room_type: 'other', ...r }, 'rooms'); }
  async deleteRoom(id: string) { this.rooms = this.rooms.filter((r) => r.id !== id); }

  async listDepartments() { return [...this.departments].sort((a, b) => a.sort_order - b.sort_order); }
  async saveDepartment(d: Partial<Department>) {
    const dup = this.departments.find((x) => x.id !== d.id && (x.parent_id ?? null) === (d.parent_id ?? null) && d.name && x.name.toLowerCase() === d.name.toLowerCase());
    if (dup) throw new Error(`"${d.name}" already exists here.`);
    return this.upsert(this.departments, { is_system: false, sort_order: 999, slug: slug(d.name ?? ''), parent_id: null, ...d }, 'departments');
  }
  async listManufacturers() { return [...this.manufacturers].sort((a, b) => a.name.localeCompare(b.name)); }
  async saveManufacturer(m: Partial<Manufacturer>) {
    const dup = this.manufacturers.find((x) => x.id !== m.id && m.name && x.name.toLowerCase() === m.name.toLowerCase());
    if (dup) return dup;
    return this.upsert(this.manufacturers, { aliases: [], ...m }, 'manufacturers');
  }
  async listEquipmentCategories() { return [...this.categories].sort((a, b) => a.name.localeCompare(b.name)); }
  async saveEquipmentCategory(c: Partial<EquipmentCategory>) {
    const dup = this.categories.find((x) => x.id !== c.id && c.name && x.name.toLowerCase() === c.name.toLowerCase());
    if (dup) return dup;
    return this.upsert(this.categories, c, 'equipment_categories');
  }
  async listEquipment() { return this.equipment.filter((e) => !e.archived_at).sort((a, b) => a.model.localeCompare(b.model)); }
  async saveEquipment(e: Partial<Equipment>) { return this.upsert(this.equipment, { aliases: [], specifications: {}, verification_status: 'unverified', ...e }, 'equipment'); }

  // ---------------------------------------------------------------- search (mirrors search_photos)
  private parts(p: Photo): Record<string, string> {
    const ev = this.events.find((e) => e.id === p.event_id);
    const fam = this.families.find((f) => f.id === ev?.event_family_id);
    const ven = this.venues.find((v) => v.id === p.venue_id);
    const room = this.rooms.find((r) => r.id === p.room_id);
    const space = this.spaces.find((s) => s.id === p.event_space_id);
    const depts = this.pda.filter((a) => a.photo_id === p.id && a.verification_status !== 'rejected').map((a) => {
      const d = this.departments.find((x) => x.id === a.department_id);
      const parent = this.departments.find((x) => x.id === d?.parent_id);
      return [parent?.name, d?.name].filter(Boolean).join(' ');
    });
    const eq = this.pea.filter((a) => a.photo_id === p.id && a.verification_status !== 'rejected').map((a) => {
      const e = this.equipment.find((x) => x.id === a.equipment_id);
      const m = this.manufacturers.find((x) => x.id === e?.manufacturer_id);
      const c = this.categories.find((x) => x.id === (a.category_id ?? e?.category_id));
      return [m?.name, ...(m?.aliases ?? []), e?.model, ...(e?.aliases ?? []), c?.name, a.manufacturer_text, a.model_text, a.configuration].filter(Boolean).join(' ');
    });
    const raw: Record<string, string | undefined | null> = {
      Filename: [p.original_filename, p.exported_filename, p.relative_path].filter(Boolean).join(' '),
      Title: p.lr_title, Keywords: p.lr_keywords.join(', '), Caption: p.lr_caption, Notes: p.user_notes,
      'AI description': p.ai_description,
      'Camera (EXIF)': [p.exif_camera_make, p.exif_camera_model, p.exif_lens_model].filter(Boolean).join(' '),
      Phase: p.production_phase?.replace(/_/g, ' '),
      Event: [ev?.name, ev?.client, ev?.show_number, ev?.event_code, ev?.event_type, fam?.name].filter(Boolean).join(' '),
      Venue: [ven?.name, ven?.city, ven?.state].filter(Boolean).join(' '),
      Room: [room?.name, space?.name].filter(Boolean).join(' '),
      Department: depts.join(', '), Equipment: eq.join(', '),
    };
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => v)) as Record<string, string>;
  }

  async searchPhotos(query: string, f: PhotoFilters, sort: PhotoSort, limit: number, offset: number): Promise<SearchPage> {
    const { required, soft } = searchTerms(query);
    const status = f.archive_status ?? 'active';
    const deptSet = f.department_ids?.length
      ? new Set(this.departments.filter((d) => f.department_ids!.includes(d.id) || (d.parent_id && f.department_ids!.includes(d.parent_id))).map((d) => d.id))
      : null;
    const at = (p: Photo) => p.capture_at_corrected ?? p.capture_at ?? '';
    let hits = this.photos.filter((p) => {
      const ev = this.events.find((e) => e.id === p.event_id);
      const conf = p.confidentiality ?? ev?.confidentiality ?? 'standard';
      if (p.archive_status !== status) return false;
      if (f.event_ids?.length && !f.event_ids.includes(p.event_id ?? '')) return false;
      if (f.event_family_id && ev?.event_family_id !== f.event_family_id) return false;
      if (f.client && (ev?.client ?? '').toLowerCase() !== f.client.toLowerCase()) return false;
      if (f.venue_id && p.venue_id !== f.venue_id) return false;
      if (f.room_id && p.room_id !== f.room_id) return false;
      if (f.event_space_id && p.event_space_id !== f.event_space_id) return false;
      if (f.phases?.length && !f.phases.includes(p.production_phase ?? '')) return false;
      if (f.rating_min !== undefined && (p.lr_rating ?? -99) < f.rating_min) return false;
      if (f.verification?.length && !f.verification.includes(p.verification_status)) return false;
      if (f.favorites && !p.is_favorite) return false;
      if (f.confidentiality?.length && !f.confidentiality.includes(conf)) return false;
      if (f.date_from && at(p) < f.date_from) return false;
      if (f.date_to && at(p).slice(0, 10) > f.date_to) return false;
      if (deptSet && !this.pda.some((a) => a.photo_id === p.id && deptSet.has(a.department_id) && a.verification_status !== 'rejected')) return false;
      if (f.unclassified && this.pda.some((a) => a.photo_id === p.id)) return false;
      if (f.department_no_sub) {
        const links = this.pda.filter((a) => a.photo_id === p.id && a.verification_status !== 'rejected');
        if (!links.some((a) => a.department_id === f.department_no_sub)) return false;
        if (links.some((a) => this.departments.find((d) => d.id === a.department_id)?.parent_id === f.department_no_sub)) return false;
      }
      if (f.equipment_id && !this.pea.some((a) => a.photo_id === p.id && a.equipment_id === f.equipment_id)) return false;
      if (f.manufacturer || f.model) {
        const ok = this.pea.some((a) => {
          if (a.photo_id !== p.id) return false;
          const e = this.equipment.find((x) => x.id === a.equipment_id);
          const m = this.manufacturers.find((x) => x.id === e?.manufacturer_id);
          const mOk = !f.manufacturer || [m?.name, a.manufacturer_text].some((v) => v?.toLowerCase().includes(f.manufacturer!.toLowerCase()));
          const moOk = !f.model || [e?.model, a.model_text].some((v) => v?.toLowerCase().includes(f.model!.toLowerCase()));
          return mOk && moOk;
        });
        if (!ok) return false;
      }
      return true;
    }).map((p) => {
      const parts = this.parts(p);
      const doc = Object.values(parts).join(' ').toLowerCase();
      if (required.some((t) => !doc.includes(t))) return null;
      const { reasons, score } = matchReasons(parts, [...required, ...soft]);
      return { photo: p, match_reasons: reasons, score: score + (p.verification_status === 'verified' ? 0.5 : 0) + (p.lr_rating ?? 0) * 0.1 };
    }).filter(Boolean) as SearchPage['hits'];

    const cmp: Record<PhotoSort, (a: SearchPage['hits'][0], b: SearchPage['hits'][0]) => number> = {
      relevance: (a, b) => b.score - a.score || byTime(at(a.photo), at(b.photo), -1),
      capture_desc: (a, b) => byTime(at(a.photo), at(b.photo), -1),
      capture_asc: (a, b) => byTime(at(a.photo), at(b.photo), 1),
      imported_desc: (a, b) => b.photo.imported_at.localeCompare(a.photo.imported_at),
      filename: (a, b) => a.photo.original_filename.localeCompare(b.photo.original_filename),
    };
    hits = hits.sort(cmp[sort]);
    return { hits: hits.slice(offset, offset + limit), total: hits.length };
  }

  async getPhotoDetail(id: string): Promise<PhotoDetail | null> {
    const photo = this.photos.find((p) => p.id === id);
    if (!photo) return null;
    const eqIds = new Set(this.pea.filter((a) => a.photo_id === id).map((a) => a.id));
    return {
      photo: { ...photo },
      departments: this.pda.filter((a) => a.photo_id === id),
      equipment: this.pea.filter((a) => a.photo_id === id),
      revisions: this.revisions.filter((r) => r.photo_id === id).sort((a, b) => b.revision - a.revision),
      history: this.audit.filter((a: any) => a.record_id === id || a.record_id?.startsWith(id + ':') || eqIds.has(a.record_id)),
    };
  }
  async updatePhoto(id: string, patch: Partial<Photo>) {
    const p = this.photos.find((x) => x.id === id);
    if (!p) throw new Error('Photo not found');
    const old = { ...p };
    const { capture_at, checksum_sha256, image_revision, ...rest } = patch;   // immutable from the UI
    void capture_at; void checksum_sha256; void image_revision;
    Object.assign(p, rest, { updated_at: now() });
    this.log('photos', id, 'update', old, { ...p });
    return { ...p };
  }
  async bulkUpdatePhotos(ids: string[], patch: Partial<Photo>) { for (const id of ids) await this.updatePhoto(id, patch); }
  async setArchiveStatus(ids: string[], status: Photo['archive_status']) {
    for (const id of ids) await this.updatePhoto(id, { archive_status: status, archived_at: status === 'active' ? null : now() });
  }
  async setPhotoDepartments(photoId: string, departmentIds: string[]) {
    const removed = this.pda.filter((a) => a.photo_id === photoId && !departmentIds.includes(a.department_id));
    removed.forEach((r) => this.log('photo_department_associations', `${photoId}:${r.department_id}`, 'delete', r));
    this.pda = this.pda.filter((a) => a.photo_id !== photoId || departmentIds.includes(a.department_id));
    await this.addPhotoDepartments([photoId], departmentIds, 'user');
  }
  async addPhotoDepartments(photoIds: string[], departmentIds: string[], source: 'user' | 'import' = 'user') {
    for (const photo_id of photoIds) for (const department_id of departmentIds) {
      if (this.pda.some((a) => a.photo_id === photo_id && a.department_id === department_id)) continue;
      const row = { photo_id, department_id, source, verification_status: source === 'user' ? 'verified' : 'unverified' } as PhotoDepartmentLink;
      this.pda.push(row);
      this.log('photo_department_associations', `${photo_id}:${department_id}`, 'insert', undefined, row);
    }
  }
  async removePhotoDepartments(photoIds: string[], departmentIds: string[]) {
    const ids = new Set(departmentIds);
    this.departments.forEach((d) => { if (d.parent_id && ids.has(d.parent_id)) ids.add(d.id); });
    const pids = new Set(photoIds);
    for (const r of this.pda.filter((a) => pids.has(a.photo_id) && ids.has(a.department_id))) {
      this.log('photo_department_associations', `${r.photo_id}:${r.department_id}`, 'delete', r);
    }
    this.pda = this.pda.filter((a) => !(pids.has(a.photo_id) && ids.has(a.department_id)));
  }
  async departmentLinksFor(photoIds: string[]) {
    const want = new Set(photoIds);
    const out: Record<string, string[]> = {};
    for (const a of this.pda) if (want.has(a.photo_id) && a.verification_status !== 'rejected') (out[a.photo_id] ??= []).push(a.department_id);
    return out;
  }
  async listPhotoIds(query: string, filters: PhotoFilters, max: number) {
    return (await this.searchPhotos(query, filters, 'capture_desc', max, 0)).hits.map((h) => h.photo.id);
  }
  async verifyPhoto(photoId: string) {
    this.pda.forEach((a) => { if (a.photo_id === photoId && a.verification_status !== 'rejected') { a.verification_status = 'verified'; a.source = 'user'; } });
    this.pea.forEach((a) => { if (a.photo_id === photoId && a.verification_status !== 'rejected') a.verification_status = 'verified'; });
    await this.updatePhoto(photoId, { verification_status: 'verified' });
  }
  async savePhotoEquipment(link: Partial<PhotoEquipmentLink> & { photo_id: string }) {
    return this.upsert(this.pea, { source: 'user', verification_status: 'verified', ...link }, 'photo_equipment_associations');
  }
  async deletePhotoEquipment(id: string) {
    const r = this.pea.find((a) => a.id === id);
    this.pea = this.pea.filter((a) => a.id !== id);
    this.log('photo_equipment_associations', id, 'delete', r);
  }
  async photosForEquipment(equipmentId: string, limit: number) {
    return (await this.searchPhotos('', { equipment_id: equipmentId }, 'capture_desc', limit, 0)).hits.map((h) => h.photo);
  }
  async auditFor(table: string, recordId: string) { return this.audit.filter((a: any) => a.table_name === table && a.record_id === recordId); }
  async exportMetadata(filters: PhotoFilters) { return (await this.searchPhotos('', filters, 'capture_asc', 1e9, 0)).hits.map((h) => h.photo); }

  // images
  async imageUrls(paths: string[]) {
    const out: Record<string, string> = {};
    for (const p of paths) {
      const b = this.blobs.get(p);
      if (!b) continue;
      if (!this.urls.has(p)) this.urls.set(p, URL.createObjectURL(b));
      out[p] = this.urls.get(p)!;
    }
    return out;
  }
  async downloadImage(path: string) {
    const b = this.blobs.get(path);
    if (!b) throw new Error('Image not found');
    return b;
  }

  // import
  async findDuplicateCandidates(q: { checksums: string[]; sourceIds: string[]; filenames: string[] }): Promise<DuplicateSubject[]> {
    const cs = new Set(q.checksums); const si = new Set(q.sourceIds); const fn = new Set(q.filenames.map((f) => f.toLowerCase()));
    return this.photos.filter((p) => cs.has(p.checksum_sha256) || (p.lr_source_id && si.has(p.lr_source_id)) || fn.has(p.original_filename.toLowerCase()))
      .map((p) => ({ id: p.id, checksum: p.checksum_sha256, lrSourceId: p.lr_source_id, lrInstanceId: p.lr_instance_id, originalFilename: p.original_filename,
                     captureRaw: p.capture_at_raw, width: p.width, height: p.height, phash: p.perceptual_hash }));
  }
  async createImportBatch(b: Partial<ImportBatch>, items: Pick<ImportItem, 'relative_path' | 'original_filename' | 'checksum_sha256' | 'file_size' | 'planned_photo_id'>[]) {
    const batch = this.upsert(this.batches, { source: 'files', status: 'running', options: {}, ...b, total_items: items.length }, 'import_batches');
    for (const i of items) this.items.push({ ...i, id: uid(), batch_id: batch.id, status: 'pending', attempts: 0 } as ImportItem);
    return batch;
  }
  async listImportBatches() { return [...this.batches].sort((a, b) => b.created_at.localeCompare(a.created_at)); }
  async listImportItems(batchId: string) { return this.items.filter((i) => i.batch_id === batchId).map((i) => ({ ...i })); }
  async updateImportItem(id: string, patch: Partial<ImportItem>) { const i = this.items.find((x) => x.id === id); if (i) Object.assign(i, patch); }
  async updateImportBatch(id: string, patch: Partial<ImportBatch>) { const b = this.batches.find((x) => x.id === id); if (b) Object.assign(b, patch); }
  async uploadImage(path: string, data: Blob) {
    const old = this.urls.get(path);
    if (old) { URL.revokeObjectURL(old); this.urls.delete(path); }
    this.blobs.set(path, data);
  }
  async insertPhoto(p: Partial<Photo> & { id: string }) {
    if (this.photos.some((x) => x.checksum_sha256 === p.checksum_sha256)) throw new Error('duplicate key value violates unique constraint "photos_checksum_uq"');
    const row: Photo = {
      workspace_id: this.ws, metadata: {}, lr_keywords: [], verification_status: 'unverified', is_favorite: false,
      ai_processing_allowed: true, image_revision: 1, had_gps: false, gps_retained: false, archive_status: 'active',
      imported_at: now(), created_at: now(), updated_at: now(), original_filename: '', exported_filename: '', checksum_sha256: '',
      ...p,
    } as Photo;
    this.photos.push(row);
    this.log('photos', row.id, 'insert', undefined, row);
    return { ...row };
  }
  async recordPhotoRevision(photoId: string, fields: Partial<Photo>, reason: string) {
    const p = this.photos.find((x) => x.id === photoId);
    if (!p) throw new Error('Photo not found');
    this.revisions.push({ id: uid(), photo_id: p.id, revision: p.image_revision, checksum_sha256: p.checksum_sha256, exported_filename: p.exported_filename,
                          width: p.width, height: p.height, file_size: p.file_size, reason, created_at: now() });
    const keep = { capture_at: p.capture_at, user_notes: p.user_notes, is_favorite: p.is_favorite };
    Object.assign(p, fields, keep, {
      lr_keywords: [...new Set([...p.lr_keywords, ...(fields.lr_keywords ?? [])])],
      metadata: { ...p.metadata, ...(fields.metadata ?? {}) },
      image_revision: p.image_revision + 1, last_synced_at: now(), updated_at: now(),
    });
    this.log('photos', p.id, 'update', undefined, { ...p });
    return { ...p };
  }
}

function slug(s: string) { return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }

/** Compare ISO timestamps by instant; photos without a capture time always sort last. */
function byTime(a: string, b: string, direction: 1 | -1): number {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return direction * (Date.parse(a) - Date.parse(b));
}
