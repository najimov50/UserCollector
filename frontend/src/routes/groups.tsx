import { createFileRoute } from "@tanstack/react-router";
import { AppLayout } from "@/components/app/AppLayout";
import { RegionGroupsTable } from "@/components/app/RegionGroupsTable";

export const Route = createFileRoute("/groups")({
  head: () => ({
    meta: [
      { title: "Guruhlar · Menejer" },
      {
        name: "description",
        content: "O'zbekiston viloyat va tumanlari bo'yicha saralangan guruhlar.",
      },
      { property: "og:title", content: "Guruhlar · Menejer" },
    ],
  }),
  component: GroupsPage,
});

function GroupsPage() {
  return (
    <AppLayout activeTab="groups">
      <RegionGroupsTable />
    </AppLayout>
  );
}
