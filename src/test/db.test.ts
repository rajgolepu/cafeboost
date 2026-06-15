import { describe, it, expect, beforeAll } from 'vitest';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';

// Load .env.local if it exists
dotenv.config({ path: '.env.local' });

// Get credentials - empty string means missing
const supabaseUrl = process.env.VITE_SUPABASE_URL || '';
const supabaseKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || '';

describe('Database RPC Tests', () => {
  let supabase: SupabaseClient;
  let testCafeId: string | null = null;
  let skipTests = false;

  // Skip all tests in this describe block if no credentials
  beforeAll(async () => {
    // If we're in a test environment that doesn't provide real DB access, skip
    if (process.env.VITE_ENVIRONMENT === 'test' && (!supabaseUrl || supabaseUrl.includes('localhost'))) {
      console.warn('Skipping Database RPC Tests: Running in test environment without real Supabase connection');
      skipTests = true;
      return;
    }

    // Check if we have valid credentials (non-empty, valid URL format)
    if (!supabaseUrl || !supabaseKey || !supabaseUrl.startsWith('http')) {
      console.warn('Skipping Database RPC Tests: Supabase credentials missing or invalid');
      skipTests = true;
      return;
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      
      supabase = createClient(supabaseUrl, supabaseKey, {
        auth: { persistSession: false },
        global: { 
          fetch: (url, options) => 
            fetch(url, { ...options, signal: controller.signal })
              .finally(() => clearTimeout(timeoutId))
        }
      });
      // Find a valid cafe to test with
      const { data: cafe, error: cafeError } = await supabase.from('cafes_safe').select('id').limit(1).maybeSingle();
      if (cafeError) throw cafeError;
      if (cafe) {
        testCafeId = cafe.id;
      } else {
        console.warn('No cafe found for testing, skipping...');
        skipTests = true;
      }
    } catch (e) {
      console.warn('Failed to connect to Supabase, skipping tests:', e);
      skipTests = true;
    }
  });

  it('should be able to call get_owner_analytics without syntax errors', async () => {
    // Skip if no credentials or no test data
    if (skipTests || !testCafeId) {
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
      // Network errors (like fetch failed) should not break CI
      if (error.message.includes('fetch failed') ||
          error.message.includes('ECONNREFUSED') ||
          error.message.includes('no connection to the server') ||
          error.code === 'PGRST001') {
        console.warn('Network error connecting to Supabase - test skipped:', error.message);
        return;
      }
      const isAuthError = error.message.includes('Not authorised') ||
                          error.message.includes('permission denied');
      expect(isAuthError).toBe(true);
    } else {
      expect(data).toBeDefined();
      expect(data.kpis).toBeDefined();
    }
  });
});