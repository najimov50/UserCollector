import { useState, useRef, useContext, useEffect } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Eye, EyeOff, Loader2, LockKeyhole } from "lucide-react";
import { OTPInputContext } from "input-otp";
import { AppLogo } from "@/components/app/AppHeader";
import { authApi, SESSION_AUTH_KEY, type ApiError } from "@/lib/api";
import { InputOTP, InputOTPGroup } from "@/components/ui/input-otp";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/login")({
  head: () => ({
    meta: [
      { title: "Kirish · Menejer" },
      {
        name: "description",
        content: "Menejer tizimiga kirish.",
      },
      { property: "og:title", content: "Kirish · Menejer" },
    ],
  }),
  component: LoginPage,
});

function PinSlot({ index, show, hasError }: { index: number; show: boolean; hasError: boolean }) {
  const inputOTPContext = useContext(OTPInputContext);
  const { char, hasFakeCaret, isActive } = inputOTPContext.slots[index] ?? {
    char: null,
    hasFakeCaret: false,
    isActive: false,
  };

  return (
    <div
      className={cn(
        "relative flex size-12 sm:size-14 items-center justify-center rounded-xl border bg-surface text-lg sm:text-xl font-bold shadow-sm transition-all",
        hasError ? "border-destructive/60 text-destructive" : "border-input text-foreground",
        isActive && !hasError && "z-10 border-primary ring-2 ring-primary/25",
        isActive && hasError && "z-10 ring-2 ring-destructive/25",
      )}
    >
      {char ? (show ? char : "•") : ""}
      {hasFakeCaret && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="h-5 w-0.5 animate-caret-blink bg-primary duration-1000" />
        </div>
      )}
    </div>
  );
}

function LoginPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState<{ msg: string; offline?: boolean } | null>(null);
  const [isSuccess, setIsSuccess] = useState(false);
  const verifyingRef = useRef(false);
  const otpRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const isAuthed =
      typeof window !== "undefined" && localStorage.getItem(SESSION_AUTH_KEY) === "true";
    if (isAuthed) {
      qc.setQueryData(["me"], { authenticated: true });
      navigate({ to: "/my-groups", replace: true });
    }
  }, [navigate, qc]);

  const login = useMutation({
    mutationFn: authApi.login,
    onSuccess: async () => {
      setIsSuccess(true);
      qc.setQueryData(["me"], { authenticated: true });
      await qc.invalidateQueries({ queryKey: ["me"] });
      navigate({ to: "/my-groups", replace: true });
    },
    onError: (e: ApiError) => {
      verifyingRef.current = false;
      setPassword("");
      setError(
        e.kind === "backend_unavailable"
          ? { msg: e.message, offline: true }
          : {
              msg:
                e.kind === "unauthorized"
                  ? "Parol noto'g'ri. Qaytadan urinib ko'ring."
                  : e.message,
            },
      );
      setTimeout(() => {
        otpRef.current?.focus();
      }, 50);
    },
  });

  const triggerVerify = (val: string) => {
    if (val.length !== 4) return;
    if (verifyingRef.current || login.isPending || isSuccess) return;

    verifyingRef.current = true;
    setError(null);
    login.mutate(val);
  };

  const handleChange = (val: string) => {
    const clean = val.slice(0, 4);
    setPassword(clean);
    if (error && clean.length > 0) setError(null);

    // 4 xona kiritilishi bilanoq avtomatik tekshirish (Enter bosish shart emas)
    if (clean.length === 4) {
      triggerVerify(clean);
    }
  };

  const isBusy = login.isPending || isSuccess;

  return (
    <main className="grid min-h-screen place-items-center bg-glow px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <AppLogo size="lg" />
          <h1 className="mt-5 text-2xl font-bold tracking-tight">Menejer</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Tizimga kirish uchun 4 xonali kodni kiriting
          </p>
        </div>

        <div className="rounded-2xl border bg-card p-6 shadow-xl shadow-background/50">
          <form
            onSubmit={(e) => {
              e.preventDefault();
            }}
            noValidate
          >
            <div className="flex items-center justify-between">
              <label
                htmlFor="otp-pin-input"
                className="text-xs font-medium text-muted-foreground flex items-center gap-1.5"
              >
              </label>
              <button
                type="button"
                onClick={() => setShow((s) => !s)}
                aria-label={show ? "Parolni yashirish" : "Parolni ko'rsatish"}
                className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              >
                {show ? (
                  <>
                    <EyeOff className="size-3.5" />
                    <span>Yashirish</span>
                  </>
                ) : (
                  <>
                    <Eye className="size-3.5" />
                    <span>Ko'rsatish</span>
                  </>
                )}
              </button>
            </div>

            {/* 4 xonali PIN katakchalari */}
            <div className="mt-4 flex justify-center">
              <InputOTP
                ref={otpRef}
                id="otp-pin-input"
                maxLength={4}
                value={password}
                onChange={handleChange}
                onComplete={(val) => triggerVerify(val)}
                disabled={isBusy}
                autoFocus
                inputMode="numeric"
              >
                <InputOTPGroup className="gap-2.5 sm:gap-3">
                  {[0, 1, 2, 3].map((index) => (
                    <PinSlot key={index} index={index} show={show} hasError={!!error} />
                  ))}
                </InputOTPGroup>
              </InputOTP>
            </div>

            {/* Holat yoki xatolik xabari */}
            {isBusy ? (
              <div className="mt-4 flex items-center justify-center gap-2 text-xs text-primary font-medium animate-in fade-in">
                <Loader2 className="size-3.5 animate-spin" />
                <span>Tekshirilmoqda...</span>
              </div>
            ) : error ? (
              <div
                id="login-error"
                role="alert"
                className="mt-4 flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive animate-in fade-in"
              >
                <AlertCircle className="size-4 shrink-0" />
                <span>{error.msg}</span>
              </div>
            ) : (
              <p className="mt-4 text-center text-[11px] text-muted-foreground">
              </p>
            )}
          </form>
        </div>
      </div>
    </main>
  );
}
