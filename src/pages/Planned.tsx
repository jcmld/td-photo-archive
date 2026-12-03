import { Empty, PageHeader } from '../ui/components';

const WHAT: Record<number, string> = {
  2: 'Phase 2 (Intelligent archive): AI vision classification, visible-text extraction, the classification review queue, semantic and visual-similarity search.',
  3: 'Phase 3 (Production reference tools): event timelines, reference boards, photo comparison, technical notes, PDF reports and lessons-learned management.',
  4: 'Phase 4 (Lightroom integration): local folder sync companion and the Lightroom Classic publishing plug-in.',
  5: 'Phase 5 (TD app integration): secure reference-search API for TD LED, Projection, Audio, Lighting and Planner.',
};

export function PlannedPage({ label, phase }: { label: string; phase?: number }) {
  return (
    <div>
      <PageHeader title={label} />
      <Empty title={phase ? `Planned — not built yet` : 'Page not found'}>
        {phase ? WHAT[phase] : 'Use the menu to choose a page.'}
      </Empty>
    </div>
  );
}
