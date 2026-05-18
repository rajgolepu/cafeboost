-- ═══════════════════════════════════════════════════════
-- Domain: 00000000000003_menu
-- Generated: concatenated from domain files
-- ═══════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────
-- Source: 01_tables.sql
-- ─────────────────────────────────────────────
-- ═══════════════════════════════════════════════════════
-- Migration: 00000000000003_01_tables.sql
-- Domain: menu
-- Depends on: 00000000000000_baseline
-- Rollback: NO
-- Description: Menu domain tables (menu_items, customer_favorites)
-- Author: Gemini CLI
-- Date: 2026-05-16
-- Reviewed by: PENDING
-- ═══════════════════════════════════════════════════════


CREATE TABLE IF NOT EXISTS public.menu_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  price NUMERIC(10,2) NOT NULL DEFAULT 0,
  image_url TEXT, emoji TEXT,
  tags TEXT[] NOT NULL DEFAULT '{}',
  available BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.menu_items IS
  'Domain: menu. Purpose: Catalog of items available for order at a cafe.
   Key relationships: cafe_id -> cafes.
   RLS: Public read. Owner full control.
   Notes: Prices are in the cafe''s default currency.';

CREATE TABLE IF NOT EXISTS public.customer_favorites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  menu_item_id UUID NOT NULL REFERENCES public.menu_items(id) ON DELETE CASCADE,
  added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  notes TEXT,
  UNIQUE(customer_id, cafe_id, menu_item_id)
);

COMMENT ON TABLE public.customer_favorites IS
  'Domain: menu. Purpose: Tracks which menu items a customer has favorited.
   Key relationships: customer_id -> auth.users, cafe_id -> cafes, menu_item_id -> menu_items.
   RLS: Customer read/insert/delete self. Staff read for their cafe.
   Notes: customer_id was originally linked to profiles(id) in the old schema, but since profiles.id = profiles.user_id, linking to auth.users is safer and aligns with user_id patterns.';

-- Indexes
CREATE INDEX IF NOT EXISTS idx_menu_items_cafe_id ON public.menu_items(cafe_id);

CREATE INDEX IF NOT EXISTS idx_customer_favorites_customer_id ON public.customer_favorites(customer_id);
CREATE INDEX IF NOT EXISTS idx_customer_favorites_cafe_id ON public.customer_favorites(cafe_id);
CREATE INDEX IF NOT EXISTS idx_customer_favorites_menu_item_id ON public.customer_favorites(menu_item_id);


-- ─────────────────────────────────────────────
-- Source: 02_functions.sql
-- ─────────────────────────────────────────────
-- ═══════════════════════════════════════════════════════
-- Migration: 00000000000003_02_functions.sql
-- Domain: menu
-- Depends on: 00000000000003_01_tables.sql
-- Rollback: NO
-- Description: Menu domain functions (get_customer_favorites)
-- Author: Gemini CLI
-- Date: 2026-05-16
-- Reviewed by: PENDING
-- ═══════════════════════════════════════════════════════


CREATE OR REPLACE FUNCTION public.get_customer_favorites(p_customer_id UUID, p_cafe_id UUID DEFAULT NULL)
RETURNS TABLE(favorite_id UUID, menu_item_id UUID, item_name TEXT, item_description TEXT,
  item_price NUMERIC, item_image_url TEXT, category TEXT, added_at TIMESTAMPTZ, notes TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_customer_id <> (select auth.uid()) AND NOT public.is_active_cafe_staff((select auth.uid()), p_cafe_id) THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN QUERY SELECT cf.id, mi.id, mi.name, mi.description, mi.price, mi.image_url, mi.category, cf.added_at, cf.notes
  FROM public.customer_favorites cf JOIN public.menu_items mi ON cf.menu_item_id = mi.id
  WHERE cf.customer_id = p_customer_id AND (p_cafe_id IS NULL OR cf.cafe_id = p_cafe_id) ORDER BY cf.added_at DESC;
END $$;

COMMENT ON FUNCTION public.get_customer_favorites(UUID, UUID) IS
  'Purpose: Returns a joined list of favorite menu items for a customer.
   Security: DEFINER. Caller: authenticated.
   Auth: Checks that caller is either the customer or an active staff member of the requested cafe.
   Side effects: None.';


-- ─────────────────────────────────────────────
-- Source: 03_policies.sql
-- ─────────────────────────────────────────────
-- ═══════════════════════════════════════════════════════
-- Migration: 00000000000003_03_policies.sql
-- Domain: menu
-- Depends on: 00000000000003_01_tables.sql
-- Rollback: NO
-- Description: RLS policies for menu_items and customer_favorites
-- Author: Gemini CLI
-- Date: 2026-05-16
-- Reviewed by: PENDING
-- ═══════════════════════════════════════════════════════


ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_favorites ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.menu_items IS 'Domain: menu. Purpose: Cafe menu items. RLS: deny-all default applies.';
COMMENT ON TABLE public.customer_favorites IS 'Domain: menu. Purpose: Customer favorites. RLS: deny-all default applies.';

-- ============================================================
-- menu_items
-- ============================================================

CREATE POLICY menu_public_select ON public.menu_items FOR SELECT USING (true);
COMMENT ON POLICY menu_public_select ON public.menu_items IS 'Who: public. Why: Menus are public. When: Always.';

CREATE POLICY menu_owner_insert ON public.menu_items FOR INSERT
  WITH CHECK ((select public.is_cafe_owner((select auth.uid()), cafe_id)));
COMMENT ON POLICY menu_owner_insert ON public.menu_items IS 'Who: owner. Why: Owners manage their menu. When: is_cafe_owner is true.';

CREATE POLICY menu_owner_update ON public.menu_items FOR UPDATE
  USING ((select public.is_cafe_owner((select auth.uid()), cafe_id)));
COMMENT ON POLICY menu_owner_update ON public.menu_items IS 'Who: owner. Why: Owners manage their menu. When: is_cafe_owner is true.';

CREATE POLICY menu_owner_delete ON public.menu_items FOR DELETE
  USING ((select public.is_cafe_owner((select auth.uid()), cafe_id)));
COMMENT ON POLICY menu_owner_delete ON public.menu_items IS 'Who: owner. Why: Owners manage their menu. When: is_cafe_owner is true.';

-- ============================================================
-- customer_favorites
-- ============================================================

CREATE POLICY favs_customer_select ON public.customer_favorites FOR SELECT
  USING (
    (select auth.uid()) = customer_id OR 
    EXISTS (
      SELECT 1 FROM public.menu_items mi 
      WHERE mi.id = menu_item_id AND (select public.is_active_cafe_staff((select auth.uid()), mi.cafe_id))
    )
  );
COMMENT ON POLICY favs_customer_select ON public.customer_favorites IS 'Who: customer or staff. Why: Customers see their own favorites, staff see favorites for their cafe. When: UID matches customer_id or staff is active at the menu item''s cafe.';

CREATE POLICY favs_customer_insert ON public.customer_favorites FOR INSERT
  WITH CHECK ((select auth.uid()) = customer_id);
COMMENT ON POLICY favs_customer_insert ON public.customer_favorites IS 'Who: customer. Why: Customers add their own favorites. When: UID matches customer_id.';

CREATE POLICY favs_customer_delete ON public.customer_favorites FOR DELETE
  USING ((select auth.uid()) = customer_id);
COMMENT ON POLICY favs_customer_delete ON public.customer_favorites IS 'Who: customer. Why: Customers remove their own favorites. When: UID matches customer_id.';


COMMIT;
