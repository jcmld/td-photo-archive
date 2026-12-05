// Shared data types. Mirrors supabase/migrations (see docs/DATABASE_SCHEMA.md).

export type Confidentiality = 'standard' | 'internal' | 'restricted' | 'local_only';
export type VerificationStatus = 'unverified' | 'ai_suggested' | 'needs_review' | 'verified' | 'rejected';
export type ArchiveStatus = 'active' | 'archived' | 'deleted';
export type ClassificationSource = 'user' | 'ai' | 'import' | 'rule';

export const PRODUCTION_PHASES = [
  ['site_survey', 'Site survey'], ['preproduction', 'Preproduction'], ['load_in', 'Load-in'], ['rigging', 'Rigging'],
  ['installation', 'Installation'], ['system_testing', 'System testing'], ['programming', 'Programming'],
  ['rehearsals', 'Rehearsals'], ['show_days', 'Show days'], ['strike', 'Strike'], ['load_out', 'Load-out'],
  ['postproduction', 'Postproduction'],
] as const;
export type ProductionPhase = (typeof PRODUCTION_PHASES)[number][0];
export const phaseLabel = (p?: string | null) => PRODUCTION_PHASES.find(([k]) => k === p)?.[1] ?? '';

export const SPACE_TYPES = [
  ['general_session', 'General Session'], ['breakout', 'Breakout room'], ['exhibition_hall', 'Exhibition hall'],
  ['special_event', 'Special event'], ['registration', 'Registration'], ['backstage', 'Backstage'],
  ['production_office', 'Production office'], ['exterior', 'Exterior'], ['custom', 'Custom'],
] as const;

export const CONFIDENTIALITY_LEVELS: [Confidentiality, string, string][] = [
  ['standard', 'Standard', 'Private to your workspace.'],
  ['internal', 'Internal Use Only', 'Private; excluded from exports unless authorised.'],
  ['restricted', 'Restricted', 'External AI processing disabled unless explicitly authorised.'],
  ['local_only', 'Local Only', 'Never uploaded to cloud storage. Requires the desktop companion (Phase 4) — not available yet.'],
];

export interface Workspace { id: string; name: string }

export interface Venue {
  id: string; workspace_id: string; name: string; venue_type: string;
  address?: string | null; city?: string | null; state?: string | null; country?: string | null;
  loading_docks?: string | null; rigging_infrastructure?: string | null; power_locations?: string | null;
  foh_locations?: string | null; ceiling_conditions?: string | null; access_restrictions?: string | null;
  technical_notes?: string | null; archived_at?: string | null;
}

export interface Room {
  id: string; workspace_id: string; venue_id: string; name: string; room_type: string;
  verified_dimensions?: string | null; technical_notes?: string | null;
}

export interface EventFamily { id: string; workspace_id: string; name: string; client?: string | null }

export interface EventRecord {
  id: string; workspace_id: string; event_code?: string | null; name: string;
  event_family_id?: string | null; edition_year?: number | null; client?: string | null;
  production_company?: string | null; show_number?: string | null; event_type?: string | null;
  venue_id?: string | null; city?: string | null; state?: string | null; country?: string | null;
  start_date?: string | null; end_date?: string | null; technical_director?: string | null;
  production_manager?: string | null; description?: string | null; confidentiality: Confidentiality;
  cover_photo_id?: string | null; production_notes?: string | null; lessons_learned?: string | null;
  related_documents?: { label: string; url: string }[]; related_td_project_ids?: string[];
  archive_status: ArchiveStatus; created_at?: string;
}

export interface EventSpace {
  id: string; workspace_id: string; event_id: string; space_type: string; name: string;
  room_id?: string | null; sort_order: number;
}

export interface Department {
  id: string; workspace_id: string; parent_id: string | null; name: string; slug: string;
  icon?: string | null; sort_order: number; is_system: boolean; archived_at?: string | null;
}

export interface Manufacturer { id: string; workspace_id: string; name: string; aliases: string[]; website?: string | null }
export interface EquipmentCategory { id: string; workspace_id: string; department_id?: string | null; name: string }

export interface Equipment {
  id: string; workspace_id: string; department_id?: string | null; category_id?: string | null;
  manufacturer_id?: string | null; model: string; aliases: string[];
  specifications: Record<string, string>; specification_source?: string | null;
  verification_status: VerificationStatus; documentation_url?: string | null;
  representative_photo_id?: string | null; configuration_examples?: string | null;
  technical_notes?: string | null; archived_at?: string | null;
}

export interface Photo {
  id: string; workspace_id: string;
  source_catalog_id?: string | null; lr_source_id?: string | null; lr_instance_id?: string | null;
  original_filename: string; exported_filename: string; relative_path?: string | null;
  checksum_sha256: string; perceptual_hash?: string | null;
  capture_at?: string | null; capture_at_raw?: string | null; capture_at_corrected?: string | null;
  imported_at: string; last_synced_at?: string | null; import_batch_id?: string | null;
  event_id?: string | null; venue_id?: string | null; room_id?: string | null; event_space_id?: string | null;
  production_phase?: ProductionPhase | null;
  exif_camera_make?: string | null; exif_camera_model?: string | null; exif_lens_model?: string | null;
  exif_focal_length_mm?: number | null; exif_aperture?: number | null; exif_exposure_time?: string | null; exif_iso?: number | null;
  metadata: Record<string, any>;
  lr_keywords: string[]; lr_rating?: number | null; lr_label?: string | null; lr_title?: string | null; lr_caption?: string | null;
  ai_description?: string | null; user_notes?: string | null; classification_confidence?: number | null;
  verification_status: VerificationStatus; is_favorite: boolean; confidentiality?: Confidentiality | null;
  ai_processing_allowed: boolean;
  width?: number | null; height?: number | null; file_size?: number | null;
  storage_path?: string | null; thumbnail_path?: string | null; thumbnail_size?: number | null;
  image_revision: number; had_gps: boolean; gps_retained: boolean;
  archive_status: ArchiveStatus; archived_at?: string | null; created_at?: string; updated_at?: string;
}

export interface PhotoDepartmentLink {
  photo_id: string; department_id: string; source: ClassificationSource;
  confidence?: number | null; verification_status: VerificationStatus;
}

export interface PhotoEquipmentLink {
  id: string; photo_id: string; equipment_id?: string | null; category_id?: string | null;
  manufacturer_text?: string | null; model_text?: string | null; configuration?: string | null;
  quantity?: number | null; evidence?: string | null; source: ClassificationSource;
  confidence?: number | null; verification_status: VerificationStatus;
}

export interface PhotoRevision {
  id: string; photo_id: string; revision: number; checksum_sha256: string; exported_filename?: string | null;
  width?: number | null; height?: number | null; file_size?: number | null; reason?: string | null; created_at: string;
}

export interface PhotoDetail {
  photo: Photo;
  departments: PhotoDepartmentLink[];
  equipment: PhotoEquipmentLink[];
  revisions: PhotoRevision[];
  history: AuditEntry[];
}

export interface AuditEntry { id: number | string; table_name: string; action: string; created_at: string; old_data?: any; new_data?: any }

export interface PhotoFilters {
  event_ids?: string[]; event_family_id?: string; client?: string; venue_id?: string; room_id?: string;
  event_space_id?: string; department_ids?: string[]; department_no_sub?: string; equipment_id?: string; manufacturer?: string; model?: string;
  phases?: string[]; rating_min?: number; verification?: VerificationStatus[]; favorites?: boolean;
  confidentiality?: Confidentiality[]; date_from?: string; date_to?: string; unclassified?: boolean;
  archive_status?: ArchiveStatus;
}

export type PhotoSort = 'capture_desc' | 'capture_asc' | 'imported_desc' | 'filename' | 'relevance';

export interface SearchHit { photo: Photo; match_reasons: string[]; score: number }
export interface SearchPage { hits: SearchHit[]; total: number }

export interface DashboardStats {
  total_photos: number; total_events: number; total_venues: number; total_equipment: number;
  total_departments: number; years: number[]; recently_imported_7d: number; unclassified: number;
  needs_verification: number; favorites: number; deleted_recoverable: number; storage_bytes: number;
  ai_jobs: Record<string, number>;
  department_counts: { id: string; name: string; icon: string | null; count: number }[];
}

export interface ImportBatch {
  id: string; workspace_id: string; name: string; source: string; event_id?: string | null;
  venue_id?: string | null; room_id?: string | null; event_space_id?: string | null;
  production_phase?: ProductionPhase | null; status: string; total_items: number;
  options: Record<string, any>; created_at: string; completed_at?: string | null;
}

export type ImportItemStatus = 'pending' | 'uploading' | 'uploaded' | 'duplicate' | 'updated' | 'needs_review' | 'failed' | 'skipped';

export interface ImportItem {
  id: string; batch_id: string; relative_path: string; original_filename: string;
  checksum_sha256?: string | null; file_size?: number | null; status: ImportItemStatus;
  duplicate_kind?: string | null; matched_photo_id?: string | null; photo_id?: string | null;
  planned_photo_id?: string | null; error?: string | null; attempts: number;
}

export interface AppSettings {
  export_profile: 'thumbnail' | 'standard_reference' | 'high_detail' | 'original';
  reference_long_edge: number; thumbnail_long_edge: number; jpeg_quality: number;
  retain_gps: boolean; ai_provider: string | null; ai_enabled: boolean;
}

export const EXPORT_PROFILES: { key: AppSettings['export_profile']; label: string; longEdge: number | null; purpose: string }[] = [
  { key: 'thumbnail', label: 'Thumbnail', longEdge: 400, purpose: 'Gallery browsing only' },
  { key: 'standard_reference', label: 'Standard Reference', longEdge: 2048, purpose: 'General documentation (default)' },
  { key: 'high_detail', label: 'High Detail', longEdge: 3840, purpose: 'Equipment labels, serials, wiring' },
  { key: 'original', label: 'Original Resolution JPEG', longEdge: null, purpose: 'Native dimensions of the export' },
];

export const DEFAULT_SETTINGS: AppSettings = {
  export_profile: 'standard_reference', reference_long_edge: 2048, thumbnail_long_edge: 400,
  jpeg_quality: 80, retain_gps: false, ai_provider: null, ai_enabled: false,
};
