import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, PlugZap, Unplug, User } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate, telegramApi, type ApiError } from "@/lib/api";
import { ConfirmDialog, StatusBadge } from "./shared";
import { TelegramConnectModal } from "./TelegramConnectModal";

function ConnectionCard({
  icon,
  title,
  status,
  loading,
  rows,
  error,
  actions,
}: {
  icon: ReactNode;
  title: string;
  status?: string | undefined;
  loading: boolean;
  rows: [string, ReactNode][];
  error?: string | null | undefined;
  actions: ReactNode;
}) {
  return (
    <div className="flex flex-col rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2 sm:gap-3 flex-wrap">
        <div className="flex items-center gap-2.5 sm:gap-3">
          <div className="grid size-9 sm:size-10 place-items-center rounded-lg bg-primary/15 text-primary shrink-0">
            {icon}
          </div>
          <h3 className="font-semibold text-sm sm:text-base">{title}</h3>
        </div>
        {status && <StatusBadge status={status} />}
      </div>
      <dl className="mt-4 space-y-2 text-xs sm:text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="truncate text-right font-medium">
              {loading ? <Skeleton className="h-4 w-24 bg-muted" /> : v}
            </dd>
          </div>
        ))}
      </dl>
      {error && (
        <p
          role="alert"
          className="mt-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs sm:text-sm text-destructive"
        >
          {error}
        </p>
      )}
      <div className="mt-4 sm:mt-5 flex flex-col sm:flex-row gap-2">{actions}</div>
    </div>
  );
}

export function ConnectionCards() {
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

  return (
    <div className="grid gap-4">
      <ConnectionCard
        icon={<User className="size-5" />}
        title="Telegram Akkaunt (Userbot)"
        loading={q.isLoading}
        status={ub?.status}
        rows={[
          ["Akkaunt", ub?.status === "connected" ? (ub?.accountName ?? "—") : "—"],
          ["Oxirgi ulanish", ub?.status === "connected" ? formatDate(ub?.lastConnectedAt) : "—"],
        ]}
        error={offline ?? ub?.error}
        actions={
          <>
            <Button
              size="sm"
              onClick={() => setConnectModal(true)}
              variant={ub?.status === "connected" ? "outline" : "default"}
              className="w-full sm:w-auto h-9 text-xs sm:text-sm justify-center"
            >
              {ub?.status === "connected" ? (
                <>
                  <User className="size-4 mr-1.5" /> Hisobni Almashtirish
                </>
              ) : (
                <>
                  <PlugZap className="size-4 mr-1.5" /> Hisobni Ulash
                </>
              )}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setConfirm(true)}
              disabled={disconnect.isPending || ub?.status !== "connected"}
              className="w-full sm:w-auto h-9 text-xs sm:text-sm justify-center"
            >
              {disconnect.isPending ? (
                <Loader2 className="size-4 animate-spin mr-1.5" />
              ) : (
                <Unplug className="size-4 mr-1.5" />
              )}{" "}
              Hisobdan Chiqish
            </Button>
          </>
        }
      />
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Telegram hisobidan chiqmoqchimisiz?"
        description="Telegram sessiyasi to'liq bekor qilinadi va qurilmalar ro'yxatidan o'chiriladi. Qayta kirish uchun yangi kod talab qilinadi. To'plangan a'zolar bazada saqlanib qoladi."
        confirmLabel="Hisobdan chiqish"
        onConfirm={() => disconnect.mutate()}
      />
      <TelegramConnectModal
        open={connectModal}
        onOpenChange={setConnectModal}
        onSuccess={refresh}
      />
    </div>
  );
}
