import { useState, useRef, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Loader2,
  Phone,
  Plus,
  ShieldCheck,
  User,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from "@/components/ui/input-otp";
import { telegramApi, type SavedAccount } from "@/lib/api";

interface TelegramConnectModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}

export function TelegramConnectModal({
  open,
  onOpenChange,
  onSuccess,
}: TelegramConnectModalProps) {
  const qc = useQueryClient();
  const [view, setView] = useState<"list" | "new">("list");
  const [step, setStep] = useState<"phone" | "code" | "2fa">("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const verifyingCodeRef = useRef(false);
  const codeOtpRef = useRef<HTMLInputElement>(null);

  const accountsQuery = useQuery({
    queryKey: ["telegram-accounts"],
    queryFn: telegramApi.accounts,
    enabled: open,
    refetchInterval: 5000,
  });

  const switchMutation = useMutation({
    mutationFn: (telegramUserId: string) => telegramApi.switchAccount(telegramUserId),
    onSuccess: (res) => {
      toast.success(res.message || "Hisobga muvaffaqiyatli ulandi!");
      qc.invalidateQueries({ queryKey: ["telegram-status"] });
      qc.invalidateQueries({ queryKey: ["telegram-accounts"] });
      qc.invalidateQueries({ queryKey: ["stats"] });
      qc.invalidateQueries({ queryKey: ["groups"] });
      qc.invalidateQueries({ queryKey: ["groups-all"] });
      qc.invalidateQueries({ queryKey: ["members"] });
      onSuccess();
      onOpenChange(false);
    },
    onError: (err: any) => {
      const msg = err.message || "Hisobga ulanib bo'lmadi";
      setErrorMsg(msg);
      toast.error(msg);
    },
  });

  const resetState = () => {
    setView("list");
    setStep("phone");
    setCode("");
    setPassword("");
    setLoading(false);
    setErrorMsg(null);
    verifyingCodeRef.current = false;
  };

  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen) {
      resetState();
    }
    onOpenChange(isOpen);
  };

  const handleSendCode = async (e: FormEvent) => {
    e.preventDefault();
    const cleanPhone = phone.trim();
    if (!cleanPhone) {
      setErrorMsg("Iltimos, telefon raqamingizni kiriting.");
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await telegramApi.sendCode(cleanPhone);
      if (res.success) {
        toast.success("Tasdiqlash kodi Telegram ilovangizga yuborildi!");
        setCode("");
        setStep("code");
      } else {
        throw new Error(res.error || "Kodni yuborishda xatolik yuz berdi");
      }
    } catch (err: any) {
      const msg = err.message || "Xatolik yuz berdi";
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const verifyCodeValue = async (rawCode: string) => {
    const cleanCode = rawCode.trim();
    if (cleanCode.length !== 5) return;
    if (verifyingCodeRef.current || loading) return;

    verifyingCodeRef.current = true;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await telegramApi.login(cleanCode);
      if (res.requires2FA) {
        toast.info("Hisobingizda 2FA yoqilgan. Parolni kiriting.");
        setStep("2fa");
      } else if (res.success) {
        toast.success("Telegram hisobi muvaffaqiyatli ulandi!");
        qc.invalidateQueries({ queryKey: ["telegram-accounts"] });
        resetState();
        onOpenChange(false);
        onSuccess();
      } else {
        throw new Error(res.error || "Kodni tekshirishda xatolik yuz berdi");
      }
    } catch (err: any) {
      const msg = err.message || "Kod noto'g'ri yoki eskirgan";
      setErrorMsg(msg);
      setCode("");
      toast.error(msg);
      setTimeout(() => {
        codeOtpRef.current?.focus();
      }, 50);
    } finally {
      verifyingCodeRef.current = false;
      setLoading(false);
    }
  };

  const handleCodeChange = (val: string) => {
    const clean = val.replace(/\D/g, "").slice(0, 5);
    setCode(clean);
    if (errorMsg && clean.length > 0) setErrorMsg(null);

    if (clean.length === 5) {
      void verifyCodeValue(clean);
    }
  };

  const handleVerify2FA = async (e: FormEvent) => {
    e.preventDefault();
    const cleanPass = password.trim();
    if (!cleanPass) {
      setErrorMsg("Iltimos, 2FA parolingizni kiriting.");
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await telegramApi.verify2FA(cleanPass);
      if (res.success) {
        toast.success("Telegram hisobi muvaffaqiyatli ulandi!");
        qc.invalidateQueries({ queryKey: ["telegram-accounts"] });
        resetState();
        onOpenChange(false);
        onSuccess();
      } else {
        throw new Error(res.error || "Parol noto'g'ri");
      }
    } catch (err: any) {
      const msg = err.message || "Parol noto'g'ri";
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const savedAccounts = accountsQuery.data?.accounts || [];
  const showList = view === "list" && savedAccounts.length > 0;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-semibold">
            {showList && <User className="size-5 text-primary" />}
            {!showList && step === "phone" && <Phone className="size-5 text-primary" />}
            {!showList && step === "code" && <KeyRound className="size-5 text-primary" />}
            {!showList && step === "2fa" && <ShieldCheck className="size-5 text-primary" />}

            {showList && "Telegram Hisobini Tanlash yoki Qo'shish"}
            {!showList && step === "phone" && "Yangi Telegram Hisobini Ulash"}
            {!showList && step === "code" && "Tasdiqlash Kodini Kiriting"}
            {!showList && step === "2fa" && "2FA Bulutli Parolini Kiriting"}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            {showList
              ? "Har bir hisobning to'plangan a'zolari va guruhlari alohida saqlanadi. Istalgan hisobni 1 marta bosish bilan faollashtirishingiz mumkin."
              : step === "code"
                ? "Telegram ilovangizga kelgan 5 xonali kodni kiriting (avtomatik tekshiriladi)"
                : step === "2fa"
                  ? "Hisobingiz ikki bosqichli parol bilan himoyalangan"
                  : "Telegram hisobingiz telefon raqamini xalqaro formatda kiriting (+998...)"}
          </DialogDescription>
        </DialogHeader>

        {errorMsg && (
          <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
            {errorMsg}
          </div>
        )}

        {/* 1. MAVJUD HISOBLAR RO'YXATI */}
        {showList && (
          <div className="space-y-4 pt-1">
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {savedAccounts.map((acc: SavedAccount) => (
                <div
                  key={acc.telegramUserId}
                  className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-lg border p-3 transition-colors ${
                    acc.isActive
                      ? "border-emerald-500/50 bg-emerald-500/5 shadow-sm"
                      : "border-border/60 hover:bg-muted/40"
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`grid size-9 shrink-0 place-items-center rounded-full text-xs font-bold ${
                        acc.isActive
                          ? "bg-emerald-500/20 text-emerald-400"
                          : "bg-primary/15 text-primary"
                      }`}
                    >
                      {acc.accountName ? acc.accountName.charAt(0).toUpperCase() : "U"}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 truncate">
                        <span className="font-medium text-sm truncate">{acc.accountName}</span>
                        {acc.isActive && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400 shrink-0">
                            <CheckCircle2 className="size-3" /> Faol
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] sm:text-xs text-muted-foreground mt-0.5">
                        {acc.phone && <span>{acc.phone}</span>}
                        <span>•</span>
                        <span className="inline-flex items-center gap-1 text-primary/90 font-medium">
                          <Users className="size-3" /> {acc.membersCount.toLocaleString()} ta a'zo
                        </span>
                        <span>•</span>
                        <span>{acc.groupsCount} ta guruh</span>
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0 w-full sm:w-auto">
                    {acc.isActive ? (
                      <Button size="sm" variant="ghost" disabled className="text-emerald-500 text-xs w-full sm:w-auto justify-center">
                        Ushbu hisob faol
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        onClick={() => switchMutation.mutate(acc.telegramUserId)}
                        disabled={switchMutation.isPending}
                        className="text-xs h-8 px-3 w-full sm:w-auto justify-center"
                      >
                        {switchMutation.isPending &&
                        switchMutation.variables === acc.telegramUserId ? (
                          <Loader2 className="size-3.5 animate-spin mr-1" />
                        ) : null}
                        Ulanish
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="relative my-3">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t border-border/50" />
              </div>
              <div className="relative flex justify-center text-[11px] uppercase">
                <span className="bg-background px-2 text-muted-foreground">yoki</span>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full sm:w-auto h-9 text-xs sm:text-sm"
                onClick={() => onOpenChange(false)}
              >
                Yopish
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="w-full sm:w-auto h-9 text-xs sm:text-sm"
                onClick={() => {
                  setErrorMsg(null);
                  setView("new");
                  setStep("phone");
                }}
              >
                <Plus className="size-4 mr-1.5" /> Yangi hisob ulash
              </Button>
            </div>
          </div>
        )}

        {/* 2. YANGI RAQAM BILAN KIRISH FORMASI */}
        {!showList && step === "phone" && (
          <form onSubmit={handleSendCode} className="space-y-4 pt-1">
            <div className="space-y-2">
              <Label htmlFor="telegram-phone">Telefon raqam</Label>
              <div className="relative">
                <Phone className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="telegram-phone"
                  type="tel"
                  placeholder="+998901234567"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="pl-9 h-10 text-sm"
                  autoFocus
                  disabled={loading}
                />
              </div>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-2">
              {savedAccounts.length > 0 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="w-full sm:w-auto justify-center sm:justify-start text-xs sm:text-sm"
                  onClick={() => {
                    setErrorMsg(null);
                    setView("list");
                  }}
                  disabled={loading}
                >
                  <ArrowLeft className="mr-1 size-4" /> Mavjud hisoblar
                </Button>
              ) : (
                <div />
              )}
              <div className="flex gap-2 w-full sm:w-auto">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1 sm:flex-none h-9 text-xs sm:text-sm"
                  onClick={() => onOpenChange(false)}
                  disabled={loading}
                >
                  Bekor qilish
                </Button>
                <Button type="submit" className="flex-1 sm:flex-none h-9 text-xs sm:text-sm" disabled={loading || !phone.trim()}>
                  {loading ? (
                    <>
                      <Loader2 className="mr-2 size-4 animate-spin" />
                      Yuborilmoqda...
                    </>
                  ) : (
                    "Kodni yuborish"
                  )}
                </Button>
              </div>
            </div>
          </form>
        )}

        {!showList && step === "code" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
            }}
            className="space-y-4 pt-1"
          >
            <div className="space-y-3">
              <Label htmlFor="telegram-code" className="block text-center">
                5 xonali tasdiqlash kodi
              </Label>
              <div className="flex justify-center">
                <InputOTP
                  ref={codeOtpRef}
                  id="telegram-code"
                  maxLength={5}
                  value={code}
                  onChange={handleCodeChange}
                  disabled={loading}
                  autoFocus
                  inputMode="numeric"
                >
                  <InputOTPGroup className="gap-2">
                    {[0, 1, 2, 3, 4].map((index) => (
                      <InputOTPSlot
                        key={index}
                        index={index}
                        className="size-11 sm:size-12 rounded-xl border border-input bg-surface text-base sm:text-lg font-mono font-bold first:rounded-xl last:rounded-xl"
                      />
                    ))}
                  </InputOTPGroup>
                </InputOTP>
              </div>
              {loading ? (
                <div className="flex items-center justify-center gap-2 text-xs text-primary font-medium animate-in fade-in">
                  <Loader2 className="size-3.5 animate-spin" />
                  <span>Kod tekshirilmoqda...</span>
                </div>
              ) : (
                <p className="text-center text-[11px] text-muted-foreground">
                  5-raqam kiritilishi bilan avtomatik tasdiqlanadi
                </p>
              )}
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full sm:w-auto justify-center sm:justify-start text-xs sm:text-sm"
                onClick={() => {
                  setErrorMsg(null);
                  setCode("");
                  setStep("phone");
                }}
                disabled={loading}
              >
                <ArrowLeft className="mr-1 size-4" /> Raqamni o'zgartirish
              </Button>
              <Button
                type="button"
                variant="outline"
                className="w-full sm:w-auto h-9 text-xs sm:text-sm"
                onClick={() => onOpenChange(false)}
                disabled={loading}
              >
                Bekor qilish
              </Button>
            </div>
          </form>
        )}

        {!showList && step === "2fa" && (
          <form onSubmit={handleVerify2FA} className="space-y-4 pt-1">
            <div className="space-y-2">
              <Label htmlFor="telegram-2fa">2FA Bulutli Parol</Label>
              <div className="relative">
                <ShieldCheck className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="telegram-2fa"
                  type="password"
                  placeholder="Parolni kiriting..."
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pl-9 h-10 text-sm"
                  autoFocus
                  disabled={loading}
                />
              </div>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full sm:w-auto justify-center sm:justify-start text-xs sm:text-sm"
                onClick={() => {
                  setErrorMsg(null);
                  setStep("code");
                }}
                disabled={loading}
              >
                <ArrowLeft className="mr-1 size-4" /> Ortga
              </Button>
              <div className="flex gap-2 w-full sm:w-auto">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1 sm:flex-none h-9 text-xs sm:text-sm"
                  onClick={() => onOpenChange(false)}
                  disabled={loading}
                >
                  Bekor qilish
                </Button>
                <Button type="submit" className="flex-1 sm:flex-none h-9 text-xs sm:text-sm" disabled={loading || !password.trim()}>
                  {loading ? (
                    <>
                      <Loader2 className="mr-2 size-4 animate-spin" />
                      Tekshirilmoqda...
                    </>
                  ) : (
                    "Tasdiqlash"
                  )}
                </Button>
              </div>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
