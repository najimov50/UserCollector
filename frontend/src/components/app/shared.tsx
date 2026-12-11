import { useEffect, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Inbox,
  PlugZap,
  RotateCw,
  Search,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import type { ApiError } from "@/lib/api";

const tone: Record<string, string> = {
  connected: "bg-success/15 text-success border-success/30",
  completed: "bg-success/15 text-success border-success/30",
  visible: "bg-success/15 text-success border-success/30",
  running: "bg-primary/15 text-primary border-primary/30",
  pending: "bg-warning/15 text-warning border-warning/30",
  limited: "bg-warning/15 text-warning border-warning/30",
  error: "bg-destructive/15 text-destructive border-destructive/30",
  failed: "bg-destructive/15 text-destructive border-destructive/30",
  hidden: "bg-destructive/15 text-destructive border-destructive/30",
  cancelled: "bg-destructive/15 text-destructive border-destructive/30",
};

const statusLabels: Record<string, string> = {
  connected: "Ulangan",
  disconnected: "Uzilgan",
  completed: "Bajarildi",
  cancelled: "To'xtatildi",
  visible: "Ochiq",
  hidden: "Yashirin",
  limited: "Cheklangan",
  running: "Jarayonda",
  pending: "Kutilmoqda",
  failed: "Xatolik",
  error: "Xatolik",
  unknown: "Noma'lum",
  supergroup: "Superguruh",
  group: "Guruh",
  channel: "Kanal",
};

export function StatusBadge({ status, label }: { status?: string | null; label?: string }) {
  const s = status ?? "unknown";
  return (
    <Badge
      variant="outline"
      className={cn(
        "gap-1.5 font-medium",
        tone[s] ?? "bg-muted text-muted-foreground border-border",
      )}
    >
      <span className="size-1.5 rounded-full bg-current" />
      {label ?? statusLabels[s] ?? s}
    </Badge>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder,
  label,
  delay = 350,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  label: string;
  delay?: number;
  className?: string;
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  useEffect(() => {
    const t = setTimeout(() => v !== value && onChange(v.trim().slice(0, 100)), delay);
    return () => clearTimeout(t);
  }, [v]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={cn("relative w-full sm:max-w-xs", className)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        aria-label={label}
        value={v}
        onChange={(e) => setV(e.target.value)}
        placeholder={placeholder}
        className="pl-9 bg-surface"
      />
    </div>
  );
}

export function Pagination({
  page,
  limit,
  total,
  onPage,
}: {
  page: number;
  limit: number;
  total: number;
  onPage: (p: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / limit));
  return (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 border-t p-3 sm:px-4 sm:py-3 text-xs sm:text-sm text-muted-foreground">
      <span className="text-center sm:text-left">
        {page} / {pages}-sahifa · Jami {total.toLocaleString()} ta
      </span>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          className="h-8 px-2.5 sm:px-3 text-xs"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          aria-label="Oldingi sahifa"
        >
          <ChevronLeft className="size-4 mr-1 sm:mr-1.5" /> Oldingi
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-8 px-2.5 sm:px-3 text-xs"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
          aria-label="Keyingi sahifa"
        >
          Keyingi <ChevronRight className="size-4 ml-1 sm:ml-1.5" />
        </Button>
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  icon,
}: {
  title: string;
  description?: string;
  icon?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 sm:px-6 py-10 sm:py-14 text-center">
      <div className="mb-1 rounded-full bg-muted p-3 text-muted-foreground">
        {icon ?? <Inbox className="size-5" />}
      </div>
      <p className="font-semibold text-sm sm:text-base">{title}</p>
      {description && <p className="max-w-sm text-xs sm:text-sm text-muted-foreground">{description}</p>}
    </div>
  );
}

export function ErrorState({
  error,
  onRetry,
}: {
  error: ApiError | Error | null;
  onRetry?: () => void;
}) {
  const offline = (error as ApiError | null)?.kind === "backend_unavailable";
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 sm:px-6 py-10 sm:py-12 text-center">
      <div
        className={cn(
          "mb-1 rounded-full p-3",
          offline ? "bg-warning/15 text-warning" : "bg-destructive/15 text-destructive",
        )}
      >
        {offline ? <PlugZap className="size-5" /> : <AlertTriangle className="size-5" />}
      </div>
      <p className="font-semibold text-sm sm:text-base">
        {offline ? "Server bilan ulanish talab qilinadi" : "Nimadir noto'g'ri ketdi"}
      </p>
      <p className="max-w-sm text-xs sm:text-sm text-muted-foreground">{error?.message}</p>
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-2 h-8 text-xs" onClick={onRetry}>
          <RotateCw className="size-3.5 mr-1.5" /> Qayta urinish
        </Button>
      )}
    </div>
  );
}

export function LoadingSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-3 p-3 sm:p-4" aria-busy="true" aria-label="Yuklanmoqda">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-9 sm:h-10 w-full bg-muted" />
      ))}
    </div>
  );
}

export function StatCard({
  icon,
  label,
  value,
  loading,
  hint,
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  loading?: boolean;
  hint?: string | undefined;
}) {
  return (
    <div className="rounded-xl border bg-card p-3 sm:p-4 transition-colors hover:border-primary/40">
      <div className="flex items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-medium uppercase tracking-wide text-muted-foreground truncate">
        <span className="text-primary shrink-0">{icon}</span>
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-2 sm:mt-3 min-h-6 sm:min-h-7 text-base sm:text-xl font-semibold truncate">
        {loading ? <Skeleton className="h-6 sm:h-7 w-20 sm:w-24 bg-muted" /> : value}
      </div>
      {hint && <p className="mt-1 text-[11px] sm:text-xs text-muted-foreground truncate">{hint}</p>}
    </div>
  );
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Bekor qilish</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{confirmLabel}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function Panel({
  title,
  actions,
  children,
}: {
  title: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-col gap-3 border-b p-3 sm:p-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex items-center gap-2 flex-wrap min-w-0 pt-0.5">{title}</div>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}
