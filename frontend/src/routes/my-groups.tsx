import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AppLayout } from "@/components/app/AppLayout";
import { GroupsTable } from "@/components/app/GroupsTable";

export const Route = createFileRoute("/my-groups")({
  head: () => ({
    meta: [
      { title: "Guruhlarim · Menejer" },
      {
        name: "description",
        content: "Telegram hisoblar va ulangan shaxsiy guruhlar ro'yxati.",
      },
      { property: "og:title", content: "Guruhlarim · Menejer" },
    ],
  }),
  component: MyGroupsPage,
});

function MyGroupsPage() {
  const navigate = useNavigate();

  return (
    <AppLayout activeTab="my-groups">
      <div className="space-y-4 sm:space-y-5">
        <GroupsTable
          selectedGroupId=""
          onSelectGroup={(id) => {
            navigate({ to: "/members", search: { groupId: id } });
          }}
        />
      </div>
    </AppLayout>
  );
}
