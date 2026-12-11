import axios, { AxiosError } from "axios";

export const API_BASE_URL =
  (import.meta.env["VITE_API_BASE_URL"] as string | undefined) || "http://localhost:4000";

export const http = axios.create({
  baseURL: `${API_BASE_URL.replace(/\/$/, "")}/api/v1`,
  withCredentials: true,
  timeout: 15000,
});

export function getDeviceId(): string {
  if (typeof window === "undefined") return "default_device";
  let id = localStorage.getItem("usercollect_device_id");
  if (!id) {
    id = "dev_" + Math.random().toString(36).substring(2, 11) + "_" + Date.now();
    localStorage.setItem("usercollect_device_id", id);
  }
  return id;
}

http.interceptors.request.use((config) => {
  config.headers["x-device-id"] = getDeviceId();
  return config;
});

export type ApiErrorKind = "unauthorized" | "backend_unavailable" | "validation" | "server";

export class ApiError extends Error {
  kind: ApiErrorKind;
  status?: number | undefined;
  constructor(kind: ApiErrorKind, message: string, status?: number) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

function isJson(err: AxiosError) {
  const ct = String(err.response?.headers?.["content-type"] ?? "");
  return ct.includes("application/json");
}

export function toApiError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  if (axios.isAxiosError(e)) {
    const status = e.response?.status;
    const data = e.response?.data as { message?: string; error?: string } | undefined;
    const msg = (isJson(e) && (data?.message || data?.error)) || undefined;
    if (!e.response || ((status === 404 || status === 502 || status === 503) && !isJson(e)))
      return new ApiError(
        "backend_unavailable",
        "Backend connection required. The API server could not be reached.",
      );
    if (status === 401)
      return new ApiError(
        "unauthorized",
        msg ?? "Your session has expired. Please sign in again.",
        401,
      );
    if (status && status >= 400 && status < 500)
      return new ApiError("validation", msg ?? "The request was rejected.", status);
    return new ApiError("server", msg ?? "The server encountered an error.", status);
  }
  return new ApiError("server", e instanceof Error ? e.message : "Unexpected error");
}

async function req<T>(p: Promise<{ data: T }>): Promise<T> {
  try {
    return (await p).data;
  } catch (e) {
    throw toApiError(e);
  }
}

// ---------- Types ----------
export type ConnStatus = "connected" | "disconnected" | "error" | "pending";
export type JobStatus = "pending" | "running" | "completed" | "failed" | "cancelled";

export interface Me {
  authenticated: boolean;
}
export interface DashboardStats {
  botStatus?: ConnStatus;
  userbotStatus: ConnStatus;
  groupsCount: number;
  membersCount: number;
  lastSyncAt: string | null;
}
export interface TelegramStatus {
  bot?: {
    status: ConnStatus;
    name?: string | null;
    lastCheckedAt?: string | null;
    error?: string | null;
  };
  userbot: {
    status: ConnStatus;
    accountName?: string | null;
    lastConnectedAt?: string | null;
    error?: string | null;
  };
}
export interface Group {
  id: string;
  name: string;
  telegramId: string;
  type: "group" | "supergroup" | "channel";
  memberVisibility: "visible" | "hidden" | "limited" | "unknown";
  membersCount?: number | null;
  collectedCount?: number | null;
  lastSyncedAt: string | null;
  limitationMessage?: string | null;
}
export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}
export interface Job {
  id: string;
  groupId?: string;
  telegramId?: string;
  groupName?: string;
  status: JobStatus;
  progress?: number | null;
  message?: string | null;
}
export interface Member {
  id: string;
  telegramUserId: string;
  firstName: string | null;
  lastName: string | null;
  username: string | null;
  phone?: string | null;
  category?: "username" | "phone" | "hidden";
  sourceGroup: { id: string; name: string } | null;
  collectedAt: string;
}
export type MemberSort = "collectedAt" | "firstName" | "lastName" | "username" | "telegramUserId";
export interface MemberQuery {
  page: number;
  limit: number;
  search: string;
  groupId: string;
  sortBy: MemberSort;
  sortOrder: "asc" | "desc";
  filter?: "all" | "username" | "phone" | "hidden";
}


export const LOCAL_PASSWORD_KEY = "usercollect_password";
export const ENV_PASSWORD_SYNC_KEY = "usercollect_env_password";
export const SESSION_AUTH_KEY = "usercollect_session_auth";

export function getLocalPassword(): string {
  const envPass = (import.meta.env["VITE_LOGIN_PASSWORD"] as string | undefined) || "1111";
  if (typeof window === "undefined") {
    return envPass;
  }
  const lastEnvPass = localStorage.getItem(ENV_PASSWORD_SYNC_KEY);
  const stored = localStorage.getItem(LOCAL_PASSWORD_KEY);

  if (lastEnvPass !== envPass) {
    localStorage.setItem(ENV_PASSWORD_SYNC_KEY, envPass);
    localStorage.setItem(LOCAL_PASSWORD_KEY, envPass);
    return envPass;
  }

  if (stored) return stored;
  localStorage.setItem(LOCAL_PASSWORD_KEY, envPass);
  return envPass;
}

export function setLocalPassword(newPassword: string): void {
  if (typeof window !== "undefined") {
    localStorage.setItem(LOCAL_PASSWORD_KEY, newPassword);
  }
}

export function changeLocalPassword(
  currentPass: string,
  newPass: string,
): { ok: boolean; error?: string } {
  const current = getLocalPassword();
  if (currentPass !== current) {
    return { ok: false, error: "Joriy parol noto'g'ri" };
  }
  if (!newPass || newPass.trim().length !== 4) {
    return { ok: false, error: "Yangi parol aynan 4 ta belgidan iborat bo'lishi kerak" };
  }
  setLocalPassword(newPass);
  return { ok: true };
}

export const authApi = {
  login: async (password: string): Promise<{ ok: boolean }> => {
    const validPassword = getLocalPassword();

    if (password === validPassword) {
      if (typeof window !== "undefined") {
        // localStorage ishlatiladi: tab yopilsa ham, sahifa yangilansa ham saqlanadi
        localStorage.setItem(SESSION_AUTH_KEY, "true");
      }
      return { ok: true };
    }

    throw new ApiError("unauthorized", "Parol noto'g'ri. Qaytadan urinib ko'ring.", 401);
  },

  me: async (): Promise<Me> => {
    if (typeof window === "undefined") {
      return { authenticated: false };
    }
    const isAuthed = localStorage.getItem(SESSION_AUTH_KEY) === "true";
    return { authenticated: isAuthed };
  },

  logout: async () => {
    if (typeof window !== "undefined") {
      localStorage.removeItem(SESSION_AUTH_KEY);
    }
    return { ok: true };
  },
};

export const dashboardApi = {
  stats: () => req(http.get<DashboardStats>("/dashboard/stats")),
};

export interface SavedAccount {
  telegramUserId: string;
  phone: string;
  accountName: string;
  lastConnectedAt: string | null;
  isActive: boolean;
  membersCount: number;
  groupsCount: number;
}

export const telegramApi = {
  status: () => req(http.get<TelegramStatus>("/telegram/status")),
  accounts: () => req(http.get<{ accounts: SavedAccount[] }>("/telegram/accounts")),
  switchAccount: (telegramUserId: string) =>
    req(http.post<{ success: boolean; message: string }>("/telegram/switch-account", { telegramUserId })),
  connectUserbot: () =>
    req(http.post<{ message?: string; authUrl?: string }>("/telegram/userbot/connect")),
  disconnectUserbot: () => req(http.post("/telegram/userbot/disconnect")),
  sendCode: (phone: string) =>
    req(http.post<{ success: boolean; phoneCodeHash?: string; error?: string }>("/telegram/send-code", { phone })),
  login: (code: string) =>
    req(http.post<{ success: boolean; requires2FA?: boolean; message?: string; error?: string }>("/telegram/login", { code })),
  verify2FA: (password: string) =>
    req(http.post<{ success: boolean; message?: string; error?: string }>("/telegram/2fa", { password })),
};

export const groupsApi = {
  list: (p: { page: number; limit: number; search: string; refresh?: boolean }) =>
    req(http.get<Paginated<Group>>("/groups", { params: p })),
  sync: (id: string) => req(http.post<{ jobId: string }>(`/groups/${id}/sync`)),
  syncAll: () => req(http.post<{ success: boolean; message: string }>("/groups/sync-all")),
  stop: (id: string) =>
    req(http.post<{ success: boolean; message: string; stoppedCount: number }>(`/groups/${id}/stop`)),
  stopAll: () =>
    req(http.post<{ success: boolean; message: string; stoppedCount: number }>("/groups/stop-all")),
};

export const jobsApi = {
  get: (id: string) => req(http.get<Job>(`/jobs/${id}`)),
  cancel: (id: string) => req(http.post<{ success: boolean; message: string }>(`/jobs/${id}/cancel`)),
  active: () =>
    req(
      http.get<{
        jobs: Job[];
        isSyncAllRunning: boolean;
        activeCount: number;
      }>("/jobs/active")
    ),
};

export const membersApi = {
  list: (q: MemberQuery) => req(http.get<Paginated<Member> & { stats?: { total: number; withUsername: number; withPhone: number; hidden: number } }>("/members", { params: q })),
  exportCsv: async (q: Pick<MemberQuery, "search" | "groupId"> & { filter?: string }) => {
    const blob = await req(http.get<Blob>("/members/export", { params: q, responseType: "blob" }));
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `members-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  exportPdf: async (q: Pick<MemberQuery, "search" | "groupId"> & { filter?: string }) => {
    const blob = await req(http.get<Blob>("/members/pdf", { params: q, responseType: "blob" }));
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `members-${q.filter || "all"}-${new Date().toISOString().slice(0, 10)}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  deleteMember: (id: string) => req(http.delete<{ success: boolean; message: string }>(`/members/${id}`)),
  deleteMembers: (params?: { groupId?: string; filter?: string }) =>
    req(http.delete<{ success: boolean; message: string }>("/members", { params })),
};

export interface District {
  key: string;
  name: string;
}

export interface Region {
  key: string;
  name: string;
  districts: District[];
}

export interface RegionGroup {
  id: string;
  regionKey: string;
  districtKey: string | null;
  name: string;
  username: string | null;
  link: string | null;
  type: string;
  membersCount: number;
  canSendMessages?: boolean;
  about?: string;
  searchQuery?: string;
  lastCheckedAt: string | null;
}

export interface RegionGroupsQuery {
  regionKey?: string | undefined;
  districtKey?: string | undefined;
  category?: string | undefined;
  writeStatus?: "all" | "open" | "closed" | undefined;
  type?: string | undefined;
  search?: string | undefined;
  page?: number | undefined;
  limit?: number | undefined;
}

export const GROUP_CATEGORIES = [
  { key: "all",         label: "Barcha sohalar",       icon: "🌐" },
  { key: "maktab",      label: "Maktab",                icon: "🏫" },
  { key: "litsey",      label: "Litsey / Kollej",       icon: "🎓" },
  { key: "universitet", label: "Universitet",           icon: "🏛️" },
  { key: "talabalar",   label: "Talabalar",             icon: "📚" },
  { key: "kurs",        label: "O'quv kurslar",         icon: "📖" },
  { key: "it",          label: "IT / Dasturlash",       icon: "💻" },
  { key: "ish",         label: "Ish / Vakansiya",       icon: "💼" },
  { key: "biznes",      label: "Biznes / Tadbirkorlik", icon: "📈" },
  { key: "tibbiyot",    label: "Tibbiyot",              icon: "🏥" },
  { key: "kafe",        label: "Kafe / Restoran",       icon: "☕" },
  { key: "savdo",       label: "Savdo / Do'kon",        icon: "🛒" },
  { key: "bozor",       label: "Bozor / Elon",          icon: "🏪" },
  { key: "kvartira",    label: "Ko'chmas mulk / Ijara", icon: "🏠" },
  { key: "transport",   label: "Transport / Taksi",     icon: "🚗" },
  { key: "sport",       label: "Sport",                 icon: "⚽" },
  { key: "fermer",      label: "Fermer / Qishloq xo'j.",icon: "🌾" },
  { key: "diniy",       label: "Diniy / Masjid",        icon: "🕌" },
  { key: "yangilik",    label: "Yangiliklar / Xabar",   icon: "📰" },
  { key: "madaniyat",   label: "Madaniyat / San'at",    icon: "🎭" },
  { key: "mahalla",     label: "Mahalla / Qo'shnilar",  icon: "🏘️" },
  { key: "bolalar",     label: "Bolalar / Ota-ona",     icon: "👶" },
] as const;

export type GroupCategoryKey = typeof GROUP_CATEGORIES[number]["key"];

export interface RegionCollectJob {
  id: string;
  regionKey: string;
  districtKey: string | null;
  status: JobStatus;
  progress: number;
  totalTasks: number;
  completedTasks: number;
  foundCount: number;
  currentQuery: string;
  message: string;
  updatedAt: string;
}

export const regionGroupsApi = {
  getRegions: () => req(http.get<{ regions: Region[] }>("/region-groups/regions")),
  list: (params: RegionGroupsQuery) =>
    req(
      http.get<{ groups: RegionGroup[]; total: number; page: number; limit: number }>(
        "/region-groups",
        { params }
      )
    ),
  searchTelegram: (data: {
    regionKey: string;
    districtKey?: string | null;
    forceRefresh?: boolean;
  }) =>
    req(
      http.post<{
        success: boolean;
        fromCache: boolean;
        groups: RegionGroup[];
        total: number;
        error?: string;
      }>("/region-groups/search", data, { timeout: 120000 })
    ),
  startCollect: (data: { regionKey?: string; districtKey?: string | null; category?: string }) =>
    req(
      http.post<{ success: boolean; job: RegionCollectJob; alreadyRunning?: boolean }>(
        "/region-groups/collect",
        data
      )
    ),
  collectStatus: () => req(http.get<{ job: RegionCollectJob | null }>("/region-groups/collect/status")),
  stopCollect: () => req(http.post<{ success: boolean; message: string }>("/region-groups/collect/stop")),
  exportPdf: async (params: {
    regionKey?: string | undefined;
    districtKey?: string | undefined;
    category?: string | undefined;
    writeStatus?: string | undefined;
    search?: string | undefined;
  }) => {
    const blob = await req(
      http.get<Blob>("/region-groups/pdf", { params, responseType: "blob", timeout: 60000 })
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const regLabel = params.regionKey && params.regionKey !== "all" ? params.regionKey : "barcha";
    const catLabel = params.category && params.category !== "all" ? `-${params.category}` : "";
    a.download = `guruhlar-${regLabel}${catLabel}-${new Date().toISOString().slice(0, 10)}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  deleteAll: (params?: { regionKey?: string | undefined; districtKey?: string | undefined }) =>
    req(http.delete<{ success: boolean; count: number; message: string }>("/region-groups", { params })),
  deleteGroup: (id: string) =>
    req(http.delete<{ success: boolean; message: string }>(`/region-groups/${id}`)),
};


export function formatDate(v: string | null | undefined) {
  if (!v) return "—";
  const d = new Date(v);
  return isNaN(d.getTime()) ? "—" : d.toLocaleString();
}
