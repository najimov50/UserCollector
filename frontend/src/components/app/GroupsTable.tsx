import { useEffect, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Info,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  RotateCw,
  Square,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDate, groupsApi, jobsApi, type Group } from "@/lib/api";
import {
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  Pagination,
  Panel,
  SearchInput,
  StatusBadge,
} from "./shared";

const TERMINAL = ["completed", "failed", "cancelled"];
const LIMIT = 10;

function JobIndicator({ jobId, onDone }: { jobId: string; onDone: () => void }) {
  const q = useQuery({
    queryKey: ["job", jobId],
    queryFn: () => jobsApi.get(jobId),
    refetchInterval: (query) =>
      query.state.data && TERMINAL.includes(query.state.data.status) ? false : 1500,
  });
  const status = q.data?.status;
  useEffect(() => {
    if (status && TERMINAL.includes(status)) {
      if (status === "completed") toast.success("A'zolarni yig'ish yakunlandi");
      else if (status === "cancelled") toast.info("A'zolarni yig'ish to'xtatildi");
      else toast.error(q.data?.message ?? `Xatolik yuz berdi`);
      onDone();
    }
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!q.isError) return;
    const t = setTimeout(onDone, 2000);
    return () => clearTimeout(t);
  }, [q.isError, onDone]);
  if (q.isError)
    return <span className="text-xs text-destructive">Jarayon holati mavjud emas</span>;
  return (
    <div className="flex min-w-32 flex-col gap-1">
      <StatusBadge status={status ?? "pending"} />
      {typeof q.data?.progress === "number" && (
        <Progress value={q.data.progress} className="h-1.5" aria-label="Sinxronlash jarayoni" />
      )}
      {q.data?.message && (
        <span
          className="text-xs text-muted-foreground truncate max-w-[200px]"
          title={q.data.message}
        >
          {q.data.message}
        </span>
      )}
    </div>
  );
}

export function GroupsTable({
  selectedGroupId,
  onSelectGroup,
}: {
  selectedGroupId: string;
  onSelectGroup: (id: string) => void;
}) {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [jobs, setJobs] = useState<Record<string, string>>({});

  const q = useQuery({
    queryKey: ["groups", { page, search }],
    queryFn: () => groupsApi.list({ page, limit: LIMIT, search }),
    placeholderData: keepPreviousData,
    retry: false,
    refetchInterval: 3000,
  });

  const activeJobsQuery = useQuery({
    queryKey: ["activeJobs"],
    queryFn: () => jobsApi.active(),
    refetchInterval: (query) => {
      const data = query.state.data;
      if (
        data?.isSyncAllRunning ||
        (data?.activeCount && data.activeCount > 0) ||
        Object.keys(jobs).length > 0
      ) {
        return 1200;
      }
      return 4000;
    },
  });

  const getJobForGroup = (g: Group) => {
    if (jobs[g.id]) return jobs[g.id];
    if (jobs[g.telegramId]) return jobs[g.telegramId];
    const remote = activeJobsQuery.data?.jobs?.find(
      (j) =>
        (j.groupId === g.id || j.telegramId === g.telegramId || j.groupId === g.telegramId) &&
        j.status === "running",
    );
    return remote?.id;
  };

  const sync = useMutation({
    mutationFn: (g: Group) => groupsApi.sync(g.id),
    onSuccess: (r, g) => {
      setJobs((j) => ({ ...j, [g.id]: r.jobId }));
      toast.info(`${g.name} guruhidan a'zolarni yig'ish boshlandi`);
      qc.invalidateQueries({ queryKey: ["activeJobs"] });
    },
    onError: (e) => toast.error(e.message),
  });

  const done = (gid: string, telegramId?: string) => {
    setJobs((prev) => {
      const next = { ...prev };
      delete next[gid];
      if (telegramId) delete next[telegramId];
      return next;
    });
    qc.invalidateQueries({ queryKey: ["activeJobs"] });
    qc.invalidateQueries({ queryKey: ["groups"] });
    qc.invalidateQueries({ queryKey: ["members"] });
    qc.invalidateQueries({ queryKey: ["stats"] });
  };

  const syncAllMutation = useMutation({
    mutationFn: () => groupsApi.syncAll(),
    onSuccess: (res) => {
      toast.success(res.message || "Barcha guruhlardan a'zolarni yig'ish boshlandi");
      qc.invalidateQueries({ queryKey: ["activeJobs"] });
      qc.invalidateQueries({ queryKey: ["groups"] });
      qc.invalidateQueries({ queryKey: ["stats"] });
    },
    onError: (e) => toast.error(e.message),
  });

  const stopAllMutation = useMutation({
    mutationFn: () => groupsApi.stopAll(),
    onSuccess: (res) => {
      setJobs({});
      toast.info(res.message || "Barcha yig'ish jarayonlari to'xtatildi");
      qc.invalidateQueries({ queryKey: ["activeJobs"] });
      qc.invalidateQueries({ queryKey: ["groups"] });
      qc.invalidateQueries({ queryKey: ["stats"] });
      qc.invalidateQueries({ queryKey: ["members"] });
    },
    onError: (e) => toast.error(e.message),
  });

  const stopSingleMutation = useMutation({
    mutationFn: async ({ groupId, jobId }: { groupId: string; jobId?: string }) => {
      if (jobId) {
        try {
          await jobsApi.cancel(jobId);
        } catch {}
      }
      return groupsApi.stop(groupId);
    },
    onSuccess: (_, { groupId, jobId }) => {
      if (jobId) {
        qc.setQueryData(["job", jobId], (prev: any) =>
          prev ? { ...prev, status: "cancelled", message: "Yig'ish to'xtatildi" } : prev,
        );
      }
      setJobs((prev) => {
        const next = { ...prev };
        delete next[groupId];
        return next;
      });
      toast.info("Guruhdan a'zolarni yig'ish to'xtatildi");
      qc.invalidateQueries({ queryKey: ["activeJobs"] });
      qc.invalidateQueries({ queryKey: ["groups"] });
      qc.invalidateQueries({ queryKey: ["stats"] });
      qc.invalidateQueries({ queryKey: ["members"] });
    },
    onError: (e) => toast.error(e.message),
  });

  const isAnySyncRunning = Boolean(
    Object.keys(jobs).length > 0 ||
    syncAllMutation.isPending ||
    stopAllMutation.isPending ||
    activeJobsQuery.data?.isSyncAllRunning ||
    (activeJobsQuery.data?.activeCount && activeJobsQuery.data.activeCount > 0),
  );

  const refreshMutation = useMutation({
    mutationFn: () => groupsApi.list({ page, limit: LIMIT, search, refresh: true }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["groups"] });
      qc.invalidateQueries({ queryKey: ["stats"] });
      toast.success("Guruhlar ro'yxati Telegramdan yangilandi");
    },
    onError: (e) => toast.error(e.message),
  });

  const items = q.data?.items ?? [];
  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          Mavjud Guruhlar{" "}
          <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
            {q.data ? q.data.total.toLocaleString() : "—"} ta
          </span>
        </span>
      }
      actions={
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto">
          <SearchInput
            label="Guruhlarni qidirish"
            placeholder="Guruh nomi..."
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            className="w-full sm:w-56"
          />
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <Button
              variant="outline"
              size="sm"
              onClick={() => refreshMutation.mutate()}
              disabled={refreshMutation.isPending || q.isFetching}
              className="flex-1 sm:flex-none h-9 text-xs sm:text-sm shrink-0"
            >
              <RefreshCw
                className={`size-3.5 sm:size-4 mr-1.5 ${refreshMutation.isPending || q.isFetching ? "animate-spin" : ""}`}
              />
              Yangilash
            </Button>
            {isAnySyncRunning ? (
              <Button
                size="sm"
                variant="destructive"
                onClick={() => stopAllMutation.mutate()}
                disabled={stopAllMutation.isPending}
                className="flex-1 sm:flex-none h-9 text-xs sm:text-sm shrink-0 font-medium shadow-sm transition-all"
                title="Barcha yig'ish jarayonlarini darhol to'xtatish"
              >
                {stopAllMutation.isPending ? (
                  <Loader2 className="size-3.5 sm:size-4 animate-spin mr-1.5" />
                ) : (
                  <Square className="size-3.5 sm:size-4 fill-current mr-1.5" />
                )}
                To'xtatish
              </Button>
            ) : (
              <Button
                size="sm"
                onClick={() => syncAllMutation.mutate()}
                disabled={syncAllMutation.isPending || q.isLoading}
                className="flex-1 sm:flex-none h-9 text-xs sm:text-sm shrink-0"
              >
                {syncAllMutation.isPending ? (
                  <Loader2 className="size-3.5 sm:size-4 animate-spin mr-1.5" />
                ) : (
                  <RotateCw className="size-3.5 sm:size-4 mr-1.5" />
                )}
                Sinxronlash
              </Button>
            )}
          </div>
        </div>
      }
    >
      {q.isLoading ? (
        <LoadingSkeleton />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={<Users className="size-5" />} title="Guruhlar topilmadi" />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Guruh nomi</TableHead>
                <TableHead>A'zolar soni</TableHead>
                <TableHead className="max-md:hidden">Telegram ID</TableHead>
                <TableHead className="max-sm:hidden">Turi</TableHead>
                <TableHead className="max-sm:hidden">A'zolar ko'rinishi</TableHead>
                <TableHead className="max-lg:hidden">Oxirgi sinxronlash</TableHead>
                <TableHead className="text-right">Amallar</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((g) => {
                const jobId = getJobForGroup(g);
                const selected = g.id === selectedGroupId || g.telegramId === selectedGroupId;
                const isThisGroupStopping =
                  stopSingleMutation.isPending &&
                  (stopSingleMutation.variables?.groupId === g.id ||
                    stopSingleMutation.variables?.jobId === jobId);

                return (
                  <TableRow key={g.id} data-state={selected ? "selected" : undefined}>
                    <TableCell className="font-medium text-xs sm:text-sm py-3">
                      <div className="flex items-center gap-1.5 sm:gap-2">
                        {selected && (
                          <CheckCircle2 className="size-3.5 sm:size-4 text-primary shrink-0" aria-label="Tanlangan" />
                        )}
                        <span className="line-clamp-2">{g.name}</span>
                      </div>
                      {/* Mobile meta row */}
                      <div className="sm:hidden mt-1 flex items-center gap-1.5 flex-wrap">
                        <StatusBadge status={g.memberVisibility} />
                        <span className="text-[11px] text-muted-foreground">• {g.type === "supergroup" ? "Superguruh" : "Guruh"}</span>
                      </div>
                      {g.limitationMessage && (
                        <p className="mt-1 flex items-start gap-1 text-[11px] sm:text-xs font-normal text-warning">
                          <Info className="mt-0.5 size-3 shrink-0" />
                          <span>{g.limitationMessage}</span>
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="text-xs sm:text-sm">
                      <div className="flex flex-col">
                        <span className="font-semibold text-foreground">
                          {typeof g.membersCount === "number" && g.membersCount > 0
                            ? `${g.membersCount.toLocaleString()} ta`
                            : typeof g.collectedCount === "number" && g.collectedCount > 0
                              ? `${g.collectedCount.toLocaleString()} ta`
                              : "—"}
                        </span>
                        {typeof g.collectedCount === "number" &&
                          g.collectedCount > 0 &&
                          typeof g.membersCount === "number" &&
                          g.collectedCount !== g.membersCount && (
                            <span className="text-[10px] sm:text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                              {g.collectedCount.toLocaleString()} yig'ilgan
                            </span>
                          )}
                        {typeof g.collectedCount === "number" &&
                          g.collectedCount > 0 &&
                          (!g.membersCount || g.collectedCount === g.membersCount) && (
                            <span className="text-[10px] sm:text-[11px] text-muted-foreground">yig'ilgan</span>
                          )}
                      </div>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground max-md:hidden">
                      {g.telegramId}
                    </TableCell>
                    <TableCell className="max-sm:hidden text-xs sm:text-sm">
                      {g.type === "supergroup" ? "Superguruh" : "Guruh"}
                    </TableCell>
                    <TableCell className="max-sm:hidden">
                      <StatusBadge status={g.memberVisibility} />
                    </TableCell>
                    <TableCell className="text-muted-foreground max-lg:hidden text-xs">
                      {formatDate(g.lastSyncedAt)}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1.5 sm:gap-2">
                        {jobId ? (
                          <div className="flex items-center gap-1.5 sm:gap-2">
                            <JobIndicator jobId={jobId} onDone={() => done(g.id, g.telegramId)} />
                            <Button
                              size="sm"
                              variant="destructive"
                              className="h-8 px-2 sm:px-2.5 text-xs shrink-0 font-medium shadow-sm"
                              onClick={() => stopSingleMutation.mutate({ groupId: g.id, jobId })}
                              disabled={isThisGroupStopping}
                              title="Ushbu guruhdan a'zolar yig'ishni darhol to'xtatish"
                            >
                              {isThisGroupStopping ? (
                                <Loader2 className="size-3.5 animate-spin sm:mr-1" />
                              ) : (
                                <Square className="size-3.5 fill-current sm:mr-1" />
                              )}
                              <span className="hidden sm:inline">To'xtatish</span>
                            </Button>
                          </div>
                        ) : (
                          <Button
                            size="sm"
                            variant="secondary"
                            className="h-8 px-2 sm:px-2.5 text-xs"
                            onClick={() => sync.mutate(g)}
                            disabled={sync.isPending && sync.variables?.id === g.id}
                          >
                            {sync.isPending && sync.variables?.id === g.id ? (
                              <Loader2 className="size-3.5 animate-spin mr-1" />
                            ) : (
                              <RotateCw className="size-3.5 mr-1" />
                            )}
                            <span className="hidden sm:inline">Sinxronlash</span>
                          </Button>
                        )}
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              size="icon"
                              variant="ghost"
                              className="size-8"
                              aria-label={`${g.name} uchun amallar`}
                            >
                              <MoreHorizontal className="size-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem
                              onClick={() => {
                                onSelectGroup(g.telegramId || g.id);
                                toast.success(`${g.name} guruhi tanlandi`);
                              }}
                            >
                              Guruhni tanlash va a'zolarni ko'rish
                            </DropdownMenuItem>
                            {jobId ? (
                              <DropdownMenuItem
                                className="text-destructive font-medium focus:text-destructive cursor-pointer"
                                onClick={() => stopSingleMutation.mutate({ groupId: g.id, jobId })}
                              >
                                <Square className="size-4 mr-2 fill-current" />
                                Yig'ishni to'xtatish
                              </DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem onClick={() => sync.mutate(g)}>
                                A'zolarni yig'ish (sinxronlash)
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem
                              onClick={() => {
                                navigator.clipboard?.writeText(g.telegramId);
                                toast.success("Telegram ID nusxalandi");
                              }}
                            >
                              Telegram ID nusxalash
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <Pagination page={page} limit={LIMIT} total={q.data?.total ?? 0} onPage={setPage} />
        </>
      )}
    </Panel>
  );
}
