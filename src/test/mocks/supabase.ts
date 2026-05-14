import { vi } from "vitest";

// Mock Supabase client for testing
export const createMockSupabaseClient = () => ({
  from: vi.fn(() => ({
    select: vi.fn(() => Promise.resolve({ data: [], error: null })),
    insert: vi.fn(() => Promise.resolve({ data: [], error: null })),
    update: vi.fn(() => Promise.resolve({ data: [], error: null })),
    delete: vi.fn(() => Promise.resolve({ data: [], error: null })),
    eq: vi.fn(() => Promise.resolve({ data: [], error: null })),
    order: vi.fn(() => Promise.resolve({ data: [], error: null })),
  })),
  auth: {
    getSession: vi.fn(() =>
      Promise.resolve({
        data: { session: null },
        error: null,
      })
    ),
    signInWithPassword: vi.fn(() =>
      Promise.resolve({
        data: { user: null, session: null },
        error: null,
      })
    ),
    signOut: vi.fn(() => Promise.resolve({ error: null })),
  },
  rpc: vi.fn(() => Promise.resolve({ data: null, error: null })),
});

// Mock useQuery from TanStack Query
export const mockQueryClient = {
  setDefaultOptions: vi.fn(),
  clear: vi.fn(),
};

// Re-export testing utilities
export * from "@testing-library/jest-dom";