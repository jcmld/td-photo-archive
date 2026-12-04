/**
 * Everything the UI needs from storage, behind one interface.
 *  - SupabaseBackend: the real, private, multi-device archive.
 *  - DemoBackend: in-browser only, starts EMPTY, lost on reload. Clearly labelled
 *    in the UI; lets you try the app with your own JPEGs before Supabase is set up.
 */
import type {
  AppSettings, AuditEntry, DashboardStats, Department, Equipment, EquipmentCategory, EventFamily, EventRecord,
  EventSpace, ImportBatch, ImportItem, Manufacturer, Photo, PhotoDetail, PhotoEquipmentLink, PhotoFilters,
  PhotoSort, Room, SearchPage, Venue, Workspace,
} from '../types';
import type { DuplicateSubject } from '../import/duplicates';

export interface Session { userId: string; email?: string | null }

export interface Backend {
  readonly mode: 'supabase' | 'demo';

  // auth
  getSession(): Promise<Session | null>;
  onAuthChange(cb: (s: Session | null) => void): () => void;
  signInWithPassword(email: string, password: string): Promise<void>;
  signUp(email: string, password: string): Promise<{ needsConfirmation: boolean }>;
  sendMagicLink(email: string): Promise<void>;
  signOut(): Promise<void>;

  // workspace
  ensureWorkspace(): Promise<Workspace>;
  getSettings(): Promise<AppSettings>;
  saveSettings(s: AppSettings): Promise<void>;
  dashboardStats(): Promise<DashboardStats>;
  recentlyViewed(limit: number): Promise<Photo[]>;
  recordView(photoId: string): Promise<void>;

  // events / venues
  listEvents(): Promise<EventRecord[]>;
  getEvent(id: string): Promise<EventRecord | null>;
  saveEvent(e: Partial<EventRecord>): Promise<EventRecord>;
  listEventFamilies(): Promise<EventFamily[]>;
  saveEventFamily(f: Partial<EventFamily>): Promise<EventFamily>;
  listEventSpaces(eventId?: string): Promise<EventSpace[]>;
  saveEventSpace(s: Partial<EventSpace>): Promise<EventSpace>;
  deleteEventSpace(id: string): Promise<void>;
  listVenues(): Promise<Venue[]>;
  saveVenue(v: Partial<Venue>): Promise<Venue>;
  listRooms(venueId?: string): Promise<Room[]>;
  saveRoom(r: Partial<Room>): Promise<Room>;
  deleteRoom(id: string): Promise<void>;

  // departments / equipment
  listDepartments(): Promise<Department[]>;
  saveDepartment(d: Partial<Department>): Promise<Department>;
  listManufacturers(): Promise<Manufacturer[]>;
  saveManufacturer(m: Partial<Manufacturer>): Promise<Manufacturer>;
  listEquipmentCategories(): Promise<EquipmentCategory[]>;
  saveEquipmentCategory(c: Partial<EquipmentCategory>): Promise<EquipmentCategory>;
  listEquipment(): Promise<Equipment[]>;
  saveEquipment(e: Partial<Equipment>): Promise<Equipment>;

  // photos
  searchPhotos(query: string, filters: PhotoFilters, sort: PhotoSort, limit: number, offset: number): Promise<SearchPage>;
  getPhotoDetail(id: string): Promise<PhotoDetail | null>;
  updatePhoto(id: string, patch: Partial<Photo>): Promise<Photo>;
  bulkUpdatePhotos(ids: string[], patch: Partial<Photo>): Promise<void>;
  setArchiveStatus(ids: string[], status: Photo['archive_status']): Promise<void>;
  setPhotoDepartments(photoId: string, departmentIds: string[]): Promise<void>;
  addPhotoDepartments(photoIds: string[], departmentIds: string[], source?: 'user' | 'import'): Promise<void>;
  /** removes the given departments (and, for a top-level department, its subcategories) from the photos */
  removePhotoDepartments(photoIds: string[], departmentIds: string[]): Promise<void>;
  /** department ids per photo, for thumbnails and the selection bar */
  departmentLinksFor(photoIds: string[]): Promise<Record<string, string[]>>;
  /** ids of every photo matching a search/filter (for "select all matching"), up to max */
  listPhotoIds(query: string, filters: PhotoFilters, max: number): Promise<string[]>;
  verifyPhoto(photoId: string): Promise<void>;
  savePhotoEquipment(link: Partial<PhotoEquipmentLink> & { photo_id: string }): Promise<PhotoEquipmentLink>;
  deletePhotoEquipment(id: string): Promise<void>;
  photosForEquipment(equipmentId: string, limit: number): Promise<Photo[]>;
  auditFor(table: string, recordId: string): Promise<AuditEntry[]>;
  exportMetadata(filters: PhotoFilters): Promise<Photo[]>;

  // images
  imageUrls(paths: string[]): Promise<Record<string, string>>;
  downloadImage(path: string): Promise<Blob>;

  // import
  findDuplicateCandidates(q: { checksums: string[]; sourceIds: string[]; filenames: string[] }): Promise<DuplicateSubject[]>;
  createImportBatch(b: Partial<ImportBatch>, items: Pick<ImportItem, 'relative_path' | 'original_filename' | 'checksum_sha256' | 'file_size' | 'planned_photo_id'>[]): Promise<ImportBatch>;
  listImportBatches(): Promise<ImportBatch[]>;
  listImportItems(batchId: string): Promise<ImportItem[]>;
  updateImportItem(id: string, patch: Partial<ImportItem>): Promise<void>;
  updateImportBatch(id: string, patch: Partial<ImportBatch>): Promise<void>;
  uploadImage(path: string, data: Blob): Promise<void>;
  insertPhoto(p: Partial<Photo> & { id: string }): Promise<Photo>;
  recordPhotoRevision(photoId: string, fields: Partial<Photo>, reason: string): Promise<Photo>;

  workspaceId(): string;
}
