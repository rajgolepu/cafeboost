import { vi } from "vitest";

// Mock Supabase client for testing
export const createMockSupabaseClient = () => {
  const chainable = (): Record<string, unknown> => {
    const self: Record<string, unknown> = { data: [], error: null };
    const methods = ['select', 'insert', 'update', 'delete', 'eq', 'neq', 'in', 'order', 'limit', 'single', 'maybeSingle'];
    for (const m of methods) {
      self[m] = vi.fn(() => chainable());
    }
    // Make it thenable so await works
    self.then = (resolve: (v: { data: unknown[]; error: null }) => void) => {
      resolve({ data: [], error: null });
      return self;
    };
    return self;
  };
  return {
    from: vi.fn(() => chainable()),
    auth: {
      getSession: vi.fn(() => Promise.resolve({ data: { session: null }, error: null })),
      signInWithPassword: vi.fn(() => Promise.resolve({ data: { user: null, session: null }, error: null })),
      signOut: vi.fn(() => Promise.resolve({ error: null })),
    },
    rpc: vi.fn(() => Promise.resolve({ data: null, error: null })),
  };
};

// Mock useQuery from TanStack Query
export const mockQueryClient = {
  setDefaultOptions: vi.fn(),
  clear: vi.fn(),
};

// Re-export testing utilities
export * from "@testing-library/jest-dom";
