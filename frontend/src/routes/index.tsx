import { useEffect } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useSession } from "@/components/app/ProtectedRoute";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Menejer" },
      {
        name: "description",
        content: "Menejer boshqaruv tizimi.",
      },
      { property: "og:title", content: "Menejer" },
      { property: "og:description", content: "Telegram guruhlar va a'zolar boshqaruvi tizimi." },
    ],
  }),
  component: Index,
});

function Index() {
  const navigate = useNavigate();
  const me = useSession();
  useEffect(() => {
    if (me.isLoading) return;
    navigate({ to: me.data?.authenticated ? "/my-groups" : "/login", replace: true });
  }, [me.isLoading, me.data, navigate]);
  return (
    <div className="grid min-h-screen place-items-center">
      <Loader2 className="size-6 animate-spin text-primary" aria-label="Yuklanmoqda" />
    </div>
  );
}
