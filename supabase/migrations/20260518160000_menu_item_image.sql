-- Add image_url column to menu_items for displaying item photos
ALTER TABLE public.menu_items ADD COLUMN IF NOT EXISTS image_url TEXT;
COMMENT ON COLUMN public.menu_items.image_url IS 'Optional URL to an image of the menu item (hosted externally or in Supabase Storage).';
