import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, PlugZap, Unplug, User } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { formatDate, telegramApi, type ApiError } from "@/lib/api";
import { ConfirmDialog, StatusBadge } from "./shared";
import { TelegramConnectModal } from "./TelegramConnectModal";

export function TelegramAccountSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [connectModal, setConnectModal] = useState(false);

  const q = useQuery({
    queryKey: ["telegram-status"],
    queryFn: telegramApi.status,
    retry: false,
    refetchInterval: 3000,
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["telegram-status"] });
    qc.invalidateQueries({ queryKey: ["stats"] });
    qc.invalidateQueries({ queryKey: ["groups"] });
    qc.invalidateQueries({ queryKey: ["groups-all"] });
    qc.invalidateQueries({ queryKey: ["members"] });
  };

  const disconnect = useMutation({
    mutationFn: telegramApi.disconnectUserbot,
    onSuccess: () => {
      toast.success("Telegram hisobidan chiqildi va qurilmalar ro'yxatidan o'chirildi");
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });

  const offline = q.isError ? (q.error as ApiError).message : null;
  const ub = q.data?.userbot;
  const isConnected = ub?.status === "connected";

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="top"
          className="max-w-md mx-auto rounded-b-xl border-x border-b border-border bg-card p-4 shadow-xl"
        >
          <SheetHeader className="pb-2.5 border-b border-border/60">
            <div className="flex items-center justify-between pr-6">
              <SheetTitle className="flex items-center gap-2 text-sm sm:text-base font-semibold">
                <div className="grid size-7 place-items-center rounded-md bg-primary/15 text-primary shrink-0">
                  <User className="size-4" />
                </div>
                <span>Telegram Akkaunt</span>
              </SheetTitle>
              {ub?.status && <StatusBadge status={ub.status} />}
            </div>
          </SheetHeader>

          <div className="py-2.5 space-y-1 text-xs">
            <div className="flex items-center justify-between py-1.5 border-b border-border/40">
              <span className="text-muted-foreground">Akkaunt:</span>
              <span className="font-semibold text-foreground font-mono">
                {q.isLoading ? (
                  <Skeleton className="h-3.5 w-24 bg-muted" />
                ) : isConnected ? (
                  ub?.accountName ?? "—"
                ) : (
                  <span className="text-muted-foreground font-sans">Ulanmagan</span>
                )}
              </span>
            </div>

            <div className="flex items-center justify-between py-1.5 border-b border-border/40">
              <span className="text-muted-foreground">Oxirgi ulanish:</span>
              <span className="font-medium text-foreground">
                {q.isLoading ? (
                  <Skeleton className="h-3.5 w-32 bg-muted" />
                ) : isConnected ? (
                  formatDate(ub?.lastConnectedAt)
                ) : (
                  "—"
                )}
              </span>
            </div>

            {(offline ?? ub?.error) && (
              <p
                role="alert"
                className="mt-2 rounded border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
              >
                {offline ?? ub?.error}
              </p>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              size="sm"
              onClick={() => {
                onOpenChange(false);
                setTimeout(() => setConnectModal(true), 150);
              }}
              variant={isConnected ? "outline" : "default"}
              className="h-8 px-3 text-xs gap-1.5"
            >
              {isConnected ? (
                <>
                  <User className="size-3.5" />
                  <span>Almashtirish</span>
                </>
              ) : (
                <>
                  <PlugZap className="size-3.5" />
                  <span>Ulash</span>
                </>
              )}
            </Button>
            {isConnected && (
              <Button
                size="sm"
                variant="destructive"
                onClick={() => setConfirm(true)}
                disabled={disconnect.isPending}
                className="h-8 px-3 text-xs gap-1.5"
              >
                {disconnect.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Unplug className="size-3.5" />
                )}
                <span>Chiqish</span>
              </Button>
            )}
          </div>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Telegram hisobidan chiqmoqchimisiz?"
        description="Telegram sessiyasi to'liq bekor qilinadi va qurilmalar ro'yxatidan o'chiriladi. Qayta kirish uchun yangi kod talab qilinadi. To'plangan a'zolar bazada saqlanib qoladi."
        confirmLabel="Hisobdan chiqish"
        onConfirm={() => {
          disconnect.mutate();
          onOpenChange(false);
        }}
      />

      <TelegramConnectModal
        open={connectModal}
        onOpenChange={setConnectModal}
        onSuccess={refresh}
      />
    </>
  );
}
