import { useState } from 'react';
import { backend, enterDemoMode, leaveDemoMode, supabaseConfigured } from '../lib/backend';
import { FEATURES, MODULES } from '../lib/featureFlags';
import { APP_PHASE, APP_VERSION } from '../lib/version';
import type { AppSettings, Photo } from '../lib/types';
import { EXPORT_PROFILES, phaseLabel } from '../lib/types';
import { useAppData } from '../state/AppData';
import { Badge, Button, Card, Field, PageHeader, Select, useToast } from '../ui/components';

export function SettingsPage() {
  const app = useAppData();
  const toast = useToast();
  const [s, setS] = useState<AppSettings>(app.settings);
  const [exporting, setExporting] = useState(false);
  const dirty = JSON.stringify(s) !== JSON.stringify(app.settings);

  const exportCsv = async (includeConfidential: boolean) => {
    setExporting(true);
    try {
      const photos = await backend.exportMetadata({});
      const evById = new Map(app.events.map((e) => [e.id, e]));
      const rows = photos.filter((p) => {
        const conf = p.confidentiality ?? evById.get(p.event_id ?? '')?.confidentiality ?? 'standard';
        return includeConfidential || conf === 'standard';
      });
      const cols: [string, (p: Photo) => unknown][] = [
        ['archive_photo_id', (p) => p.id], ['original_filename', (p) => p.original_filename], ['exported_filename', (p) => p.exported_filename],
        ['relative_path', (p) => p.relative_path], ['capture_at', (p) => p.capture_at], ['capture_at_corrected', (p) => p.capture_at_corrected],
        ['event', (p) => evById.get(p.event_id ?? '')?.name], ['space', (p) => app.spaces.find((x) => x.id === p.event_space_id)?.name],
        ['venue', (p) => app.venues.find((x) => x.id === p.venue_id)?.name], ['phase', (p) => phaseLabel(p.production_phase)],
        ['lr_title', (p) => p.lr_title], ['lr_caption', (p) => p.lr_caption], ['lr_keywords', (p) => p.lr_keywords.join('; ')], ['lr_rating', (p) => p.lr_rating],
        ['user_notes', (p) => p.user_notes], ['verification', (p) => p.verification_status], ['favorite', (p) => p.is_favorite],
        ['camera', (p) => [p.exif_camera_make, p.exif_camera_model].filter(Boolean).join(' ')], ['lens', (p) => p.exif_lens_model],
        ['width', (p) => p.width], ['height', (p) => p.height], ['checksum_sha256', (p) => p.checksum_sha256], ['lr_source_id', (p) => p.lr_source_id],
      ];
      const esc = (v: unknown) => { const t = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
      const csv = [cols.map(([h]) => h).join(','), ...rows.map((p) => cols.map(([, f]) => esc(f(p))).join(','))].join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      a.download = `td-photo-archive-metadata-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      toast(`Exported ${rows.length} records${includeConfidential ? '' : ' (confidential events excluded)'}.`);
    } catch (e) { toast((e as Error).message, 'error'); }
    finally { setExporting(false); }
  };

  return (
    <div className="max-w-3xl space-y-5">
      <PageHeader title="Settings" />

      <Card className="space-y-4 p-5">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-gold">Reference images</h2>
        <Field label="Stored rendition for new imports" hint={EXPORT_PROFILES.find((p) => p.key === s.export_profile)?.purpose}>
          <Select value={s.export_profile} onChange={(e) => setS({ ...s, export_profile: e.target.value as AppSettings['export_profile'] })}>
            {EXPORT_PROFILES.map((p) => <option key={p.key} value={p.key}>{p.label}{p.longEdge ? ` — ${p.longEdge.toLocaleString()} px long edge` : ' — native size'}</option>)}
          </Select>
        </Field>
        <p className="text-xs text-muted">Images are never enlarged. A JPEG already within the size is stored unchanged (apart from GPS removal) so its embedded metadata survives. A 400 px thumbnail is always generated for browsing. JPEG quality: {s.jpeg_quality}, sRGB.</p>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1 accent-[#D4AF37]" checked={s.retain_gps} onChange={(e) => setS({ ...s, retain_gps: e.target.checked })} />
          <span>Keep GPS location in stored images and metadata<br /><span className="text-xs text-muted">Off by default. When off, GPS is removed from the stored copy on import; your original files are not touched.</span></span>
        </label>
        <div className="flex justify-end"><Button variant="primary" disabled={!dirty} onClick={async () => { await app.setSettings(s); toast('Settings saved.'); }}>Save settings</Button></div>
      </Card>

      <Card className="space-y-3 p-5">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-gold">Data export &amp; backup</h2>
        <p className="text-sm text-muted">Download all photo metadata as CSV. Confidential events (Internal, Restricted) are excluded unless you explicitly include them.</p>
        <div className="flex flex-wrap gap-2">
          <Button icon="download" disabled={exporting} onClick={() => exportCsv(false)}>Export metadata CSV</Button>
          <Button icon="lock" disabled={exporting} onClick={() => confirm('Include photographs from Internal Use Only and Restricted events in this export?') && exportCsv(true)}>Include confidential…</Button>
        </div>
        <p className="text-xs text-muted">Full database and image backups are covered in the README (“Backup”).</p>
      </Card>

      <Card className="space-y-3 p-5">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-gold">AI processing</h2>
        <p className="text-sm text-muted">Not available yet — arrives in Phase 2. The archive works fully without it. When enabled, Restricted events stay excluded unless you authorise them, and no photograph is ever used to identify people.</p>
      </Card>

      <Card className="space-y-2 p-5 text-sm">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-gold">About</h2>
        <div>TD Photo Archive v{APP_VERSION} · {APP_PHASE}</div>
        <div>Workspace: {app.workspace.name}</div>
        <div>Storage: {backend.mode === 'demo' ? <Badge tone="warn">Demo — this browser tab only</Badge> : <Badge tone="ok">Supabase (private)</Badge>}</div>
        <div className="flex flex-wrap gap-1 pt-1">
          {MODULES.map((m) => <Badge key={m.key} tone={m.enabled ? 'ok' : 'neutral'}>{m.label}{m.enabled ? '' : ` · P${m.phase}`}</Badge>)}
          {Object.entries(FEATURES).map(([k, v]) => <Badge key={k} tone={v ? 'ok' : 'neutral'}>{k}{v ? '' : ' · off'}</Badge>)}
        </div>
        <div className="pt-2">
          {backend.mode === 'demo'
            ? supabaseConfigured && <Button onClick={leaveDemoMode}>Leave demo mode</Button>
            : <Button variant="ghost" onClick={enterDemoMode}>Open demo mode in this tab</Button>}
        </div>
      </Card>
    </div>
  );
}
