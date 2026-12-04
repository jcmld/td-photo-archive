import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Backend, Session } from './Backend';
import type {
  AppSettings, AuditEntry, DashboardStats, Department, Equipment, EquipmentCategory, EventFamily, EventRecord,
  EventSpace, ImportBatch, ImportItem, Manufacturer, Photo, PhotoDetail, PhotoEquipmentLink, PhotoFilters,
  PhotoSort, Room, SearchPage, Venue, Workspace,
} from '../types';
import { DEFAULT_SETTINGS } from '../types';
import type { DuplicateSubject } from '../import/duplicates';

export const BUCKET = 'photo-archive';
const SIGNED_URL_SECONDS = 60 * 60;

function check<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

/** Removes keys the database computes or that must not be written from the client. */
function writable<T extends Record<string, any>>(row: T, drop: string[] = []): Partial<T> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(row)) {
    if (v === undefined) continue;
    if (['created_at', 'updated_at', ...drop].includes(k)) continue;
    out[k] = v;
  }
  return out as Partial<T>;
}

export class SupabaseBackend implements Backend {
  readonly mode = 'supabase' as const;
  private sb: SupabaseClient;
  private ws: string | null = null;
  private urlCache = new Map<string, { url: string; expires: number }>();

  constructor(url: string, anonKey: string) {
    this.sb = createClient(url, anonKey, { auth: { persistSession: true, autoRefreshToken: true } });
  }

  workspaceId(): string {
    if (!this.ws) throw new Error('Workspace not loaded yet');
    return this.ws;
  }

  // ---------------------------------------------------------------- auth
  async getSession(): Promise<Session | null> {
    const { data } = await this.sb.auth.getSession();
    const u = data.session?.user;
    return u ? { userId: u.id, email: u.email } : null;
  }
  onAuthChange(cb: (s: Session | null) => void) {
    const { data } = this.sb.auth.onAuthStateChange((_e, s) => cb(s?.user ? { userId: s.user.id, email: s.user.email } : null));
    return () => data.subscription.unsubscribe();
  }
  async signInWithPassword(email: string, password: string) {
    const { error } = await this.sb.auth.signInWithPassword({ email, password });
    if (error) throw new Error(error.message);
  }
  async signUp(email: string, password: string) {
    const { data, error } = await this.sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
    if (error) throw new Error(error.message);
    return { needsConfirmation: !data.session };
  }
  async sendMagicLink(email: string) {
    const { error } = await this.sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname, shouldCreateUser: false } });
    if (error) throw new Error(error.message);
  }
  async signOut() {
    this.ws = null;
    this.urlCache.clear();
    await this.sb.auth.signOut();
  }

  // ---------------------------------------------------------------- workspace
  async ensureWorkspace(): Promise<Workspace> {
    const id = check(await this.sb.rpc('bootstrap_workspace', { p_name: 'My Production Archive' })) as string;
    this.ws = id;
    const ws = check(await this.sb.from('workspaces').select('id,name').eq('id', id).single());
    return ws as Workspace;
  }
  async getSettings(): Promise<AppSettings> {
    const row = check(await this.sb.from('app_settings').select('settings').eq('workspace_id', this.workspaceId()).maybeSingle()) as { settings: AppSettings } | null;
    return { ...DEFAULT_SETTINGS, ...(row?.settings ?? {}) };
  }
  async saveSettings(s: AppSettings) {
    check(await this.sb.from('app_settings').upsert({ workspace_id: this.workspaceId(), settings: s, updated_at: new Date().toISOString() }));
  }
  async dashboardStats(): Promise<DashboardStats> {
    return check(await this.sb.rpc('dashboard_stats', { p_workspace: this.workspaceId() })) as DashboardStats;
  }
  async recentlyViewed(limit: number): Promise<Photo[]> {
    const rows = check(await this.sb.from('photo_views').select('viewed_at, photos(*)').eq('workspace_id', this.workspaceId())
      .order('viewed_at', { ascending: false }).limit(limit)) as unknown as { photos: Photo }[];
    return rows.map((r) => r.photos).filter((p) => p && p.archive_status === 'active');
  }
  async recordView(photoId: string) {
    await this.sb.rpc('record_photo_view', { p_photo: photoId });
  }

  // ---------------------------------------------------------------- generic helpers
  private async list<T>(table: string, order = 'name', ascending = true, extra?: (q: any) => any): Promise<T[]> {
    let q = this.sb.from(table).select('*').eq('workspace_id', this.workspaceId()).order(order, { ascending });
    if (extra) q = extra(q);
    return check(await q) as T[];
  }
  private async save<T extends { id?: string }>(table: string, row: Partial<T>): Promise<T> {
    const body = writable({ ...row, workspace_id: this.workspaceId() } as Record<string, any>);
    if (row.id) {
      const { id, ...rest } = body;
      return check(await this.sb.from(table).update(rest).eq('id', row.id).select().single()) as T;
    }
    return check(await this.sb.from(table).insert(body).select().single()) as T;
  }

  listEvents() { return this.list<EventRecord>('events', 'start_date', false, (q) => q.neq('archive_status', 'deleted')); }
  async getEvent(id: string) {
    return check(await this.sb.from('events').select('*').eq('id', id).maybeSingle()) as EventRecord | null;
  }
  saveEvent(e: Partial<EventRecord>) { return this.save<EventRecord>('events', e); }
  listEventFamilies() { return this.list<EventFamily>('event_families'); }
  saveEventFamily(f: Partial<EventFamily>) { return this.save<EventFamily>('event_families', f); }
  listEventSpaces(eventId?: string) {
    return this.list<EventSpace>('event_spaces', 'sort_order', true, (q) => (eventId ? q.eq('event_id', eventId) : q));
  }
  saveEventSpace(s: Partial<EventSpace>) { return this.save<EventSpace>('event_spaces', s); }
  async deleteEventSpace(id: string) { check(await this.sb.from('event_spaces').delete().eq('id', id)); }
  listVenues() { return this.list<Venue>('venues', 'name', true, (q) => q.is('archived_at', null)); }
  saveVenue(v: Partial<Venue>) { return this.save<Venue>('venues', v); }
  listRooms(venueId?: string) { return this.list<Room>('rooms', 'name', true, (q) => (venueId ? q.eq('venue_id', venueId) : q)); }
  saveRoom(r: Partial<Room>) { return this.save<Room>('rooms', r); }
  async deleteRoom(id: string) { check(await this.sb.from('rooms').delete().eq('id', id)); }

  listDepartments() { return this.list<Department>('departments', 'sort_order'); }
  saveDepartment(d: Partial<Department>) { return this.save<Department>('departments', d); }
  listManufacturers() { return this.list<Manufacturer>('manufacturers'); }
  saveManufacturer(m: Partial<Manufacturer>) { return this.save<Manufacturer>('manufacturers', m); }
  listEquipmentCategories() { return this.list<EquipmentCategory>('equipment_categories'); }
  saveEquipmentCategory(c: Partial<EquipmentCategory>) { return this.save<EquipmentCategory>('equipment_categories', c); }
  listEquipment() { return this.list<Equipment>('equipment', 'model', true, (q) => q.is('archived_at', null)); }
  saveEquipment(e: Partial<Equipment>) { return this.save<Equipment>('equipment', e); }

  // ---------------------------------------------------------------- photos
  async searchPhotos(query: string, filters: PhotoFilters, sort: PhotoSort, limit: number, offset: number): Promise<SearchPage> {
    const rows = check(await this.sb.rpc('search_photos', {
      p_workspace: this.workspaceId(), p_query: query || null, p_filters: stripEmpty(filters), p_sort: sort, p_limit: limit, p_offset: offset,
    })) as { photo: Photo; match_reasons: string[]; score: number; total_count: number }[];
    return { hits: rows.map((r) => ({ photo: r.photo, match_reasons: r.match_reasons ?? [], score: Number(r.score) })), total: rows[0] ? Number(rows[0].total_count) : 0 };
  }

  async getPhotoDetail(id: string): Promise<PhotoDetail | null> {
    const photo = check(await this.sb.from('photos').select('*').eq('id', id).maybeSingle()) as Photo | null;
    if (!photo) return null;
    const [departments, equipment, revisions, history] = await Promise.all([
      this.sb.from('photo_department_associations').select('*').eq('photo_id', id),
      this.sb.from('photo_equipment_associations').select('*').eq('photo_id', id).order('created_at'),
      this.sb.from('photo_revisions').select('*').eq('photo_id', id).order('revision', { ascending: false }),
      this.sb.from('audit_logs').select('id,table_name,action,created_at,old_data,new_data')
        .or(`record_id.eq.${id},record_id.like."${id}:*"`).order('created_at', { ascending: false }).limit(50),
    ]);
    // equipment links' history is keyed by link id; fetch it too
    const eq = check(equipment) as PhotoEquipmentLink[];
    let eqHistory: AuditEntry[] = [];
    if (eq.length) {
      eqHistory = check(await this.sb.from('audit_logs').select('id,table_name,action,created_at,old_data,new_data')
        .eq('table_name', 'photo_equipment_associations').in('record_id', eq.map((e) => e.id)).limit(50)) as AuditEntry[];
    }
    const hist = [...(check(history) as AuditEntry[]), ...eqHistory].sort((a, b) => b.created_at.localeCompare(a.created_at));
    return { photo, departments: check(departments) as any, equipment: eq, revisions: check(revisions) as any, history: hist };
  }

  async updatePhoto(id: string, patch: Partial<Photo>) {
    const body = writable(patch as Record<string, any>, ['id', 'workspace_id', 'checksum_sha256', 'capture_at', 'image_revision']);
    return check(await this.sb.from('photos').update(body).eq('id', id).select().single()) as Photo;
  }
  async bulkUpdatePhotos(ids: string[], patch: Partial<Photo>) {
    const body = writable(patch as Record<string, any>, ['id', 'workspace_id', 'checksum_sha256', 'capture_at', 'image_revision']);
    for (const chunk of chunks(ids, 200)) check(await this.sb.from('photos').update(body).in('id', chunk));
  }
  async setArchiveStatus(ids: string[], status: Photo['archive_status']) {
    check(await this.sb.rpc('set_photo_archive_status', { p_photo_ids: ids, p_status: status }));
  }
  async setPhotoDepartments(photoId: string, departmentIds: string[]) {
    const current = check(await this.sb.from('photo_department_associations').select('department_id').eq('photo_id', photoId)) as { department_id: string }[];
    const cur = new Set(current.map((c) => c.department_id));
    const want = new Set(departmentIds);
    const remove = [...cur].filter((d) => !want.has(d));
    const add = [...want].filter((d) => !cur.has(d));
    if (remove.length) check(await this.sb.from('photo_department_associations').delete().eq('photo_id', photoId).in('department_id', remove));
    if (add.length) check(await this.sb.from('photo_department_associations').insert(add.map((department_id) => ({
      photo_id: photoId, department_id, workspace_id: this.workspaceId(), source: 'user', verification_status: 'verified' }))));
  }
  async addPhotoDepartments(photoIds: string[], departmentIds: string[], source: 'user' | 'import' = 'user') {
    const rows = photoIds.flatMap((photo_id) => departmentIds.map((department_id) => ({
      photo_id, department_id, workspace_id: this.workspaceId(), source,
      verification_status: source === 'user' ? 'verified' : 'unverified' })));
    for (const chunk of chunks(rows, 500)) {
      check(await this.sb.from('photo_department_associations').upsert(chunk, { onConflict: 'photo_id,department_id', ignoreDuplicates: true }));
    }
  }
  async removePhotoDepartments(photoIds: string[], departmentIds: string[]) {
    const all = await this.listDepartments();
    const ids = new Set(departmentIds);
    all.forEach((d) => { if (d.parent_id && ids.has(d.parent_id)) ids.add(d.id); });
    for (const chunk of chunks(photoIds, 200)) {
      check(await this.sb.from('photo_department_associations').delete().in('photo_id', chunk).in('department_id', [...ids]));
    }
  }
  async departmentLinksFor(photoIds: string[]) {
    const out: Record<string, string[]> = {};
    for (const chunk of chunks(photoIds, 200)) {
      const rows = check(await this.sb.from('photo_department_associations').select('photo_id,department_id,verification_status')
        .in('photo_id', chunk).neq('verification_status', 'rejected')) as { photo_id: string; department_id: string }[];
      for (const r of rows) (out[r.photo_id] ??= []).push(r.department_id);
    }
    return out;
  }
  async listPhotoIds(query: string, filters: PhotoFilters, max: number) {
    const ids: string[] = [];
    for (let offset = 0; offset < max; offset += 500) {
      const page = await this.searchPhotos(query, filters, 'capture_desc', Math.min(500, max - offset), offset);
      ids.push(...page.hits.map((h) => h.photo.id));
      if (page.hits.length < 500) break;
    }
    return ids;
  }
  async verifyPhoto(photoId: string) {
    check(await this.sb.from('photo_department_associations').update({ verification_status: 'verified', source: 'user' }).eq('photo_id', photoId).neq('verification_status', 'rejected'));
    check(await this.sb.from('photo_equipment_associations').update({ verification_status: 'verified' }).eq('photo_id', photoId).neq('verification_status', 'rejected'));
    check(await this.sb.from('photos').update({ verification_status: 'verified' }).eq('id', photoId));
  }
  async savePhotoEquipment(link: Partial<PhotoEquipmentLink> & { photo_id: string }) {
    return this.save<PhotoEquipmentLink>('photo_equipment_associations', { source: 'user', verification_status: 'verified', ...link } as any);
  }
  async deletePhotoEquipment(id: string) { check(await this.sb.from('photo_equipment_associations').delete().eq('id', id)); }
  async photosForEquipment(equipmentId: string, limit: number) {
    const page = await this.searchPhotos('', { equipment_id: equipmentId }, 'capture_desc', limit, 0);
    return page.hits.map((h) => h.photo);
  }
  async auditFor(table: string, recordId: string) {
    return check(await this.sb.from('audit_logs').select('id,table_name,action,created_at,old_data,new_data')
      .eq('table_name', table).eq('record_id', recordId).order('created_at', { ascending: false }).limit(100)) as AuditEntry[];
  }
  async exportMetadata(filters: PhotoFilters) {
    const out: Photo[] = [];
    for (let offset = 0; ; offset += 500) {
      const page = await this.searchPhotos('', filters, 'capture_asc', 500, offset);
      out.push(...page.hits.map((h) => h.photo));
      if (page.hits.length < 500) break;
    }
    return out;
  }

  // ---------------------------------------------------------------- images (private bucket, signed URLs)
  async imageUrls(paths: string[]) {
    const now = Date.now();
    const out: Record<string, string> = {};
    const missing: string[] = [];
    for (const p of paths) {
      const c = this.urlCache.get(p);
      if (c && c.expires > now + 60_000) out[p] = c.url;
      else missing.push(p);
    }
    for (const chunk of chunks(missing, 100)) {
      const { data, error } = await this.sb.storage.from(BUCKET).createSignedUrls(chunk, SIGNED_URL_SECONDS);
      if (error) throw new Error(error.message);
      for (const d of data ?? []) {
        if (d.signedUrl && d.path) {
          out[d.path] = d.signedUrl;
          this.urlCache.set(d.path, { url: d.signedUrl, expires: now + SIGNED_URL_SECONDS * 1000 });
        }
      }
    }
    return out;
  }
  async downloadImage(path: string) {
    const { data, error } = await this.sb.storage.from(BUCKET).download(path);
    if (error || !data) throw new Error(error?.message ?? 'Download failed');
    return data;
  }

  // ---------------------------------------------------------------- import
  async findDuplicateCandidates(q: { checksums: string[]; sourceIds: string[]; filenames: string[] }): Promise<DuplicateSubject[]> {
    const cols = 'id,checksum_sha256,lr_source_id,lr_instance_id,original_filename,capture_at_raw,width,height,perceptual_hash';
    const rows: any[] = [];
    const ws = this.workspaceId();
    for (const c of chunks(q.checksums, 200)) rows.push(...check(await this.sb.from('photos').select(cols).eq('workspace_id', ws).in('checksum_sha256', c)) as any[]);
    for (const c of chunks(q.sourceIds.filter(Boolean), 200)) rows.push(...check(await this.sb.from('photos').select(cols).eq('workspace_id', ws).in('lr_source_id', c)) as any[]);
    for (const c of chunks(q.filenames.filter(Boolean), 200)) rows.push(...check(await this.sb.from('photos').select(cols).eq('workspace_id', ws).in('original_filename', c)) as any[]);
    const seen = new Map<string, DuplicateSubject>();
    for (const r of rows) seen.set(r.id, {
      id: r.id, checksum: r.checksum_sha256, lrSourceId: r.lr_source_id, lrInstanceId: r.lr_instance_id,
      originalFilename: r.original_filename, captureRaw: r.capture_at_raw, width: r.width, height: r.height, phash: r.perceptual_hash,
    });
    return [...seen.values()];
  }
  async createImportBatch(b: Partial<ImportBatch>, items: Pick<ImportItem, 'relative_path' | 'original_filename' | 'checksum_sha256' | 'file_size' | 'planned_photo_id'>[]) {
    const batch = await this.save<ImportBatch>('import_batches', { ...b, total_items: items.length, status: 'running' });
    for (const chunk of chunks(items, 500)) {
      check(await this.sb.from('import_items').insert(chunk.map((i) => ({ ...i, batch_id: batch.id, workspace_id: this.workspaceId() }))));
    }
    return batch;
  }
  listImportBatches() { return this.list<ImportBatch>('import_batches', 'created_at', false, (q) => q.limit(50)); }
  async listImportItems(batchId: string) {
    const out: ImportItem[] = [];
    for (let from = 0; ; from += 1000) {
      const rows = check(await this.sb.from('import_items').select('*').eq('batch_id', batchId).order('relative_path').range(from, from + 999)) as ImportItem[];
      out.push(...rows);
      if (rows.length < 1000) break;
    }
    return out;
  }
  async updateImportItem(id: string, patch: Partial<ImportItem>) { check(await this.sb.from('import_items').update(patch).eq('id', id)); }
  async updateImportBatch(id: string, patch: Partial<ImportBatch>) { check(await this.sb.from('import_batches').update(patch).eq('id', id)); }
  async uploadImage(path: string, data: Blob) {
    const { error } = await this.sb.storage.from(BUCKET).upload(path, data, { upsert: true, contentType: 'image/jpeg', cacheControl: '31536000' });
    if (error) throw new Error(error.message);
  }
  async insertPhoto(p: Partial<Photo> & { id: string }) {
    return check(await this.sb.from('photos').insert(writable({ ...p, workspace_id: this.workspaceId() } as any)).select().single()) as Photo;
  }
  async recordPhotoRevision(photoId: string, fields: Partial<Photo>, reason: string) {
    return check(await this.sb.rpc('record_photo_revision', { p_photo: photoId, p_new: fields, p_reason: reason })) as Photo;
  }
}

function chunks<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

export function stripEmpty(f: PhotoFilters): Record<string, unknown> {
  return Object.fromEntries(Object.entries(f).filter(([, v]) =>
    v !== undefined && v !== null && v !== '' && v !== false && !(Array.isArray(v) && v.length === 0)));
}
