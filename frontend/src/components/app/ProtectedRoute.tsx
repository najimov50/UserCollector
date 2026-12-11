import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { authApi, SESSION_AUTH_KEY, type ApiError } from "@/lib/api";
import { ErrorState } from "./shared";

export function useSession() {
  return useQuery({ queryKey: ["me"], queryFn: authApi.me, retry: false, staleTime: 60_000 });
}

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [mounted, setMounted] = useState(false);
  const me = useSession();
  const err = me.error as ApiError | null;

  useEffect(() => {
    setMounted(true);
  }, []);

  const isLocalAuthed =
    mounted && typeof window !== "undefined" && localStorage.getItem(SESSION_AUTH_KEY) === "true";

  const unauthorized =
    mounted &&
    !isLocalAuthed &&
    !me.isLoading &&
    (err?.kind === "unauthorized" || (me.data !== undefined && !me.data.authenticated));

  useEffect(() => {
    if (mounted && unauthorized) {
      navigate({ to: "/login", replace: true });
    }
  }, [mounted, unauthorized, navigate]);

  // Serverda (SSR) va brauzerdagi birinchi renderda (hydration) bir xil Loader ko'rsatiladi
  if (!mounted || (!isLocalAuthed && (me.isLoading || unauthorized))) {
    return (
      <div className="grid min-h-screen place-items-center">
        <Loader2 className="size-6 animate-spin text-primary" aria-label="Checking session" />
      </div>
    );
  }

  if (!isLocalAuthed && err) {
    return (
      <div className="grid min-h-screen place-items-center px-4">
        <div className="w-full max-w-md rounded-xl border bg-card">
          <ErrorState error={err} onRetry={() => me.refetch()} />
          <div className="border-t p-3 text-center">
            <button
              className="text-sm text-primary hover:underline"
              onClick={() => navigate({ to: "/login" })}
            >
              Back to sign in
            </button>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
