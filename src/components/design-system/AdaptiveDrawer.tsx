import React, { type ReactNode } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle, DrawerDescription } from "@/components/ui/drawer";
import { useMediaQuery } from "@/hooks/useMediaQuery";

interface AdaptiveDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
}

export function AdaptiveDrawer({
  open,
  onOpenChange,
  title,
  description,
  children,
}: AdaptiveDrawerProps) {
  // Simple check for desktop/mobile. We can implement a hook.
  // Let's check if the hook exists or write useMediaQuery.
  const isDesktop = useMediaQuery("(min-width: 768px)");

  if (isDesktop) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent className="sm:max-w-md border-l border-border/80">
          <SheetHeader className="pb-4 border-b border-border/60">
            <SheetTitle className="font-display text-xl font-bold">{title}</SheetTitle>
            {description && <SheetDescription>{description}</SheetDescription>}
          </SheetHeader>
          <div className="py-6 h-[calc(100vh-8rem)] overflow-y-auto pr-2">{children}</div>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent className="max-h-[85vh] border-t border-border/80 rounded-t-[20px]">
        <div className="mx-auto w-12 h-1.5 rounded-full bg-muted-foreground/30 my-3 shrink-0" />
        <DrawerHeader className="text-left pb-4 border-b border-border/60">
          <DrawerTitle className="font-display text-xl font-bold">{title}</DrawerTitle>
          {description && <DrawerDescription>{description}</DrawerDescription>}
        </DrawerHeader>
        <div className="px-4 py-6 overflow-y-auto max-h-[calc(85vh-7rem)] pb-12">{children}</div>
      </DrawerContent>
    </Drawer>
  );
}
