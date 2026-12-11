import { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Download,
  FileText,
  Loader2,
  RefreshCw,
  Trash2,
  UserSearch,
} from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDate, groupsApi, membersApi, type MemberQuery, type MemberSort } from "@/lib/api";
import { EmptyState, ErrorState, LoadingSkeleton, Pagination, Panel, SearchInput } from "./shared";

const LIMIT = 20;
const filterSchema = z.object({ search: z.string().max(100), groupId: z.string().max(64) });

function truncateText(str: string | null | undefined, max = 30): string {
  if (!str) return "—";
  const s = String(str).trim();
  return s.length > max ? s.slice(0, max) + "..." : s;
}

const COLS: { key: MemberSort; label: string; cls?: string }[] = [
  { key: "telegramUserId", label: "Telegram ID", cls: "max-md:hidden" },
  { key: "firstName", label: "Ism", cls: "max-sm:hidden" },
  { key: "lastName", label: "Familiya", cls: "max-sm:hidden" },
  { key: "username", label: "Username", cls: "max-sm:hidden" },
];

export function MembersTable({
  groupId,
  onGroupChange,
}: {
  groupId: string;
  onGroupChange: (id: string) => void;
}) {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<"all" | "username" | "phone" | "hidden">("all");
  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState<MemberSort>("collectedAt");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
  const filters = filterSchema.parse({ search, groupId });
  const query: MemberQuery = { page, limit: LIMIT, sortBy, sortOrder, filter: categoryFilter, ...filters };

  const groups = useQuery({
    queryKey: ["groups-all"],
    queryFn: () => groupsApi.list({ page: 1, limit: 100, search: "" }),
    retry: false,
    refetchInterval: 3000,
  });

  const q = useQuery({
    queryKey: ["members", query],
    queryFn: () => membersApi.list(query),
    placeholderData: keepPreviousData,
    retry: false,
    refetchInterval: 3000,
  });

  const expCsv = useMutation({
    mutationFn: () => membersApi.exportCsv({ ...filters, filter: categoryFilter }),
    onSuccess: () => toast.success("CSV fayl yuklab olindi"),
    onError: (e) => toast.error(`CSV yuklashda xatolik: ${e.message}`),
  });

  const expPdf = useMutation({
    mutationFn: () => membersApi.exportPdf({ ...filters, filter: categoryFilter }),
    onSuccess: () => toast.success("PDF fayl yuklab olindi"),
    onError: (e) => toast.error(`PDF yuklashda xatolik: ${e.message}`),
  });

  const deleteOne = useMutation({
    mutationFn: (id: string) => membersApi.deleteMember(id),
    onSuccess: () => {
      toast.success("Foydalanuvchi o'chirildi");
      qc.invalidateQueries({ queryKey: ["members"] });
      qc.invalidateQueries({ queryKey: ["stats"] });
    },
    onError: (e) => toast.error(`O'chirishda xatolik: ${e.message}`),
  });

  const deleteAll = useMutation({
    mutationFn: () => membersApi.deleteMembers({ groupId, filter: categoryFilter }),
    onSuccess: (res) => {
      toast.success(res.message || "Foydalanuvchilar tozalandi");
      qc.invalidateQueries({ queryKey: ["members"] });
      qc.invalidateQueries({ queryKey: ["stats"] });
    },
    onError: (e) => toast.error(`Tozalashda xatolik: ${e.message}`),
  });

  const sort = (k: MemberSort) => {
    if (sortBy === k) setSortOrder((o) => (o === "asc" ? "desc" : "asc"));
    else {
      setSortBy(k);
      setSortOrder("asc");
    }
    setPage(1);
  };

  const SortIcon = ({ k }: { k: MemberSort }) =>
    sortBy !== k ? (
      <ArrowUpDown className="size-3.5 opacity-50" />
    ) : sortOrder === "asc" ? (
      <ArrowUp className="size-3.5" />
    ) : (
      <ArrowDown className="size-3.5" />
    );

  const SortHead = ({
    k,
    label,
    cls,
  }: {
    k: MemberSort;
    label: string;
    cls?: string | undefined;
  }) => (
    <TableHead
      className={cls}
      aria-sort={sortBy === k ? (sortOrder === "asc" ? "ascending" : "descending") : "none"}
    >
      <button
        className="inline-flex items-center gap-1 rounded hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => sort(k)}
      >
        {label}
        <SortIcon k={k} />
      </button>
    </TableHead>
  );

  const items = q.data?.items ?? [];
  const stats = q.data?.stats;

  const activeGroup = groups.data?.items.find((g) => g.id === groupId || g.telegramId === groupId);
  const currentSelectValue = activeGroup ? (activeGroup.telegramId || activeGroup.id) : (groupId || "all");

  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          A'zolar Ro'yxati{" "}
          <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
            {q.data ? q.data.total.toLocaleString() : "—"} jami
          </span>
        </span>
      }
      actions={
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto">
          <SearchInput
            label="Qidirish"
            placeholder="Ism, username yoki telefon..."
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            className="w-full sm:w-48 md:w-56 lg:w-64 min-w-0"
          />
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <Select
              value={currentSelectValue}
              onValueChange={(v) => {
                onGroupChange(v === "all" ? "" : v);
                setPage(1);
              }}
            >
              <SelectTrigger className="flex-1 sm:w-40 md:w-44 lg:w-48 bg-surface shrink-0 h-9 text-xs sm:text-sm" aria-label="Guruh bo'yicha">
                <SelectValue placeholder="Barcha guruhlar" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Barcha guruhlar</SelectItem>
                {groups.data?.items.map((g) => (
                  <SelectItem key={g.id} value={g.telegramId || g.id}>
                    {g.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="sm"
              onClick={() => q.refetch()}
              disabled={q.isFetching}
              className="h-9 text-xs sm:text-sm shrink-0 px-2.5 sm:px-3"
            >
              <RefreshCw className={`size-3.5 sm:size-4 mr-1 sm:mr-1.5 ${q.isFetching ? "animate-spin" : ""}`} /> Yangilash
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-2.5 border-b bg-card/40 p-3 sm:px-4 sm:py-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 scrollbar-none">
          <Button
            type="button"
            size="sm"
            variant={categoryFilter === "all" ? "default" : "outline"}
            className="h-7 sm:h-8 text-xs shrink-0 px-2.5 sm:px-3"
            onClick={() => {
              setCategoryFilter("all");
              setPage(1);
            }}
          >
            Barchasi {stats ? `(${stats.total})` : ""}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={categoryFilter === "username" ? "default" : "outline"}
            className="h-7 sm:h-8 text-xs shrink-0 px-2.5 sm:px-3"
            onClick={() => {
              setCategoryFilter("username");
              setPage(1);
            }}
          >
            Username bor {stats ? `(${stats.withUsername})` : ""}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={categoryFilter === "phone" ? "default" : "outline"}
            className="h-7 sm:h-8 text-xs shrink-0 px-2.5 sm:px-3"
            onClick={() => {
              setCategoryFilter("phone");
              setPage(1);
            }}
          >
            Telefon bor {stats ? `(${stats.withPhone})` : ""}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={categoryFilter === "hidden" ? "default" : "outline"}
            className="h-7 sm:h-8 text-xs shrink-0 px-2.5 sm:px-3"
            onClick={() => {
              setCategoryFilter("hidden");
              setPage(1);
            }}
          >
            Yashirilgan {stats ? `(${stats.hidden})` : ""}
          </Button>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 justify-end w-full sm:w-auto">
          <Button
            size="sm"
            variant="default"
            onClick={() => expPdf.mutate()}
            disabled={expPdf.isPending || items.length === 0}
            className="h-7 sm:h-8 text-xs bg-emerald-600 hover:bg-emerald-700 text-white flex-1 sm:flex-none justify-center px-2.5 sm:px-3"
          >
            {expPdf.isPending ? (
              <Loader2 className="size-3.5 sm:size-4 animate-spin mr-1" />
            ) : (
              <FileText className="size-3.5 sm:size-4 mr-1" />
            )}{" "}
            PDF
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => expCsv.mutate()}
            disabled={expCsv.isPending || items.length === 0}
            className="h-7 sm:h-8 text-xs flex-1 sm:flex-none justify-center px-2.5 sm:px-3"
          >
            {expCsv.isPending ? (
              <Loader2 className="size-3.5 sm:size-4 animate-spin mr-1" />
            ) : (
              <Download className="size-3.5 sm:size-4 mr-1" />
            )}{" "}
            CSV
          </Button>
          {items.length > 0 && (
            <Button
              size="sm"
              variant="destructive"
              onClick={() => {
                if (confirm("Tanlangan filtrdagi barcha a'zolarni o'chirishni tasdiqlaysizmi?")) {
                  deleteAll.mutate();
                }
              }}
              disabled={deleteAll.isPending}
              className="h-7 sm:h-8 text-xs flex-1 sm:flex-none justify-center px-2.5 sm:px-3"
            >
              <Trash2 className="size-3.5 sm:size-4 mr-1" /> Tozalash
            </Button>
          )}
        </div>
      </div>
      {q.isLoading ? (
        <LoadingSkeleton rows={8} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<UserSearch className="size-5" />}
          title="A'zolar topilmadi"
        />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="sm:hidden">Foydalanuvchi</TableHead>
                {COLS.map((c) => (
                  <SortHead key={c.key} k={c.key} label={c.label} cls={c.cls} />
                ))}
                <TableHead>Telefon</TableHead>
                <TableHead className="max-sm:hidden">Toifasi</TableHead>
                <TableHead className="max-lg:hidden">Guruh</TableHead>
                <SortHead k="collectedAt" label="Sana" cls="max-md:hidden" />
                <TableHead className="text-right">Amal</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((m) => (
                <TableRow key={m.id}>
                  {/* Mobile combined column */}
                  <TableCell className="sm:hidden py-2.5">
                    <div className="font-medium text-xs truncate max-w-[140px]">
                      {[m.firstName, m.lastName].filter(Boolean).join(" ") || "Noma'lum"}
                    </div>
                    <div className="text-[11px] font-mono text-primary truncate max-w-[140px] mt-0.5">
                      {m.username ? `@${m.username}` : <span className="text-muted-foreground">Username yo'q</span>}
                    </div>
                  </TableCell>

                  <TableCell className="font-mono text-xs text-muted-foreground max-md:hidden">
                    {m.telegramUserId}
                  </TableCell>
                  <TableCell className="max-sm:hidden font-medium max-w-[200px] truncate" title={m.firstName ?? ""}>
                    {truncateText(m.firstName, 30)}
                  </TableCell>
                  <TableCell className="max-sm:hidden max-w-[200px] truncate" title={m.lastName ?? ""}>
                    {truncateText(m.lastName, 30)}
                  </TableCell>
                  <TableCell className="max-sm:hidden text-primary font-mono text-xs max-w-[160px] truncate" title={m.username ? `@${m.username}` : ""}>
                    {m.username ? `@${truncateText(m.username, 30)}` : "—"}
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {m.phone ? (
                      <span className="text-emerald-600 dark:text-emerald-400 font-medium">+{m.phone}</span>
                    ) : (
                      <span className="sm:hidden text-muted-foreground text-[11px]">Yashirilgan</span>
                    )}
                    {!m.phone && <span className="hidden sm:inline text-muted-foreground">—</span>}
                  </TableCell>
                  <TableCell className="max-sm:hidden">
                    {m.category === "phone" ? (
                      <span className="inline-flex items-center rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                        Telefon bor
                      </span>
                    ) : m.category === "username" ? (
                      <span className="inline-flex items-center rounded-full bg-blue-500/10 px-2 py-0.5 text-xs font-medium text-blue-600 dark:text-blue-400">
                        Username bor
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                        Yashirilgan
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="max-lg:hidden text-xs">{m.sourceGroup?.name ?? "—"}</TableCell>
                  <TableCell className="text-muted-foreground max-md:hidden text-xs">
                    {formatDate(m.collectedAt)}
                  </TableCell>
                  <TableCell className="text-right py-2.5">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7 sm:size-8 text-destructive hover:bg-destructive/10"
                      title="Foydalanuvchini o'chirish"
                      onClick={() => {
                        if (confirm("Haqiqatan ham ushbu a'zoni o'chirmoqchimisiz?")) {
                          deleteOne.mutate(m.id);
                        }
                      }}
                      disabled={deleteOne.isPending}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pagination page={page} limit={LIMIT} total={q.data?.total ?? 0} onPage={setPage} />
        </>
      )}
    </Panel>
  );
}

