import { useState, useEffect, useRef } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ExternalLink,
  FileText,
  Globe2,
  Loader2,
  MapPin,
  RefreshCw,
  Send,
  Square,
  Trash2,
  Users,
  Copy,
  Sparkles,
  Tag,
  MessageSquare,
  MessageSquareOff,
  RotateCcw,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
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
import { Badge } from "@/components/ui/badge";
import {
  formatDate,
  regionGroupsApi,
  GROUP_CATEGORIES,
  type Region,
  type RegionGroup,
  type RegionGroupsQuery,
  type GroupCategoryKey,
} from "@/lib/api";
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  Pagination,
  Panel,
  SearchInput,
} from "./shared";

const LIMIT = 15;

export function RegionGroupsTable() {
  const qc = useQueryClient();
  const [selectedRegion, setSelectedRegion] = useState<string>("all");
  const [selectedDistrict, setSelectedDistrict] = useState<string>("all");
  const [selectedCategory, setSelectedCategory] = useState<GroupCategoryKey>("all");
  const [writeStatus, setWriteStatus] = useState<"all" | "open" | "closed">("all");
  const [search, setSearch] = useState<string>("");
  const [page, setPage] = useState<number>(1);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const lastFinishedJobRef = useRef<string | null>(null);

  // Viloyatlar ro'yxatini olish
  const regionsQuery = useQuery({
    queryKey: ["regions-list"],
    queryFn: regionGroupsApi.getRegions,
    staleTime: Infinity,
  });

  const regions: Region[] = regionsQuery.data?.regions ?? [];
  const currentRegion = regions.find((r) => r.key === selectedRegion);
  const currentDistrict = currentRegion?.districts.find((d) => d.key === selectedDistrict);

  // Guruh yig'ish jarayoni holatini kuzatish
  const collectStatusQuery = useQuery({
    queryKey: ["region-collect-status"],
    queryFn: regionGroupsApi.collectStatus,
    refetchInterval: (query) =>
      query.state.data?.job?.status === "running" ? 1200 : 5000,
    retry: false,
  });

  const activeJob = collectStatusQuery.data?.job ?? null;
  const isCollecting = activeJob?.status === "running";

  useEffect(() => {
    if (!activeJob) return;
    if (
      (activeJob.status === "completed" || activeJob.status === "failed") &&
      lastFinishedJobRef.current !== `${activeJob.id}_${activeJob.status}`
    ) {
      lastFinishedJobRef.current = `${activeJob.id}_${activeJob.status}`;
      if (activeJob.status === "completed") {
        toast.success(activeJob.message || "Guruhlarni yig'ish yakunlandi!");
      } else {
        toast.error(activeJob.message || "Guruh yig'ishda xatolik yuz berdi");
      }
      qc.invalidateQueries({ queryKey: ["region-groups"] });
    }
  }, [activeJob, qc]);

  // Guruhlar ro'yxatini olish (bazadan)
  const queryParams: RegionGroupsQuery = {
    regionKey: selectedRegion !== "all" ? selectedRegion : undefined,
    districtKey: selectedDistrict !== "all" ? selectedDistrict : undefined,
    category: selectedCategory !== "all" ? selectedCategory : undefined,
    writeStatus: writeStatus !== "all" ? writeStatus : undefined,
    search: search.trim() ? search.trim() : undefined,
    page,
    limit: LIMIT,
  };

  const groupsQuery = useQuery({
    queryKey: ["region-groups", queryParams],
    queryFn: () => regionGroupsApi.list(queryParams),
    placeholderData: keepPreviousData,
    refetchInterval: isCollecting ? 2000 : 5000,
  });

  // Guruh yig'ishni boshlash
  const startCollectMutation = useMutation({
    mutationFn: () =>
      regionGroupsApi.startCollect({
        regionKey: selectedRegion,
        districtKey: selectedDistrict !== "all" ? selectedDistrict : null,
        category: selectedCategory !== "all" ? selectedCategory : undefined,
      }),
    onSuccess: (res) => {
      toast.info(res.job?.message || "Telegramdan guruhlarni yig'ish boshlandi");
      qc.invalidateQueries({ queryKey: ["region-collect-status"] });
    },
    onError: (err: any) => {
      toast.error(err.message || "Guruh yig'ishni boshlab bo'lmadi");
    },
  });

  // Guruh yig'ishni to'xtatish
  const stopCollectMutation = useMutation({
    mutationFn: () => regionGroupsApi.stopCollect(),
    onSuccess: () => {
      toast.info("Guruh yig'ish to'xtatildi");
      qc.invalidateQueries({ queryKey: ["region-collect-status"] });
      qc.invalidateQueries({ queryKey: ["region-groups"] });
    },
    onError: (err: any) => {
      toast.error(err.message || "To'xtatishda xatolik yuz berdi");
    },
  });

  // PDF yuklab olish - aynan tanlangan barcha filtrlar bilan
  const exportPdfMutation = useMutation({
    mutationFn: () =>
      regionGroupsApi.exportPdf({
        regionKey: selectedRegion !== "all" ? selectedRegion : undefined,
        districtKey: selectedDistrict !== "all" ? selectedDistrict : undefined,
        category: selectedCategory !== "all" ? selectedCategory : undefined,
        writeStatus: writeStatus !== "all" ? writeStatus : undefined,
        search: search.trim() ? search.trim() : undefined,
      }),
    onSuccess: () => {
      toast.success("Filtr bo'yicha guruhlar PDF fayli yuklab olindi");
    },
    onError: (err: any) => {
      toast.error(err.message || "PDF yuklashda xatolik yuz berdi");
    },
  });

  // Filtr bo'yicha yoki barcha guruhlarni o'chirish
  const clearGroupsMutation = useMutation({
    mutationFn: () =>
      regionGroupsApi.deleteAll({
        regionKey: selectedRegion !== "all" ? selectedRegion : undefined,
        districtKey: selectedDistrict !== "all" ? selectedDistrict : undefined,
      }),
    onSuccess: (res) => {
      toast.success(res.message || "Guruhlar o'chirildi");
      setPage(1);
      qc.invalidateQueries({ queryKey: ["region-groups"] });
    },
    onError: (err: any) => {
      toast.error(err.message || "O'chirishda xatolik yuz berdi");
    },
  });

  // Bitta guruhni o'chirish
  const deleteMutation = useMutation({
    mutationFn: (id: string) => regionGroupsApi.deleteGroup(id),
    onSuccess: () => {
      toast.success("Guruh ro'yxatdan o'chirildi");
      qc.invalidateQueries({ queryKey: ["region-groups"] });
    },
    onError: (err: any) => {
      toast.error(err.message || "O'chirishda xatolik yuz berdi");
    },
  });

  const items: RegionGroup[] = groupsQuery.data?.groups ?? [];
  const total: number = groupsQuery.data?.total ?? 0;

  const handleRegionChange = (val: string) => {
    setSelectedRegion(val);
    setSelectedDistrict("all");
    setPage(1);
  };

  const handleDistrictChange = (val: string) => {
    setSelectedDistrict(val);
    setPage(1);
  };

  const handleCategoryChange = (val: string) => {
    setSelectedCategory(val as GroupCategoryKey);
    setPage(1);
  };

  const handleWriteStatusChange = (val: "all" | "open" | "closed") => {
    setWriteStatus(val);
    setPage(1);
  };

  const handleSearchChange = (val: string) => {
    setSearch(val);
    setPage(1);
  };

  const handleResetFilters = () => {
    setSelectedRegion("all");
    setSelectedDistrict("all");
    setSelectedCategory("all");
    setWriteStatus("all");
    setSearch("");
    setPage(1);
  };

  const isFiltered =
    selectedRegion !== "all" ||
    selectedDistrict !== "all" ||
    selectedCategory !== "all" ||
    writeStatus !== "all" ||
    search.trim() !== "";

  const copyToClipboard = (text: string) => {
    if (navigator?.clipboard) {
      navigator.clipboard.writeText(text);
      toast.success("Havola nusxalandi!");
    }
  };

  const filterLabel =
    selectedRegion !== "all"
      ? currentDistrict
        ? `${currentRegion?.name} (${currentDistrict.name})`
        : currentRegion?.name || selectedRegion
      : null;

  const activeCatObj = GROUP_CATEGORIES.find((c) => c.key === selectedCategory);

  const hasDistricts = Boolean(currentRegion && currentRegion.districts.length > 0);

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* 1. BLOKDAN TEPADA: Filtrlar va Qidiruv qatori */}
      <div className="rounded-xl border bg-card/60 p-2.5 sm:p-3 shadow-sm backdrop-blur space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Qidiruv inputi */}
          <div className="flex-1 min-w-[200px]">
            <SearchInput
              value={search}
              onChange={handleSearchChange}
              placeholder="Guruh nomi yoki @username..."
              label="Guruhlarni qidirish"
              className="w-full sm:max-w-none"
            />
          </div>

          {/* Viloyat */}
          <div className="w-[170px] sm:w-[190px]">
            <Select value={selectedRegion} onValueChange={handleRegionChange}>
              <SelectTrigger
                className="w-full bg-surface h-9 text-xs sm:text-sm px-3 gap-2"
                aria-label="Viloyat tanlash"
              >
                <div className="flex items-center gap-1.5 truncate">
                  <MapPin className="size-3.5 text-primary shrink-0" />
                  <SelectValue placeholder="Barcha viloyatlar" />
                </div>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Barcha viloyatlar</SelectItem>
                {regions.map((r) => (
                  <SelectItem key={r.key} value={r.key}>
                    {r.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Tuman (agar viloyat tanlangan bo'lsa) */}
          {hasDistricts && (
            <div className="w-[150px] sm:w-[170px]">
              <Select value={selectedDistrict} onValueChange={handleDistrictChange}>
                <SelectTrigger
                  className="w-full bg-surface h-9 text-xs sm:text-sm px-3 gap-2"
                  aria-label="Tuman tanlash"
                >
                  <SelectValue placeholder="Barcha tumanlar" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Barcha tumanlar</SelectItem>
                  {currentRegion?.districts.map((d) => (
                    <SelectItem key={d.key} value={d.key}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Soha / Kategoriya filter */}
          <div className="w-[160px] sm:w-[180px]">
            <Select value={selectedCategory} onValueChange={handleCategoryChange}>
              <SelectTrigger
                className="w-full bg-surface h-9 text-xs sm:text-sm px-3 gap-2"
                aria-label="Soha tanlash"
              >
                <div className="flex items-center gap-1.5 truncate">
                  <Tag className="size-3.5 text-primary shrink-0" />
                  <SelectValue placeholder="Barcha sohalar" />
                </div>
              </SelectTrigger>
              <SelectContent className="max-h-80">
                {GROUP_CATEGORIES.map((cat) => (
                  <SelectItem key={cat.key} value={cat.key}>
                    <span className="flex items-center gap-2">
                      <span>{cat.icon}</span>
                      <span>{cat.label}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Yozish holati filter (Hammasi, Ochiq, Yopiq) */}
          <div className="w-[140px] sm:w-[150px]">
            <Select value={writeStatus} onValueChange={(val) => handleWriteStatusChange(val as "all" | "open" | "closed")}>
              <SelectTrigger
                className="w-full bg-surface h-9 text-xs sm:text-sm px-3 gap-2"
                aria-label="Yozish holati"
              >
                <div className="flex items-center gap-1.5 truncate">
                  {writeStatus === "open" ? (
                    <MessageSquare className="size-3.5 text-emerald-500 shrink-0" />
                  ) : writeStatus === "closed" ? (
                    <MessageSquareOff className="size-3.5 text-destructive shrink-0" />
                  ) : (
                    <MessageSquare className="size-3.5 text-muted-foreground shrink-0" />
                  )}
                  <span>
                    {writeStatus === "open"
                      ? "Ochiq"
                      : writeStatus === "closed"
                      ? "Yopiq"
                      : "Barcha guruhlar"}
                  </span>
                </div>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">
                  <span className="flex items-center gap-2">
                    <span className="text-muted-foreground">🌐</span>
                    <span>Barcha guruhlar</span>
                  </span>
                </SelectItem>
                <SelectItem value="open">
                  <span className="flex items-center gap-2">
                    <MessageSquare className="size-3.5 text-emerald-500" />
                    <span>Ochiq</span>
                  </span>
                </SelectItem>
                <SelectItem value="closed">
                  <span className="flex items-center gap-2">
                    <MessageSquareOff className="size-3.5 text-destructive" />
                    <span>Yopiq</span>
                  </span>
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Filtrlarni tozalash tugmasi */}
          {isFiltered && (
            <Button
              variant="ghost"
              size="sm"
              onClick={handleResetFilters}
              className="h-9 px-2.5 text-xs text-muted-foreground hover:text-foreground gap-1.5 shrink-0"
              title="Filtrlarni tozalash"
            >
              <RotateCcw className="size-3.5" />
              <span className="hidden sm:inline">Tozalash</span>
            </Button>
          )}
        </div>
      </div>

      {/* 2. ASOSIY BLOK: Guruhlar sarlavhasi (chapda) va Tugmalar (o'ngda) */}
      <Panel
        title={
          <div className="flex items-center gap-2">
            <Globe2 className="size-4 sm:size-5 text-primary" />
            <span className="font-semibold text-sm sm:text-base">Guruhlar</span>
            <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
              {total.toLocaleString()} ta
            </span>
          </div>
        }
        actions={
          <div className="flex items-center gap-1.5 sm:gap-2">
            {/* Qidirish / To'xtatish */}
            {isCollecting ? (
              <Button
                size="sm"
                variant="destructive"
                onClick={() => stopCollectMutation.mutate()}
                disabled={stopCollectMutation.isPending}
                className="h-9 px-3 text-xs sm:text-sm shrink-0 font-medium"
              >
                {stopCollectMutation.isPending ? (
                  <Loader2 className="size-3.5 sm:size-4 animate-spin mr-1.5" />
                ) : (
                  <Square className="size-3.5 sm:size-4 fill-current mr-1.5" />
                )}
                To'xtatish
              </Button>
            ) : (
              <Button
                size="sm"
                onClick={() => startCollectMutation.mutate()}
                disabled={startCollectMutation.isPending}
                title={`${activeCatObj?.key !== "all" ? activeCatObj?.label + " sohasida " : ""}${filterLabel ? filterLabel + " bo'yicha " : "barcha viloyatlarda "}guruhlarni topish`}
                className="h-9 px-3 text-xs sm:text-sm shrink-0 bg-primary text-primary-foreground hover:bg-primary/90"
              >
                {startCollectMutation.isPending ? (
                  <Loader2 className="size-3.5 sm:size-4 animate-spin mr-1.5" />
                ) : (
                  <Sparkles className="size-3.5 sm:size-4 mr-1.5" />
                )}
                Guruh topish
              </Button>
            )}

            {/* PDF */}
            <Button
              size="sm"
              onClick={() => exportPdfMutation.mutate()}
              disabled={exportPdfMutation.isPending || total === 0}
              className="h-9 px-3 text-xs sm:text-sm shrink-0 bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              {exportPdfMutation.isPending ? (
                <Loader2 className="size-3.5 sm:size-4 animate-spin mr-1.5" />
              ) : (
                <FileText className="size-3.5 sm:size-4 mr-1.5" />
              )}
              PDF
            </Button>

            {/* O'chirish */}
            <Button
              size="sm"
              variant="destructive"
              onClick={() => setConfirmClearOpen(true)}
              disabled={clearGroupsMutation.isPending || total === 0}
              className="h-9 px-2.5 sm:px-3 text-xs sm:text-sm shrink-0"
            >
              {clearGroupsMutation.isPending ? (
                <Loader2 className="size-3.5 sm:size-4 animate-spin mr-1" />
              ) : (
                <Trash2 className="size-3.5 sm:size-4 sm:mr-1.5" />
              )}
              <span className="hidden sm:inline">O'chirish</span>
            </Button>

            {/* Refresh */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => groupsQuery.refetch()}
              disabled={groupsQuery.isFetching}
              className="h-9 px-2.5 text-xs sm:text-sm shrink-0"
              title="Ro'yxatni yangilash"
            >
              <RefreshCw
                className={`size-3.5 sm:size-4 ${groupsQuery.isFetching ? "animate-spin" : ""}`}
              />
            </Button>
          </div>
        }
      >
        {/* Yig'ish jarayoni indikatori */}
        {isCollecting && activeJob && (
          <div className="border-b bg-primary/5 px-4 py-3 space-y-2 animate-in fade-in">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-2 font-medium text-primary truncate">
                <Loader2 className="size-3.5 animate-spin shrink-0" />
                <span className="truncate">{activeJob.message}</span>
              </span>
              <span className="font-mono text-muted-foreground shrink-0">
                {activeJob.foundCount} ta topildi · {activeJob.progress}%
              </span>
            </div>
            <Progress value={activeJob.progress} className="h-1.5" />
          </div>
        )}

        {groupsQuery.isLoading ? (
          <LoadingSkeleton rows={6} />
        ) : groupsQuery.isError ? (
          <ErrorState error={groupsQuery.error} onRetry={() => groupsQuery.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Globe2 className="size-6 text-primary" />}
            title="Hozircha guruhlar topilmadi"
            description={
              selectedRegion !== "all" || selectedCategory !== "all" || writeStatus !== "all"
                ? `Tanlangan filtrlar bo'yicha guruhlar bazada yo'q. 'Guruh topish' tugmasini bosing yoki filtrlarni tozalang.`
                : ""
            }
          />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Guruh nomi</TableHead>
                  <TableHead>Viloyat / Tuman</TableHead>
                  <TableHead>A'zolar soni</TableHead>
                  <TableHead className="max-sm:hidden">Yozish holati</TableHead>
                  <TableHead className="max-sm:hidden">Turi</TableHead>
                  <TableHead>Telegram Havolasi</TableHead>
                  <TableHead className="max-md:hidden">Oxirgi tekshiruv</TableHead>
                  <TableHead className="text-right">Amal</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((g) => {
                  const regObj = regions.find((r) => r.key === g.regionKey);
                  const distObj =
                    regObj?.districts.find((d) => d.key === g.districtKey) ||
                    regions.flatMap((r) => r.districts).find((d) => d.key === g.districtKey);
                  const resolvedRegObj =
                    regObj || (distObj ? regions.find((r) => r.districts.some((d) => d.key === distObj.key)) : null);
                  const canWrite = g.canSendMessages !== false;

                  return (
                    <TableRow key={g.id}>
                      {/* Guruh nomi */}
                      <TableCell className="font-medium text-xs sm:text-sm py-3">
                        <div className="flex items-center gap-2">
                          <div className="grid size-8 place-items-center rounded-lg bg-primary/10 text-primary shrink-0">
                            <Send className="size-3.5" />
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-foreground truncate max-w-[180px] sm:max-w-[300px]">
                              {g.name}
                            </p>
                            {g.username && (
                              <p className="text-[11px] font-mono text-muted-foreground truncate">
                                @{g.username}
                              </p>
                            )}
                          </div>
                        </div>
                      </TableCell>

                      {/* Viloyat va Tuman */}
                      <TableCell className="text-xs">
                        <div className="flex flex-col gap-1 items-start">
                          <Badge variant="outline" className="text-[11px] bg-primary/5 text-primary">
                            {resolvedRegObj ? resolvedRegObj.name : g.regionKey || "Noma'lum"}
                          </Badge>
                          {distObj && (
                            <Badge
                              variant="secondary"
                              className="text-[10px] bg-muted text-muted-foreground"
                            >
                              {distObj.name}
                            </Badge>
                          )}
                        </div>
                      </TableCell>

                      {/* A'zolar soni */}
                      <TableCell className="text-xs sm:text-sm">
                        <div className="flex items-center gap-1 font-semibold text-foreground">
                          <Users className="size-3.5 text-muted-foreground" />
                          {g.membersCount ? g.membersCount.toLocaleString() : "—"}
                        </div>
                      </TableCell>

                      {/* Yozish holati */}
                      <TableCell className="max-sm:hidden text-xs">
                        {canWrite ? (
                          <Badge
                            variant="outline"
                            className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20 gap-1 text-[11px]"
                          >
                            <MessageSquare className="size-3" />
                            Ochiq
                          </Badge>
                        ) : (
                          <Badge
                            variant="outline"
                            className="bg-destructive/10 text-destructive border-destructive/20 gap-1 text-[11px]"
                          >
                            <MessageSquareOff className="size-3" />
                            Yopiq
                          </Badge>
                        )}
                      </TableCell>

                      {/* Turi */}
                      <TableCell className="max-sm:hidden text-xs">
                        <Badge
                          variant="outline"
                          className="bg-secondary/40 text-muted-foreground border-border text-[11px]"
                        >
                          {g.type === "supergroup" ? "Superguruh" : "Guruh"}
                        </Badge>
                      </TableCell>

                      {/* Telegram Havolasi */}
                      <TableCell className="text-xs">
                        {g.link ? (
                          <div className="flex items-center gap-1.5">
                            <a
                              href={g.link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-primary/10 text-primary hover:bg-primary/20 transition-colors font-medium text-xs truncate max-w-[140px] sm:max-w-[200px]"
                            >
                              <ExternalLink className="size-3 shrink-0" />
                              <span className="truncate">Ochish</span>
                            </a>
                            <Button
                              size="icon"
                              variant="ghost"
                              className="size-7 text-muted-foreground hover:text-foreground"
                              onClick={() => copyToClipboard(g.link!)}
                              title="Havolani nusxalash"
                            >
                              <Copy className="size-3" />
                            </Button>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>

                      {/* Oxirgi tekshiruv */}
                      <TableCell className="text-muted-foreground max-md:hidden text-xs">
                        {formatDate(g.lastCheckedAt)}
                      </TableCell>

                      {/* Amallar */}
                      <TableCell className="text-right py-3">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-7 text-destructive hover:bg-destructive/10"
                          title="O'chirish"
                          onClick={() => {
                            if (confirm("Ushbu guruhni ro'yxatdan o'chirmoqchimisiz?")) {
                              deleteMutation.mutate(g.id);
                            }
                          }}
                          disabled={deleteMutation.isPending}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <Pagination page={page} limit={LIMIT} total={total} onPage={setPage} />
          </>
        )}

        <ConfirmDialog
          open={confirmClearOpen}
          onOpenChange={setConfirmClearOpen}
          title={
            filterLabel
              ? `${filterLabel} guruhlarini o'chirmoqchimisiz?`
              : "Barcha yig'ilgan guruhlarni o'chirmoqchimisiz?"
          }
          description={
            filterLabel
              ? `Faqat "${filterLabel}" filtriga tegishli barcha (${total} ta) guruh bazadan o'chiriladi.`
              : `Bazadagi barcha (${total} ta) hududiy guruhlar to'liq o'chiriladi.`
          }
          confirmLabel="O'chirish"
          onConfirm={() => clearGroupsMutation.mutate()}
        />
      </Panel>
    </div>
  );
}
