import { useEffect, useRef, useState, useCallback } from "react";
import { OwnerLayout } from "@/components/OwnerLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Download, Loader2, Printer, Copy, Check, Sparkles, Table as TableIcon, Plus, Users, MapPin, RefreshCw, Eye, Trash2, CheckCircle, XCircle, Clock } from "lucide-react";
import { useOwnerCafe } from "@/hooks/useOwnerCafe";
import { TableManagementService, type Table, type TableStatus } from "@/services/tableManagementService";
import QRCode from "qrcode";
import { qrUrl, qrPath } from "@/services/qrService";
import { toast } from "sonner";
import { logger } from "@/lib/logger";

/**
 * Single canonical Cafe QR — one premium card, no duplicate variants.
 * Table-ordering QR is kept as an opt-in advanced section (Settings toggle).
 */
function QRCanvas({ url, size = 280 }: { url: string; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) void QRCode.toCanvas(ref.current, url, { width: size, margin: 2, color: { dark: "#1a1a1a", light: "#ffffff" } });
  }, [url, size]);
  return <canvas ref={ref} className="mx-auto rounded-2xl" />;
}

export default function OwnerQR() {
  const { cafe, loading } = useOwnerCafe();
  const [tableNo, setTableNo] = useState("");
  const [copied, setCopied] = useState(false);
  const [tables, setTables] = useState<Table[]>([]);
  const [tableLoading, setTableLoading] = useState(false);
  const [showTables, setShowTables] = useState(false);
  const [showQRDialog, setShowQRDialog] = useState(false);
  const [selectedTable, setSelectedTable] = useState<Table | null>(null);
  const [newTable, setNewTable] = useState({
    tableNumber: "",
    tableName: "",
    capacity: 4,
    locationDescription: "",
    notes: ""
  });
  const [isCreating, setIsCreating] = useState(false);
  const slug = cafe?.slug ?? "your-cafe";
  // Optional campaign slug (e.g. "instagram-bio", "flyer-jan"): appended to
  // the hash query and stamped into analytics_events at scan time, so the
  // business can answer "which poster/table campaign drives orders".
  const [campaign, setCampaign] = useState("");
  const campaignQ = campaign.trim() ? `?c=${encodeURIComponent(campaign.trim())}` : "";
  const url = `${qrUrl(slug, "main")}${campaignQ}`;
  const tableUrl = tableNo ? `${qrUrl(slug, "main")}/table/${encodeURIComponent(tableNo)}${campaignQ}` : "";

  const fetchTables = useCallback(async () => {
    if (!cafe?.id) return;

    setTableLoading(true);
    try {
      const tablesData = await TableManagementService.getTables(cafe.id);
      setTables(tablesData);
    } catch (error) {
      logger.error("owner-qr", "Error fetching tables:", error);
      toast.error("Failed to load tables");
    } finally {
      setTableLoading(false);
    }
  }, [cafe?.id]);

  useEffect(() => {
    if (cafe?.id && cafe?.table_ordering_enabled) {
      void fetchTables();
    }
  }, [cafe?.id, cafe?.table_ordering_enabled, fetchTables]);

  // Default the QR to the first real table (a free-text number here used
  // to mint QRs for tables that don't exist — validation is now end-to-end).
  useEffect(() => {
    if (!tableNo && tables.length > 0) setTableNo(tables[0].table_number);
  }, [tables, tableNo]);

  const [deleteTableId, setDeleteTableId] = useState<string | null>(null);

  if (loading) return <OwnerLayout title="QR Code"><div className="grid place-items-center py-20"><Loader2 className="w-6 h-6 animate-spin" /></div></OwnerLayout>;

  const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  const downloadPNG = async (u: string, label: string) => {
    const dataUrl = await QRCode.toDataURL(u, { width: 1024, margin: 2 });
    const a = document.createElement("a");
    a.href = dataUrl; a.download = `${slug}-${label}.png`; a.click();
    toast.success("PNG downloaded");
  };
  const openPrintWindow = (html: string) => {
    const blob = new Blob([html], { type: "text/html" });
    const blobUrl = URL.createObjectURL(blob);
    const w = window.open(blobUrl, "_blank");
    // Revoke after a delay to allow the window to load
    setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
    return w;
  };
  const printPoster = async (u: string, label: string) => {
    const dataUrl = await QRCode.toDataURL(u, { width: 720, margin: 2 });
    const safeName = escapeHtml(cafe?.name ?? "Cafe");
    const safeLabel = escapeHtml(label);
    const safeUrl = escapeHtml(u);
    openPrintWindow(`<html><head><title>${safeName} — ${safeLabel}</title>
      <style>body{font-family:'Helvetica Neue',system-ui,sans-serif;text-align:center;padding:80px 24px;color:#1a1a1a;background:#faf7f2}h1{font-size:42px;margin-bottom:8px;letter-spacing:-.02em}h2{font-size:18px;color:#7a6f5f;margin-top:0;font-weight:500}img{margin:36px auto;display:block;max-width:380px;border-radius:24px;box-shadow:0 10px 40px rgba(0,0,0,.08)}p{color:#9a8e7d;font-size:11px;font-family:'SF Mono',monospace;word-break:break-all;margin-top:20px}.footer{margin-top:48px;font-size:13px;color:#7a6f5f;font-weight:500}</style></head>
      <body><h1>${safeName}</h1><h2>Scan to order, book & earn rewards</h2><img src="${dataUrl}" alt="QR"/><p>${safeUrl}</p><div class="footer">Powered by CafeBoost</div><script>window.print()</script></body></html>`);
  };
  const copyLink = async (u: string) => {
    await navigator.clipboard.writeText(u);
    setCopied(true); toast.success("Link copied to clipboard"); setTimeout(() => setCopied(false), 1500);
  };

  const handleCreateTable = async () => {
    if (!cafe?.id) return;

    setIsCreating(true);
    try {
      await TableManagementService.createTable({
        cafeId: cafe.id,
        tableNumber: newTable.tableNumber,
        tableName: newTable.tableName || undefined,
        capacity: newTable.capacity,
        locationDescription: newTable.locationDescription || undefined,
        notes: newTable.notes || undefined
      });

      toast.success(`Table ${newTable.tableNumber} created`);
      setNewTable({
        tableNumber: "",
        tableName: "",
        capacity: 4,
        locationDescription: "",
        notes: ""
      });
      fetchTables();
    } catch (error) {
      logger.error("owner-qr", "Error creating table:", error);
      toast.error("Failed to create table");
    } finally {
      setIsCreating(false);
    }
  };

  const handleUpdateStatus = async (tableId: string, status: TableStatus) => {
    try {
      await TableManagementService.updateTableStatus({
        tableId,
        status
      });
      toast.success("Table status updated");
      fetchTables();
    } catch (error) {
      logger.error("owner-qr", "Error updating table status:", error);
      toast.error("Failed to update status");
    }
  };

  const handleDeleteTable = async (tableId: string) => {
    setDeleteTableId(tableId);
  };
  const handleDeleteTableConfirm = async () => {
    if (!deleteTableId) return;
    try {
      await TableManagementService.deleteTable(deleteTableId);
      toast.success("Table deleted");
      setDeleteTableId(null);
      fetchTables();
    } catch (error) {
      logger.error("owner-qr", "Error deleting table:", error);
      toast.error("Failed to delete table");
      setDeleteTableId(null);
    }
  };

  const getTableQRUrl = (table: Table) => {
    return `${qrUrl(slug, "main")}/table/${encodeURIComponent(table.table_number)}${campaignQ}`;
  };

  const downloadTableQR = async (table: Table) => {
    const url = getTableQRUrl(table);
    const dataUrl = await QRCode.toDataURL(url, { width: 1024, margin: 2 });
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = `${slug}-table-${table.table_number}-qr.png`;
    a.click();
    toast.success(`QR code for Table ${table.table_number} downloaded`);
  };

  const printTableQR = async (table: Table) => {
    const url = getTableQRUrl(table);
    const dataUrl = await QRCode.toDataURL(url, { width: 720, margin: 2 });
    const safeName = escapeHtml(cafe?.name ?? "Cafe");
    const safeTable = escapeHtml(table.table_number);
    const safeUrl = escapeHtml(url);
    openPrintWindow(`<html><head><title>${safeName} — Table ${safeTable} QR</title>
      <style>body{font-family:'Helvetica Neue',system-ui,sans-serif;text-align:center;padding:80px 24px;color:#1a1a1a;background:#faf7f2}h1{font-size:42px;margin-bottom:8px;letter-spacing:-.02em}h2{font-size:18px;color:#7a6f5f;margin-top:0;font-weight:500}img{margin:36px auto;display:block;max-width:380px;border-radius:24px;box-shadow:0 10px 40px rgba(0,0,0,.08)}p{color:#9a8e7d;font-size:11px;font-family:'SF Mono',monospace;word-break:break-all;margin-top:20px}.footer{margin-top:48px;font-size:13px;color:#7a6f5f;font-weight:500}</style></head>
      <body><h1>${safeName}</h1><h2>Table ${safeTable} • Scan to order</h2><img src="${dataUrl}" alt="QR"/><p>${safeUrl}</p><div class="footer">Powered by CafeBoost</div><script>window.print()</script></body></html>`);
  };

  const copyTableLink = async (table: Table) => {
    const url = getTableQRUrl(table);
    await navigator.clipboard.writeText(url);
    toast.success("Table link copied to clipboard");
  };

  const getStatusColor = (status: TableStatus) => {
    switch (status) {
      case "available": return "bg-success/15 text-success";
      case "occupied": return "bg-destructive/15 text-destructive";
      case "reserved": return "bg-warning/15 text-warning";
      case "cleaning": return "bg-blue-500/15 text-blue-600 dark:text-blue-400";
      case "out_of_service": return "bg-muted text-muted-foreground";
      default: return "bg-muted text-muted-foreground";
    }
  };

  const getStatusIcon = (status: TableStatus) => {
    switch (status) {
      case "available": return <CheckCircle className="w-4 h-4" />;
      case "occupied": return <Users className="w-4 h-4" />;
      case "reserved": return <Clock className="w-4 h-4" />;
      case "cleaning": return <RefreshCw className="w-4 h-4" />;
      case "out_of_service": return <XCircle className="w-4 h-4" />;
      default: return <TableIcon className="w-4 h-4" />;
    }
  };

  return (
    <OwnerLayout title="Cafe QR Code" subtitle="One premium QR — your customers' gateway to everything you offer.">
      <div className="max-w-xl mx-auto">
        <Card className="p-10 text-center bg-gradient-card border-border/60 shadow-elegant">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-accent-soft text-accent-foreground text-[11px] font-semibold mb-5">
            <Sparkles className="w-3 h-3" /> Your single cafe QR
          </div>
          <div className="bg-background p-5 rounded-3xl inline-block shadow-soft">
            <QRCanvas url={url} />
          </div>
          <h3 className="text-2xl font-bold mt-6">{cafe?.name ?? "Your Cafe"}</h3>
          <p className="text-sm text-muted-foreground mt-1.5">Menu · Book · Rewards · Orders — all in one scan</p>
          <p className="text-xs text-muted-foreground mt-4 font-mono break-all bg-muted/60 px-3 py-2 rounded-lg inline-block max-w-full">{url}</p>
          <div className="mt-3 max-w-sm">
            <label htmlFor="qr-campaign" className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
              Campaign tag <span className="font-normal normal-case">(optional)</span>
            </label>
            <Input
              id="qr-campaign"
              value={campaign}
              onChange={(e) => setCampaign(e.target.value)}
              placeholder="e.g. instagram-bio, flyer-jan"
              maxLength={40}
              className="mt-1.5"
            />
            <p className="text-[11px] text-muted-foreground mt-1">Scans of QRs with this tag are attributed to it in analytics — print a different tag per poster or channel.</p>
          </div>
          <div className="grid grid-cols-3 gap-2 mt-6">
            <Button variant="hero" size="sm" onClick={() => downloadPNG(url, "qr")}><Download className="w-3.5 h-3.5 mr-1" /> PNG</Button>
            <Button variant="outline" size="sm" onClick={() => printPoster(url, "Cafe QR")}><Printer className="w-3.5 h-3.5 mr-1" /> Poster</Button>
            <Button variant="outline" size="sm" onClick={() => copyLink(url)}>{copied ? <Check className="w-3.5 h-3.5 mr-1" /> : <Copy className="w-3.5 h-3.5 mr-1" />} {copied ? "Copied" : "Copy"}</Button>
          </div>
        </Card>

        {cafe?.table_ordering_enabled ? (
          <>
            <Card className="p-6 mt-6">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-base font-bold">Table-ordering QR</h3>
                  <p className="text-xs text-muted-foreground mt-0.5">Print one per table — orders arrive tagged.</p>
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs text-muted-foreground">Table</label>
                  <select
                    value={tableNo}
                    onChange={e => setTableNo(e.target.value)}
                    className="h-9 px-2 rounded-md border border-input bg-background text-sm text-center"
                  >
                    {tables.length === 0 && <option value="">No tables yet</option>}
                    {tables.map(t => (
                      <option key={t.id} value={t.table_number}>
                        {t.table_number}{t.table_name ? ` — ${t.table_name}` : ""} ({{available:"available",occupied:"occupied",reserved:"reserved",cleaning:"cleaning",out_of_service:"out of service"}[t.status] ?? t.status})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {tableUrl ? (
                <>
                  <div className="flex justify-center py-3"><QRCanvas url={tableUrl} size={160} /></div>
                  <div className="grid grid-cols-4 gap-2 mt-4">
                    <Button variant="outline" size="sm" onClick={() => downloadPNG(tableUrl, `table-${tableNo}`)}><Download className="w-3.5 h-3.5 mr-1" /> PNG</Button>
                    <Button variant="outline" size="sm" onClick={() => printPoster(tableUrl, `Table ${tableNo}`)}><Printer className="w-3.5 h-3.5 mr-1" /> Poster</Button>
                    <Button variant="outline" size="sm" onClick={() => copyLink(tableUrl)}><Copy className="w-3.5 h-3.5 mr-1" /> Copy</Button>
                    <Button variant="hero" size="sm" className="w-full" onClick={() => setShowTables(!showTables)}>
                      <TableIcon className="w-3.5 h-3.5 mr-1" /> {showTables ? "Hide Tables" : "Manage Tables"}
                    </Button>
                  </div>
                </>
              ) : (
                <p className="text-xs text-muted-foreground text-center py-4">
                  Add tables below first — QRs are only generated for tables that actually exist.
                </p>
              )}
            </Card>

            {/* Table Management Section */}
            {showTables && (
              <Card className="p-6 mt-6">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h3 className="text-base font-bold">Table Management</h3>
                    <p className="text-xs text-muted-foreground mt-0.5">Manage all tables, generate QR codes, and update status.</p>
                  </div>
                  <Dialog>
                    <DialogTrigger asChild>
                      <Button className="gap-2">
                        <Plus className="w-4 h-4" />
                        Add Table
                      </Button>
                    </DialogTrigger>
                    <DialogContent>
                      <DialogHeader>
                        <DialogTitle>Add New Table</DialogTitle>
                      </DialogHeader>
                      <div className="space-y-4">
                        <div className="space-y-2">
                          <Label htmlFor="tableNumber">Table Number *</Label>
                          <Input
                            id="tableNumber"
                            placeholder="e.g., T1, 12, A5"
                            value={newTable.tableNumber}
                            onChange={(e) => setNewTable({...newTable, tableNumber: e.target.value})}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="tableName">Table Name (Optional)</Label>
                          <Input
                            id="tableName"
                            placeholder="e.g., Window View, Corner Booth"
                            value={newTable.tableName}
                            onChange={(e) => setNewTable({...newTable, tableName: e.target.value})}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="capacity">Capacity</Label>
                          <Input
                            id="capacity"
                            type="number"
                            min="1"
                            max="20"
                            value={newTable.capacity}
                            onChange={(e) => setNewTable({...newTable, capacity: parseInt(e.target.value) || 4})}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="location">Location Description</Label>
                          <Input
                            id="location"
                            placeholder="e.g., Near entrance, Outdoor patio"
                            value={newTable.locationDescription}
                            onChange={(e) => setNewTable({...newTable, locationDescription: e.target.value})}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="notes">Notes</Label>
                          <Input
                            id="notes"
                            placeholder="Any special notes about this table"
                            value={newTable.notes}
                            onChange={(e) => setNewTable({...newTable, notes: e.target.value})}
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2 pt-4">
                        <Button variant="outline" onClick={() => document.querySelector('[data-state="open"] button[aria-label="Close"]')?.click()}>
                          Cancel
                        </Button>
                        <Button onClick={handleCreateTable} disabled={isCreating || !newTable.tableNumber}>
                          {isCreating ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                          Create Table
                        </Button>
                      </div>
                    </DialogContent>
                  </Dialog>
                </div>

                {tableLoading ? (
                  <div className="flex justify-center py-10">
                    <Loader2 className="w-6 h-6 animate-spin" />
                  </div>
                ) : tables.length === 0 ? (
                  <div className="text-center py-10 text-muted-foreground">
                    <TableIcon className="w-12 h-12 mx-auto mb-3 opacity-40" />
                    <p>No tables yet. Add your first table to start managing.</p>
                  </div>
                ) : (
                  <div className="space-y-3 mt-6">
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                      {tables.map((table) => (
                        <Card key={table.id} className="p-4">
                          <div className="flex justify-between items-start">
                            <div>
                              <div className="flex items-center gap-2">
                                <Badge className={getStatusColor(table.status)}>
                                  {getStatusIcon(table.status)}
                                  <span className="ml-1">{table.status}</span>
                                </Badge>
                                <span className="font-bold text-lg">#{table.table_number}</span>
                              </div>
                              {table.table_name && (
                                <p className="text-sm font-medium mt-1">{table.table_name}</p>
                              )}
                              <div className="flex items-center gap-2 mt-2 text-sm text-muted-foreground">
                                <Users className="w-3.5 h-3.5" />
                                <span>Capacity: {table.capacity}</span>
                                {table.location_description && (
                                  <>
                                    <MapPin className="w-3.5 h-3.5 ml-2" />
                                    <span>{table.location_description}</span>
                                  </>
                                )}
                              </div>
                              {table.notes && (
                                <p className="text-xs text-muted-foreground mt-2">{table.notes}</p>
                              )}
                            </div>
                            <div className="flex flex-col gap-1">
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => downloadTableQR(table)}
                                title="Download QR"
                              >
                                <Download className="w-4 h-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => printTableQR(table)}
                                title="Print QR"
                              >
                                <Printer className="w-4 h-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => copyTableLink(table)}
                                title="Copy Link"
                              >
                                <Copy className="w-4 h-4" />
                              </Button>
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-2 mt-4">
                            <Button
                              size="sm"
                              variant={table.status === 'available' ? 'default' : 'outline'}
                              onClick={() => handleUpdateStatus(table.id, 'available')}
                            >
                              Available
                            </Button>
                            <Button
                              size="sm"
                              variant={table.status === 'occupied' ? 'default' : 'outline'}
                              onClick={() => handleUpdateStatus(table.id, 'occupied')}
                            >
                              Occupied
                            </Button>
                            <Button
                              size="sm"
                              variant={table.status === 'reserved' ? 'default' : 'outline'}
                              onClick={() => handleUpdateStatus(table.id, 'reserved')}
                            >
                              Reserved
                            </Button>
                            <Button
                              size="sm"
                              variant="destructive"
                              onClick={() => handleDeleteTable(table.id)}
                              title="Delete table"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        </Card>
                      ))}
                    </div>
                  </div>
                )}
              </Card>
            )}
          </>
        ) : (
          <Card className="p-6 mt-6">
            <div className="text-center">
              <TableIcon className="w-12 h-12 mx-auto mb-4 text-muted-foreground" />
              <h3 className="text-base font-bold">Table ordering is disabled</h3>
              <p className="text-sm text-muted-foreground mt-1">
                Enable table ordering in Settings to generate per-table QR codes.
              </p>
            </div>
          </Card>
        )}
      </div>

      <AlertDialog open={!!deleteTableId} onOpenChange={(open) => { if (!open) setDeleteTableId(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete table?</AlertDialogTitle>
            <AlertDialogDescription>This will permanently remove the table and its QR code. This cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteTableConfirm}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </OwnerLayout>
  );
}
