/**
 * Client-side menu-photo pipeline: downscale to ≤800px on the long edge and
 * re-encode as WebP before it ever leaves the phone. Kitchen tablets and
 * cheap Androids photograph at 4MB+; customer menus render thumbnails, so
 * shipping the original wastes data for zero visual gain.
 */
export async function compressImage(file: File, maxEdge = 800, quality = 0.82): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/webp", quality));
  if (!blob) throw new Error("Could not encode image");
  return blob;
}

/** Upload a menu photo to the cafe's folder in the menu-images bucket and
 *  return its public URL. Throws with a user-presentable message on failure. */
export async function uploadMenuImage(cafeId: string, file: File): Promise<string> {
  const { supabase } = await import("@/integrations/supabase/client");
  const blob = await compressImage(file);
  const path = `${cafeId}/${crypto.randomUUID()}.webp`;
  const { error } = await supabase.storage
    .from("menu-images")
    .upload(path, blob, { contentType: "image/webp", upsert: false });
  if (error) {
    if (error.message.includes("row-level security")) {
      throw new Error("Only the cafe owner can upload menu photos.");
    }
    throw new Error("Upload failed — please try again.");
  }
  const { data } = supabase.storage.from("menu-images").getPublicUrl(path);
  return data.publicUrl;
}
