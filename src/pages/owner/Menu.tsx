import { useEffect, useState } from "react";
import { OwnerLayout } from "@/components/OwnerLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, Plus, Trash2, UtensilsCrossed, Pencil, Search, ImagePlus } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useOwnerCafe } from "@/hooks/useOwnerCafe";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { menuItemSchema } from "@/lib/validation";
import { fmtMoney } from "@/lib/currency";
import { uploadMenuImage } from "@/lib/imageUpload";
import { logger } from "@/lib/logger";

type MenuItem = { id: string; category: string; name: string; description: string | null; price: number; tags: string[] | null; available: boolean; image_url: string | null };

export default function OwnerMenu() {
  const { cafe, loading: cafeLoading } = useOwnerCafe();
  const [items, setItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState({ category: "", name: "", description: "", price: 0 });
  const [editing, setEditing] = useState<MenuItem | null>(null);
  const [editForm, setEditForm] = useState({ category: "", name: "", description: "", price: 0, image_url: "" });
  const [editSaving, setEditSaving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState<{ open: boolean; id: string | null }>({ open: false, id: null });
  const [search, setSearch] = useState("");

  // Photo → compress → storage bucket → set as the item's image_url. The
  // upload targets {cafe_id}/…, which the storage policy pins to the owner.
  const handlePhotoPicked = async (file: File | null) => {
    if (!file || !cafe) return;
    if (!file.type.startsWith("image/")) { toast.error("Pick an image file"); return; }
    setUploading(true);
    try {
      const url = await uploadMenuImage(cafe.id, file);
      setEditForm(p => ({ ...p, image_url: url }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  useEffect(() => {
    if (!cafe) return;
    setLoading(true);
    supabase.from("menu_items").select("id, category, name, description, price, tags, available, image_url")
      .eq("cafe_id", cafe.id).order("category").order("name")
      .then(({ data, error }) => {
        if (error) {
          toast.error("Failed to load menu — please refresh");
          logger.error("owner-menu", "error", error);
        } else {
          setItems((data as MenuItem[]) ?? []);
        }
        setLoading(false);
      })
      .catch((e) => {
        console.error(e);
        toast.error("Network error loading menu");
        setLoading(false);
      });
  }, [cafe]);

  const add = async () => {
    if (!cafe || adding) return;
    setAdding(true);
    const parsed = menuItemSchema.safeParse(draft);
    if (!parsed.success) { toast.error(parsed.error.issues[0].message); setAdding(false); return; }
    const { data, error } = await supabase.from("menu_items").insert({
      cafe_id: cafe.id, category: parsed.data.category, name: parsed.data.name,
      description: parsed.data.description || null, price: parsed.data.price, tags: [],
    }).select().single();
    if (error) { toast.error(error.message); setAdding(false); return; }
    setItems(p => [...p, data as MenuItem]);
    setDraft({ category: "", name: "", description: "", price: 0 });
    setAdding(false);
    toast.success("Item added");
  };

  const remove = async (id: string) => {
    setDeleteDialog({ open: true, id });
  };
  const handleDeleteConfirm = async () => {
    if (!deleteDialog.id) return;
    const { error } = await supabase.from("menu_items").delete().eq("id", deleteDialog.id);
    if (error) {
      toast.error(error.message);
      setDeleteDialog({ open: false, id: null });
      return;
    }
    setItems(p => p.filter(i => i.id !== deleteDialog.id));
    setDeleteDialog({ open: false, id: null });
    toast.success("Item deleted");
  };

  const toggle = async (id: string, available: boolean) => {
    const prev = items.find(i => i.id === id)?.available;
    // Optimistic
    setItems(p => p.map(i => i.id === id ? { ...i, available } : i));
    const { error } = await supabase.from("menu_items").update({ available }).eq("id", id);
    if (error) {
      // Roll back
      setItems(p => p.map(i => i.id === id ? { ...i, available: prev ?? available } : i));
      toast.error(error.message);
    }
  };

  const openEdit = (item: MenuItem) => {
    setEditing(item);
    setEditForm({
      category: item.category,
      name: item.name,
      description: item.description ?? "",
      price: Number(item.price),
      image_url: item.image_url ?? "",
    });
  };

  const saveEdit = async () => {
    if (!editing) return;
    const parsed = menuItemSchema.safeParse(editForm);
    if (!parsed.success) { toast.error(parsed.error.issues[0].message); return; }
    // Production CSP img-src only allows same-origin + Supabase hosts — an
    // external image URL would be silently blocked for customers (and the
    // live preview here is already broken for them). Validate early.
    if (editForm.image_url.trim() && !editForm.image_url.trim().startsWith("https://")) {
      toast.error("Image URL must start with https:// (or leave it empty)");
      return;
    }
    setEditSaving(true);
    const { data, error } = await supabase.from("menu_items").update({
      category: parsed.data.category,
      name: parsed.data.name,
      description: parsed.data.description || null,
      price: parsed.data.price,
      image_url: editForm.image_url.trim() || null,
    }).eq("id", editing.id).select().single();
    setEditSaving(false);
    if (error) { toast.error(error.message); return; }
    setItems(p => p.map(i => i.id === editing.id ? (data as MenuItem) : i));
    setEditing(null);
    toast.success("Item updated");
  };

  if (cafeLoading || loading) return <OwnerLayout title="Menu"><div className="grid place-items-center py-20"><Loader2 className="w-6 h-6 animate-spin" /></div></OwnerLayout>;

  const filteredItems = search.trim()
    ? items.filter(i => {
        const q = search.toLowerCase();
        return i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q) || i.description?.toLowerCase().includes(q);
      })
    : items;
  const cats = Array.from(new Set(filteredItems.map(i => i.category)));

  return (
    <OwnerLayout title="Menu" subtitle={`${items.length} items`}>
      <div className="relative mb-4">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input
          placeholder="Search by item name, category, or description..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="pl-10"
        />
      </div>
      <Card className="p-4 mb-6">
        <p className="font-semibold text-sm mb-3">Add item</p>
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-2 space-y-1.5">
            <Label htmlFor="add-category" className="text-xs font-semibold text-muted-foreground">Category</Label>
            <Input id="add-category" placeholder="e.g. Coffee" value={draft.category} onChange={e => setDraft(p => ({ ...p, category: e.target.value }))} className="h-10" />
          </div>
          <div className="sm:col-span-3 space-y-1.5">
            <Label htmlFor="add-name" className="text-xs font-semibold text-muted-foreground">Name</Label>
            <Input id="add-name" placeholder="e.g. Iced Latte" value={draft.name} onChange={e => setDraft(p => ({ ...p, name: e.target.value }))} className="h-10" />
          </div>
          <div className="sm:col-span-4 space-y-1.5">
            <Label htmlFor="add-description" className="text-xs font-semibold text-muted-foreground">Description</Label>
            <Input id="add-description" placeholder="Short description (optional)" value={draft.description} onChange={e => setDraft(p => ({ ...p, description: e.target.value }))} className="h-10" />
          </div>
          <div className="sm:col-span-2 space-y-1.5">
            <Label htmlFor="add-price" className="text-xs font-semibold text-muted-foreground">Price (₹)</Label>
            <Input id="add-price" type="number" step="0.01" min="0" placeholder="0" value={draft.price || ""} onChange={e => setDraft(p => ({ ...p, price: parseFloat(e.target.value) || 0 }))} className="h-10" />
          </div>
          <div className="sm:col-span-1">
            <Button variant="hero" onClick={add} disabled={adding} className="w-full h-10" aria-label="Add menu item"><Plus className="w-4 h-4" /></Button>
          </div>
        </div>
      </Card>
      {filteredItems.length === 0 ? (
        <Card className="p-10 text-center"><UtensilsCrossed className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" /><p className="text-xl font-bold">{search.trim() ? "No matching items" : "No menu items"}</p></Card>
      ) : cats.map(cat => (
        <div key={cat} className="mb-6">
          <h3 className="text-lg font-bold mb-3">{cat}</h3>
          <div className="space-y-2">{filteredItems.filter(i => i.category === cat).map(i => (
            <Card key={i.id} className="p-4 flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1"><p className="font-medium text-sm truncate">{i.name}</p>{i.description && <p className="text-xs text-muted-foreground truncate">{i.description}</p>}</div>
              <p className="text-sm font-semibold">{fmtMoney(i.price, cafe?.currency)}</p>
              <Button variant="outline" size="sm" onClick={() => toggle(i.id, !i.available)}>{i.available ? "Hide" : "Show"}</Button>
              <Button variant="ghost" size="icon" onClick={() => openEdit(i)} aria-label="Edit"><Pencil className="w-4 h-4" /></Button>
              <Button variant="ghost" size="icon" onClick={() => remove(i.id)} aria-label="Delete"><Trash2 className="w-4 h-4 text-destructive" /></Button>
            </Card>
          ))}</div>
        </div>
      ))}

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Edit menu item</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2"><Label>Category</Label><Input value={editForm.category} onChange={e => setEditForm(p => ({ ...p, category: e.target.value }))} /></div>
            <div className="space-y-2"><Label>Name</Label><Input value={editForm.name} onChange={e => setEditForm(p => ({ ...p, name: e.target.value }))} /></div>
            <div className="space-y-2"><Label>Description</Label><Input value={editForm.description} onChange={e => setEditForm(p => ({ ...p, description: e.target.value }))} /></div>
            <div className="space-y-2"><Label>Price</Label><Input type="number" step="0.01" value={editForm.price || ""} onChange={e => setEditForm(p => ({ ...p, price: parseFloat(e.target.value) || 0 }))} /></div>
            <div className="space-y-2">
              <Label>Photo</Label>
              <div className="flex items-center gap-3">
                {editForm.image_url ? (
                  <img src={editForm.image_url} alt="Preview" className="w-20 h-20 object-cover rounded-lg border border-border/60" />
                ) : (
                  <div className="w-20 h-20 rounded-lg border border-dashed border-border grid place-items-center text-muted-foreground/50">
                    <ImagePlus className="w-5 h-5" />
                  </div>
                )}
                <div className="space-y-1.5 min-w-0">
                  <Label
                    htmlFor="menu-photo-input"
                    className="inline-flex items-center justify-center gap-1.5 h-8 px-3 text-xs font-medium rounded-md border border-border bg-card hover:bg-secondary cursor-pointer"
                  >
                    {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImagePlus className="w-3.5 h-3.5" />}
                    {uploading ? "Uploading…" : "Upload photo"}
                  </Label>
                  <input
                    id="menu-photo-input"
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    disabled={uploading}
                    onChange={(e) => void handlePhotoPicked(e.target.files?.[0] ?? null)}
                  />
                  {editForm.image_url && (
                    <button type="button" className="block text-[11px] text-muted-foreground hover:text-destructive" onClick={() => setEditForm(p => ({ ...p, image_url: "" }))}>
                      Remove photo
                    </button>
                  )}
                  <p className="text-[10px] text-muted-foreground">Compressed to ~800px WebP automatically.</p>
                </div>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditing(null)} disabled={editSaving}>Cancel</Button>
            <Button variant="hero" onClick={saveEdit} disabled={editSaving}>
              {editSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteDialog.open} onOpenChange={(open) => setDeleteDialog((d) => ({ ...d, open }))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete menu item?</AlertDialogTitle>
            <AlertDialogDescription>Past orders will keep the item name, but it won't appear on the menu anymore.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteConfirm}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </OwnerLayout>
  );
}
