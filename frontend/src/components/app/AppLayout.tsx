import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Clock, Database, Globe2, Send, User, Users } from "lucide-react";
import { AppHeader } from "@/components/app/AppHeader";
import { TelegramAccountSheet } from "@/components/app/TelegramAccountSheet";
import { ProtectedRoute } from "@/components/app/ProtectedRoute";
import { StatCard, StatusBadge } from "@/components/app/shared";
import { dashboardApi, formatDate } from "@/lib/api";
import { cn } from "@/lib/utils";

function Stats() {
  const q = useQuery({
    queryKey: ["stats"],
    queryFn: dashboardApi.stats,
    retry: false,
    refetchInterval: 3000,
  });
  const d = q.data;
  const na = <span className="text-base font-medium text-muted-foreground">Mavjud emas</span>;
  const hint = q.isError ? "Server ma'lumotlari mavjud emas" : undefined;
  return (
    <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-4">
      <StatCard
        icon={<User className="size-3.5 sm:size-4" />}
        label="Telegram Hisob"
        loading={q.isLoading}
        hint={hint}
        value={d ? <StatusBadge status={d.userbotStatus} /> : na}
      />
      <StatCard
        icon={<Users className="size-3.5 sm:size-4" />}
        label="Guruhlar"
        loading={q.isLoading}
        hint={hint}
        value={d ? `${d.groupsCount.toLocaleString()} ta` : na}
      />
      <StatCard
        icon={<Database className="size-3.5 sm:size-4" />}
        label="Yig'ilgan a'zolar"
        loading={q.isLoading}
        hint={hint}
        value={d ? `${d.membersCount.toLocaleString()} ta` : na}
      />
      <StatCard
        icon={<Clock className="size-3.5 sm:size-4" />}
        label="Oxirgi sinxronlash"
        loading={q.isLoading}
        hint={hint}
        value={
          d ? (
            <span className="text-xs sm:text-base font-medium truncate block">
              {d.lastSyncAt ? formatDate(d.lastSyncAt) : "Hech qachon"}
            </span>
          ) : (
            na
          )
        }
      />
    </div>
  );
}

export function AppLayout({
  activeTab,
  children,
}: {
  activeTab: "my-groups" | "members" | "groups";
  children: ReactNode;
}) {
  const [showStats, setShowStats] = useState(false);
  const [showAccount, setShowAccount] = useState(false);

  return (
    <ProtectedRoute>
      <div className="min-h-screen bg-glow">
        <AppHeader
          showStats={showStats}
          onToggleStats={() => setShowStats((prev) => !prev)}
          isAccountOpen={showAccount}
          onToggleAccount={() => setShowAccount((prev) => !prev)}
        />
        <TelegramAccountSheet
          open={showAccount}
          onOpenChange={setShowAccount}
        />
        <main className="mx-auto max-w-7xl px-3 py-4 sm:px-6 sm:py-6">
          <div
            className={`grid transition-all duration-300 ease-out ${
              showStats
                ? "grid-rows-[1fr] opacity-100 mb-4 sm:mb-6"
                : "grid-rows-[0fr] opacity-0 mb-0 pointer-events-none"
            }`}
          >
            <div className="overflow-hidden">
              <Stats />
            </div>
          </div>

          {/* Sahifalar navigatsiya paneli (alohida sluglar bilan) */}
          <div className="mb-4 sm:mb-5">
            <div className="h-10 sm:h-11 w-full bg-card p-1 sm:w-auto grid grid-cols-3 sm:inline-flex rounded-xl border shadow-sm">
              <Link
                to="/my-groups"
                className={cn(
                  "inline-flex items-center justify-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-1.5 text-xs sm:text-sm font-medium rounded-lg transition-all truncate",
                  activeTab === "my-groups"
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                )}
              >
                <Send className="size-3.5 sm:size-4 shrink-0" />
                <span className="truncate">Guruhlarim</span>
              </Link>
              <Link
                to="/members"
                className={cn(
                  "inline-flex items-center justify-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-1.5 text-xs sm:text-sm font-medium rounded-lg transition-all truncate",
                  activeTab === "members"
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                )}
              >
                <Users className="size-3.5 sm:size-4 shrink-0" />
                <span className="truncate">A'zolar</span>
              </Link>
              <Link
                to="/groups"
                className={cn(
                  "inline-flex items-center justify-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-1.5 text-xs sm:text-sm font-medium rounded-lg transition-all truncate",
                  activeTab === "groups"
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                )}
              >
                <Globe2 className="size-3.5 sm:size-4 shrink-0" />
                <span className="truncate">Guruhlar</span>
              </Link>
            </div>
          </div>

          {/* Asosiy kontent */}
          <div>{children}</div>
        </main>
      </div>
    </ProtectedRoute>
  );
}
