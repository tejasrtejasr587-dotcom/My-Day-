import { useState } from "react";
import { BrainCircuit, Inbox } from "lucide-react";
import { AgentStudioView } from "../../components/AgentStudioView";
import { InboxBriefingView } from "../../components/InboxBriefingView";
import type { DashboardResponse } from "../../types/chronos";

export function StudioApp({
  dash,
  onChanged,
}: {
  dash: DashboardResponse;
  onChanged: () => void | Promise<void>;
}) {
  const [tab, setTab] = useState<"studio" | "inbox">("studio");

  return (
    <div className="space-y-3.5">
      <div className="os-card flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="flex items-center gap-1">
          {[
            { id: "studio" as const, label: "Agent Studio", icon: BrainCircuit },
            { id: "inbox" as const, label: "Inbox & Audit", icon: Inbox },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium transition ${
                  tab === t.id
                    ? "bg-[#0F172A] text-white"
                    : "text-[#475569] hover:bg-[#F1F5F9]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        <p className="text-[10.5px] text-[#94A3B8]">
          100% user-owned · USER.md / MEMORY.md / RULES.yaml / SKILL.md stay in{" "}
          <code className="mono text-[10px] text-[#475569]">./config/</code>
        </p>
      </div>

      {tab === "studio" ? (
        <AgentStudioView
          onInboxChanged={async () => {
            await onChanged();
          }}
        />
      ) : (
        <InboxBriefingView
          brief={dash.brief}
          onActionExecuted={async () => {
            await onChanged();
          }}
        />
      )}
    </div>
  );
}
