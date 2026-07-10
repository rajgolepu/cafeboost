-- Allow anon & authenticated users to see onboarded cafes (for Discover page)
-- cafes_safe view is already granted to anon, but RLS on underlying cafes table blocks it

CREATE POLICY "Anyone can view onboarded cafes"
  ON public.cafes
  FOR SELECT
  USING (onboarding_completed = true);
