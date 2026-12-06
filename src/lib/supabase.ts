import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
// Prefer the new publishable key (sb_publishable_…); fall back to the legacy anon key.
const key =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.VITE_SUPABASE_ANON_KEY;

let client: SupabaseClient | null = null;

export function isSupabaseConfigured(): boolean {
  return Boolean(url && key);
}

export function getSupabase(): SupabaseClient {
  if (!url || !key) {
    throw new Error(
      'Este concurso necesita VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY.',
    );
  }
  if (!client) {
    client = createClient(url, key);
  }
  return client;
}

export function publicImageUrl(path: string): string {
  if (!url) return '';
  return `${url}/storage/v1/object/public/contest-entries/${path}`;
}
