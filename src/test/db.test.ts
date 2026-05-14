import { describe, it, expect, beforeAll } from 'vitest';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';

dotenv.config({ path: '.env.local' });

const supabaseUrl = process.env.VITE_SUPABASE_URL || '';
const supabaseKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || '';

describe('Database RPC Tests', () => {
  let supabase: SupabaseClient;
  let testCafeId: string | null = null;

  beforeAll(async () => {
    if (!supabaseUrl || !supabaseKey) {
      console.warn('Skipping Database RPC Tests: Supabase credentials missing');
      return;
    }
    supabase = createClient(supabaseUrl, supabaseKey);
    // Find a valid cafe to test with
    const { data: cafe } = await supabase.from('cafes').select('id').limit(1).maybeSingle();
    if (cafe) {
      testCafeId = cafe.id;
    }
  });

  it('should be able to call get_owner_analytics without syntax errors', async () => {
    if (!supabaseUrl || !supabaseKey) {
      return;
    }
    if (!testCafeId) {
      console.warn('No cafe found for testing, skipping...');
      return;
    }

    const { data, error } = await supabase.rpc('get_owner_analytics', {
      _cafe_id: testCafeId,
      _start: '2026-05-01',
      _end: '2026-05-31'
    });

    // If it fails with "Not authorised", that's expected since we are using anon key.
    // The important thing is it didn't fail with a SQL syntax error (like 42P01).
    if (error) {
      expect(error.message).toContain('Not authorised');
      expect(error.code).toBe('P0001');
    } else {
      expect(data).toBeDefined();
      expect(data.kpis).toBeDefined();
    }
  });
});
