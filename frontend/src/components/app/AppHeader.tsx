import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { BarChart3, Loader2, LogOut, Send, User } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { authApi, telegramApi } from "@/lib/api";
import { cn } from "@/lib/utils";

export function AppLogo({ size = "md" }: { size?: "md" | "lg" }) {
  const box = size === "lg" ? "size-14 rounded-2xl" : "size-9 rounded-lg";
  const ic = size === "lg" ? "size-7" : "size-4";
  return (
    <div
      className={`${box} grid place-items-center bg-primary text-primary-foreground shadow-lg shadow-primary/20`}
    >
      <Send className={`${ic} -translate-x-px`} />
    </div>
  );
}

export function AppHeader({
  showStats = false,
  onToggleStats,
  onToggleAccount,
  isAccountOpen = false,
}: {
  showStats?: boolean;
  onToggleStats?: () => void;
  onToggleAccount?: () => void;
  isAccountOpen?: boolean;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();

  const tgStatus = useQuery({
    queryKey: ["telegram-status"],
    queryFn: telegramApi.status,
    retry: false,
    refetchInterval: 4000,
  });

  const ub = tgStatus.data?.userbot;
  const isConnected = ub?.status === "connected";

  const logout = useMutation({
    mutationFn: authApi.logout,
    onSuccess: () => {
      qc.clear();
      navigate({ to: "/login" });
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur">
      <div className="mx-auto flex h-14 sm:h-16 max-w-7xl items-center justify-between gap-2 sm:gap-3 px-3 sm:px-6">
        <div className="flex items-center gap-2.5 sm:gap-3">
          <AppLogo />
          <span className="font-bold text-sm sm:text-base tracking-tight text-foreground">UserCollect</span>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2">
          {/* 1. Statistika tugmasi */}
          {onToggleStats && (
            <Button
              variant="outline"
              size="sm"
              className={cn(
                "h-8 sm:h-9 px-2.5 sm:px-3 text-xs sm:text-sm gap-1.5 transition-colors",
                showStats && "border-primary/50 bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary"
              )}
              onClick={onToggleStats}
              aria-expanded={showStats}
              title="Statistikani ko'rish / yashirish"
            >
              <BarChart3 className="size-3.5 sm:size-4" />
              <span className="hidden sm:inline">Statistika</span>
            </Button>
          )}

          {/* 2. Telegram Akkaunt (Userbot) tugmasi - Statistika va Chiqish o'rtasida */}
          {onToggleAccount && (
            <Button
              variant="outline"
              size="sm"
              className={cn(
                "h-8 sm:h-9 px-2.5 sm:px-3 text-xs sm:text-sm gap-1.5 transition-colors",
                isConnected
                  ? isAccountOpen
                    ? "border-emerald-500/60 bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25 hover:text-emerald-500"
                    : "border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 hover:text-emerald-500"
                  : isAccountOpen
                  ? "border-border bg-muted text-muted-foreground"
                  : "border-border text-muted-foreground hover:text-foreground hover:bg-muted/50"
              )}
              onClick={onToggleAccount}
              aria-expanded={isAccountOpen}
              title="Telegram Akkaunt (Userbot) boshqaruvi"
            >
              <User className="size-3.5 sm:size-4 shrink-0" />
              <span className="hidden sm:inline">
                {ub?.accountName ? `@${ub.accountName.replace(/^@/, "")}` : "Telegram Akkaunt"}
              </span>
              <span className="sm:hidden">Akkaunt</span>
            </Button>
          )}

          {/* 3. Chiqish tugmasi */}
          <Button
            variant="outline"
            size="sm"
            className="h-8 sm:h-9 px-2.5 sm:px-3 text-xs sm:text-sm"
            onClick={() => logout.mutate()}
            disabled={logout.isPending}
          >
            {logout.isPending ? (
              <Loader2 className="size-3.5 sm:size-4 animate-spin mr-0 sm:mr-1.5" />
            ) : (
              <LogOut className="size-3.5 sm:size-4 mr-0 sm:mr-1.5" />
            )}
            <span className="hidden sm:inline">Chiqish</span>
          </Button>
        </div>
      </div>
    </header>
  );
}
