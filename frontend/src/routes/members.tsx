import { useState, useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { AppLayout } from "@/components/app/AppLayout";
import { MembersTable } from "@/components/app/MembersTable";

const membersSearchSchema = z.object({
  groupId: z.string().optional().default(""),
});

export const Route = createFileRoute("/members")({
  validateSearch: (search: Record<string, unknown>) => membersSearchSchema.parse(search),
  head: () => ({
    meta: [
      { title: "A'zolar · Menejer" },
      {
        name: "description",
        content: "Telegram guruhlaridan yig'ilgan a'zolar ro'yxati va eksporti.",
      },
      { property: "og:title", content: "A'zolar · Menejer" },
    ],
  }),
  component: MembersPage,
});

function MembersPage() {
  const search = Route.useSearch();
  const [groupId, setGroupId] = useState(search.groupId || "");

  useEffect(() => {
    if (search.groupId !== undefined) {
      setGroupId(search.groupId);
    }
  }, [search.groupId]);

  return (
    <AppLayout activeTab="members">
      <MembersTable groupId={groupId} onGroupChange={setGroupId} />
    </AppLayout>
  );
}
