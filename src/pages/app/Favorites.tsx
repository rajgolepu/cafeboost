import { useEffect, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader } from "@/components/PageHeader";
import { PageSkeleton } from "@/components/PageSkeleton";
import { NoCafeSelected } from "@/components/NoCafeSelected";
import { Loader2, Heart, Trash2, Edit, Plus, ExternalLink } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useActiveCafe } from "@/lib/cafeContext";
import { toast } from "sonner";
import { CustomerFavoritesService, type FavoriteMenuItem } from "@/services/customerFavoritesService";
import { fmtMoney, currencySymbol } from "@/lib/currency";
import { fmtDate, fmtDateTime } from "@/lib/datetime";
import { logger } from "@/lib/logger";

export default function CustomerFavorites() {
  const { user } = useAuth();
  const cafe = useActiveCafe();
  const navigate = useNavigate();
  const [favorites, setFavorites] = useState<FavoriteMenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [addFavoriteDialog, setAddFavoriteDialog] = useState(false);
  const [editFavoriteDialog, setEditFavoriteDialog] = useState<{ open: boolean; favorite: FavoriteMenuItem | null }>({ open: false, favorite: null });
  const [editNotes, setEditNotes] = useState("");
  const cur = currencySymbol(cafe?.currency);

  useEffect(() => { document.title = "Favorites · CafeBoost"; }, []);

  const loadData = useCallback(async () => {
    if (!cafe || !user) return;

    setLoading(true);
    try {
      const favs = await CustomerFavoritesService.getFavorites(cafe.id);
      setFavorites(favs);
    } catch (error) {
      logger.error("customer-favorites", "Error loading favorites:", error);
      toast.error("Failed to load favorites");
    } finally {
      setLoading(false);
    }
  }, [cafe, user]);

  useEffect(() => {
    if (!cafe || !user) {
      // Guests / no-active-cafe must resolve loading — the skeleton gate
      // below sits before the NoCafeSelected branch (2026-09-26 review:
      // signed-out visitors saw an infinite skeleton here).
      setFavorites([]);
      setLoading(false);
      return;
    }
    void loadData();
  }, [cafe, user, loadData]);

  const handleRemoveFavorite = async (favoriteId: string) => {
    try {
      await CustomerFavoritesService.removeFavorite(favoriteId);
      toast.success("Removed from favorites");
      void loadData();
    } catch (error) {
      logger.error("customer-favorites", "Error removing favorite:", error);
      toast.error("Failed to remove favorite");
    }
  };

  const handleUpdateFavoriteNotes = async () => {
    if (!editFavoriteDialog.favorite) return;

    try {
      await CustomerFavoritesService.updateFavoriteNotes(editFavoriteDialog.favorite.favorite_id, editNotes);
      toast.success("Notes updated");
      setEditFavoriteDialog({ open: false, favorite: null });
      setEditNotes("");
      void loadData();
    } catch (error) {
      logger.error("customer-favorites", "Error updating notes:", error);
      toast.error("Failed to update notes");
    }
  };

  if (loading) {
    return (
      <>
        <PageHeader title="Favorites" />
        <PageSkeleton variant="list" rows={3} />
      </>
    );
  }

  if (!cafe) {
    return (
      <>
        <NoCafeSelected message="Pick a cafe to view and save your favorite drinks and snacks." />
      </>
    );
  }

  return (
    <>
<PageHeader title="Favorites" subtitle="Your favorite menu items" />
      <div className="space-y-6 pb-20 px-4">
        <section>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Heart className="w-5 h-5 text-rose-500" />
              <h2 className="text-xl font-bold">My Favorites</h2>
            </div>
            <Button variant="outline" size="sm" onClick={() => setAddFavoriteDialog(true)}>
              <Plus className="w-4 h-4 mr-2" />
              Add Favorite
            </Button>
          </div>

          {favorites.length === 0 ? (
            <Card className="p-8 text-center border-dashed">
              <Heart className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
              <p className="text-lg font-bold">No favorites yet</p>
              <p className="text-sm text-muted-foreground mt-2">
                Add items you love from the menu by clicking the heart icon
              </p>
              <Button className="mt-4" onClick={() => navigate("/app/menu")}>
                Browse Menu
              </Button>
            </Card>
          ) : (
            <div className="grid gap-3">
              {favorites.map((fav) => (
                <Card key={fav.favorite_id} className="p-4">
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className="font-medium text-sm">{fav.item_name}</h3>
                        <span className="text-xs bg-rose-100 text-rose-700 px-2 py-0.5 rounded-full">Favorite</span>
                      </div>
                      <p className="text-sm font-bold text-accent mt-1">{fmtMoney(fav.item_price, cur)}</p>
                      {fav.notes && (
                        <p className="text-xs text-muted-foreground mt-2 italic">"{fav.notes}"</p>
                      )}
                      <p className="text-xs text-muted-foreground mt-2">
                        Added {fmtDate(fav.added_at)}
                      </p>
                    </div>
                    <div className="flex flex-col gap-2 ml-4">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setEditFavoriteDialog({ open: true, favorite: fav });
                          setEditNotes(fav.notes || "");
                        }}
                      >
                        <Edit className="w-3 h-3 mr-1" />
                        Notes
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-destructive border-destructive/20"
                        onClick={() => handleRemoveFavorite(fav.favorite_id)}
                      >
                        <Trash2 className="w-3 h-3 mr-1" />
                        Remove
                      </Button>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Add Favorite Dialog */}
      <Dialog open={addFavoriteDialog} onOpenChange={setAddFavoriteDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add Favorite Item</DialogTitle>
            <DialogDescription>
              Add menu items to your favorites for quick reordering
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            <div className="text-center py-8">
              <Heart className="w-12 h-12 text-rose-100 mx-auto mb-4" />
              <p className="font-medium">Browse the menu to add favorites</p>
              <p className="text-sm text-muted-foreground mt-2">
                Click the heart icon on any menu item to add it to your favorites
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddFavoriteDialog(false)}>
              Cancel
            </Button>
            <Button onClick={() => { setAddFavoriteDialog(false); navigate("/app/menu"); }}>
              <ExternalLink className="w-4 h-4 mr-2" />
              Go to Menu
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Favorite Notes Dialog */}
      <Dialog open={editFavoriteDialog.open} onOpenChange={(open) => setEditFavoriteDialog({ open, favorite: editFavoriteDialog.favorite })}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Favorite Notes</DialogTitle>
            <DialogDescription>
              Add personal notes for this favorite item
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            <div className="space-y-2">
              <textarea
                id="notes"
                className="w-full min-h-[100px] p-3 border rounded-md"
                placeholder="E.g., Extra spicy, no onions, with extra cheese..."
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditFavoriteDialog({ open: false, favorite: null })}>
              Cancel
            </Button>
            <Button onClick={handleUpdateFavoriteNotes}>
              Save Notes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
