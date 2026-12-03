import type { Backend } from './Backend';
import { SupabaseBackend } from './SupabaseBackend';
import { DemoBackend } from './DemoBackend';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const DEMO_KEY = 'tdpa.demo';

export const supabaseConfigured = Boolean(url && key);

function wantsDemo(): boolean {
  try {
    return import.meta.env.VITE_DEMO_MODE === 'true' || sessionStorage.getItem(DEMO_KEY) === '1';
  } catch {
    return false;
  }
}

export function enterDemoMode() {
  try { sessionStorage.setItem(DEMO_KEY, '1'); } catch { /* storage unavailable */ }
  location.reload();
}
export function leaveDemoMode() {
  try { sessionStorage.removeItem(DEMO_KEY); } catch { /* storage unavailable */ }
  location.reload();
}

export const backend: Backend = !supabaseConfigured || wantsDemo() ? new DemoBackend() : new SupabaseBackend(url!, key!);
export type { Backend } from './Backend';
