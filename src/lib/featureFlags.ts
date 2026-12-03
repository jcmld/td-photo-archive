/**
 * Feature flags. Unfinished modules are shown in navigation as "Planned" and
 * cannot be opened, so nothing non-functional is presented as complete.
 * Turn a module on here only once it is actually built and tested.
 */
export interface ModuleDef {
  key: string;
  label: string;
  path: string;
  enabled: boolean;
  phase: number;
  icon: string;
}

export const MODULES: ModuleDef[] = [
  { key: 'dashboard', label: 'Dashboard', path: '/', enabled: true, phase: 1, icon: 'dashboard' },
  { key: 'events', label: 'Events', path: '/events', enabled: true, phase: 1, icon: 'events' },
  { key: 'library', label: 'Photo Library', path: '/library', enabled: true, phase: 1, icon: 'library' },
  { key: 'search', label: 'Search', path: '/search', enabled: true, phase: 1, icon: 'search' },
  { key: 'equipment', label: 'Equipment Library', path: '/equipment', enabled: true, phase: 1, icon: 'equipment' },
  { key: 'departments', label: 'Departments', path: '/departments', enabled: true, phase: 1, icon: 'departments' },
  { key: 'venues', label: 'Venues', path: '/venues', enabled: true, phase: 1, icon: 'venues' },
  { key: 'timeline', label: 'Event Timeline', path: '/timeline', enabled: false, phase: 3, icon: 'timeline' },
  { key: 'boards', label: 'Reference Boards', path: '/boards', enabled: false, phase: 3, icon: 'boards' },
  { key: 'compare', label: 'Compare', path: '/compare', enabled: false, phase: 3, icon: 'compare' },
  { key: 'import', label: 'Import', path: '/import', enabled: true, phase: 1, icon: 'import' },
  { key: 'review', label: 'Classification Review', path: '/review', enabled: false, phase: 2, icon: 'review' },
  { key: 'reports', label: 'Reports', path: '/reports', enabled: false, phase: 3, icon: 'reports' },
  { key: 'settings', label: 'Settings', path: '/settings', enabled: true, phase: 1, icon: 'settings' },
];

export const FEATURES = {
  aiClassification: false,      // Phase 2
  semanticSearch: false,        // Phase 2
  visualSimilarity: false,      // Phase 2
  locateInLightroom: false,     // Phase 4 — needs the Lightroom plug-in or local companion
  localOnlyStorage: false,      // Phase 4 — needs the desktop companion
  referenceBoards: false,       // Phase 3
  pdfReports: false,            // Phase 3
};
