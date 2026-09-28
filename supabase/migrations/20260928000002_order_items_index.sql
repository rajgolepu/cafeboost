-- ═══════════════════════════════════════════════════════════════════════════
-- v2.31 — index order_items(order_id) (2026-09-28)
--
-- order_items is the hottest table in the system: it is read on every order
-- detail view, every KDS ticket, every analytics rollup, and it is the
-- cascade target whenever an order is deleted. It had ZERO indexes — not
-- even the FK on order_id — so every one of those paths was a sequential
-- scan that grows linearly with order volume. The first cafe to pass a few
-- thousand items starts feeling it on the KDS, which is exactly the screen
-- that cannot afford to be slow during a rush.
--
-- This is the one FK index that matters most; the rest of the FK gaps are
-- on low-traffic bookkeeping tables and are deliberately left alone so the
-- write cost of extra indexes isn't paid for nothing.
-- ═══════════════════════════════════════════════════════════════════════════

create index if not exists idx_order_items_order_id
  on public.order_items (order_id);

-- Secondary hot path: the owner's menu perf view and the per-cafe rollups.
create index if not exists idx_order_items_menu_item_id
  on public.order_items (menu_item_id)
  where menu_item_id is not null;

comment on index public.idx_order_items_order_id is
  'order_items had no index at all despite being the hottest table (KDS ticket, order detail, analytics, order-delete cascade). This is the FK index Postgres does not create automatically.';
