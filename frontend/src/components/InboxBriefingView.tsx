import { useCallback, useEffect, useState } from "react";
import {
  Bell,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Play,
  Send,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import { api } from "../api/client";
import type { DailyBrief, InboxResponse } from "../types/chronos";

interface Props {
  brief: DailyBrief;
  onActionExecuted: () => Promise<void>;
}

interface ChatTurn {
  role: "user" | "twin";
  text: string;
  tools?: string[];
}

export function InboxBriefingView({ brief, onActionExecuted }: Props) {
  const [inbox, setInbox] = useState<InboxResponse | null>(null);
  const [expandedApproval, setExpandedApproval] = useState<number | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [evalNote, setEvalNote] = useState<string | null>(null);

  const [chatInput, setChatInput] = useState("");
  const [chatSending, setChatSending] = useState(false);
  const [chatHistory, setChatHistory] = useState<ChatTurn[]>([
    {
      role: "twin",
      text: "Ask me about today's energy balance, focus ratio, late-night wake drift, or 90-day projections. Every number comes from deterministic SQLite tools.",
    },
  ]);

  const loadInbox = useCallback(async () => {
    const data = await api.getInbox();
    setInbox(data);
  }, []);

  useEffect(() => {
    loadInbox().catch(console.error);
  }, [loadInbox]);

  const handleEvaluate = async () => {
    setEvaluating(true);
    setEvalNote(null);
    try {
      const res = await api.evaluateRulesNow();
      setEvalNote(
        res.skipped_reason
          ? `Skipped (${res.skipped_reason})`
          : `Evaluated ${res.evaluated} rules · ${res.fired.length} triggered`
      );
      await loadInbox();
    } finally {
      setEvaluating(false);
    }
  };

  const handleApproval = async (id: number, decision: "approve" | "reject") => {
    await api.resolveApproval(id, decision);
    await loadInbox();
    if (decision === "approve") {
      await onActionExecuted();
    }
  };

  const handleMarkRead = async (id: number) => {
    await api.markNotificationRead(id);
    await loadInbox();
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const msg = chatInput.trim();
    if (!msg || chatSending) return;
    setChatInput("");
    setChatHistory((prev) => [...prev, { role: "user", text: msg }]);
    setChatSending(true);
    try {
      const res = await api.chatWithTwin(msg);
      setChatHistory((prev) => [
        ...prev,
        { role: "twin", text: res.reply, tools: res.tool_calls },
      ]);
      await loadInbox();
    } finally {
      setChatSending(false);
    }
  };

  const pendingApprovals = inbox?.approvals.filter((a) => a.status === "pending") || [];
  const pastApprovals = inbox?.approvals.filter((a) => a.status !== "pending") || [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left Column: Briefings, Pending Approvals Queue & Audit Log */}
      <div className="lg:col-span-7 space-y-5">
        {/* Briefing & Rule Evaluator Header */}
        <section className="rounded-2xl bg-white border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.04)] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#1D1D1F] flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#0071E3]" />
                Today&apos;s Briefing & Agent Inbox
              </h2>
              <p className="text-xs text-[#6E6E73]">
                {brief.headline} · Budget:{" "}
                <span className="font-medium text-[#1D1D1F] tabular-nums">
                  {inbox?.budget.runs_today ?? 0} / {inbox?.budget.max_daily_agent_runs ?? 12} runs today
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={handleEvaluate}
              disabled={evaluating}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#F5F5F7] hover:bg-[#E8E8ED] border border-black/[0.06] px-3 py-1.5 text-xs font-medium text-[#1D1D1F] cursor-pointer"
            >
              <Play className="h-3.5 w-3.5 text-[#0071E3]" />
              {evaluating ? "Evaluating..." : "Evaluate Rules Now"}
            </button>
          </div>
          {evalNote && (
            <p className="text-xs text-[#0071E3] bg-blue-50/70 border border-blue-200/70 rounded-xl px-3 py-2">
              {evalNote}
            </p>
          )}
          <p className="text-sm text-[#424245] leading-relaxed">{brief.summary}</p>
        </section>

        {/* Pending Approvals Queue (L2_APPROVE) */}
        <section className="rounded-2xl bg-white border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.04)] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold text-[#1D1D1F] flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-amber-600" />
                Pending Approvals Queue (L2)
              </h3>
              <p className="text-xs text-[#6E6E73]">
                Proposals queued by L2_APPROVE rules—never executed until you approve
              </p>
            </div>
            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
              {pendingApprovals.length} pending
            </span>
          </div>

          {pendingApprovals.length === 0 ? (
            <p className="py-5 text-center text-xs text-[#86868B]">
              No pending L2 proposals right now.
            </p>
          ) : (
            <div className="space-y-2.5">
              {pendingApprovals.map((ap) => {
                const isExp = expandedApproval === ap.id;
                return (
                  <div
                    key={ap.id}
                    className="rounded-xl bg-[#FBFBFD] border border-amber-200/80 p-3.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-[#1D1D1F]">{ap.summary}</span>
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-white border border-black/10 text-[#6E6E73]">
                            {ap.skill_name} · {ap.tool_name}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-[#424245]">{ap.reasoning}</p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleApproval(ap.id, "approve")}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium px-3 py-1.5 cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => handleApproval(ap.id, "reject")}
                          className="inline-flex items-center gap-1 rounded-lg bg-white hover:bg-rose-50 text-rose-600 border border-black/10 text-xs font-medium px-2.5 py-1.5 cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                          Reject
                        </button>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setExpandedApproval(isExp ? null : ap.id)}
                      className="inline-flex items-center gap-1 text-[11px] text-[#6E6E73] hover:text-[#1D1D1F] cursor-pointer"
                    >
                      {isExp ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                      {isExp ? "Hide payload" : "Inspect payload"}
                    </button>
                    {isExp && (
                      <pre className="text-[11px] bg-white border border-black/[0.06] rounded-lg p-2.5 overflow-x-auto text-[#424245]">
                        {ap.payload_json}
                      </pre>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {pastApprovals.length > 0 && (
            <div className="pt-2 border-t border-black/[0.06] space-y-1.5">
              <p className="text-[11px] font-medium text-[#86868B]">Recent Decisions</p>
              {pastApprovals.slice(0, 4).map((ap) => (
                <div
                  key={ap.id}
                  className="flex items-center justify-between text-xs text-[#6E6E73] bg-[#F5F5F7]/60 rounded-lg px-3 py-1.5"
                >
                  <span className="truncate">{ap.summary}</span>
                  <span
                    className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${
                      ap.status === "executed"
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-slate-200 text-slate-700"
                    }`}
                  >
                    {ap.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Notifications Feed (L1_NOTIFY) */}
        <section className="rounded-2xl bg-white border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.04)] p-5 space-y-3">
          <h3 className="text-base font-semibold text-[#1D1D1F] flex items-center gap-2">
            <Bell className="h-4 w-4 text-[#0071E3]" />
            Agent Notifications
          </h3>
          {(inbox?.notifications || []).length === 0 ? (
            <p className="py-4 text-center text-xs text-[#86868B]">No notifications yet.</p>
          ) : (
            <div className="space-y-2">
              {inbox?.notifications.slice(0, 8).map((n) => (
                <div
                  key={n.id}
                  className={`rounded-xl border p-3 text-xs flex items-start justify-between gap-3 ${
                    n.is_read
                      ? "bg-[#FBFBFD] border-black/[0.05] text-[#6E6E73]"
                      : "bg-blue-50/40 border-blue-200/70 text-[#1D1D1F]"
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold">{n.title}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-white border border-black/10 text-[#6E6E73]">
                        {n.skill_name}
                      </span>
                    </div>
                    <p className="leading-relaxed text-[#424245]">{n.body}</p>
                  </div>
                  {!n.is_read && (
                    <button
                      type="button"
                      onClick={() => handleMarkRead(n.id)}
                      className="shrink-0 p-1 rounded-lg hover:bg-white text-[#0071E3] cursor-pointer"
                      title="Mark read"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Live Audit Trail */}
        <section className="rounded-2xl bg-white border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.04)] p-5 space-y-3">
          <h3 className="text-base font-semibold text-[#1D1D1F]">Live Agent Audit Trail</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-black/[0.06] text-[#86868B]">
                  <th className="py-2 pr-3 font-medium">Trigger / Skill</th>
                  <th className="py-2 pr-3 font-medium">Level</th>
                  <th className="py-2 pr-3 font-medium">Model</th>
                  <th className="py-2 pr-3 font-medium">Decision</th>
                  <th className="py-2 font-medium text-right">Tokens</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.04]">
                {(inbox?.audit_log || []).slice(0, 12).map((row) => (
                  <tr key={row.id}>
                    <td className="py-2 pr-3">
                      <span className="font-medium text-[#1D1D1F] block">{row.trigger_id}</span>
                      <span className="text-[10px] text-[#86868B]">{row.skill_name}</span>
                    </td>
                    <td className="py-2 pr-3 text-[#424245]">{row.autonomy_level}</td>
                    <td className="py-2 pr-3 text-[#6E6E73]">
                      {row.model_provider}/{row.model_name}
                    </td>
                    <td className="py-2 pr-3">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[#F5F5F7] text-[#1D1D1F]">
                        {row.decision}
                      </span>
                    </td>
                    <td className="py-2 text-right tabular-nums text-[#6E6E73]">
                      {row.token_estimate}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Right Column: Interactive Twin Chat */}
      <div className="lg:col-span-5">
        <section className="rounded-2xl bg-white border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.04)] p-5 flex flex-col h-[620px]">
          <div className="pb-3 border-b border-black/[0.06]">
            <h3 className="text-base font-semibold text-[#1D1D1F] flex items-center gap-2">
              <Bot className="h-4 w-4 text-[#0071E3]" />
              Twin Briefing Chat
            </h3>
            <p className="text-xs text-[#6E6E73]">
              Grounded in SQLite metrics via Pydantic AI tools (L2 guarded)
            </p>
          </div>

          <div className="flex-1 overflow-y-auto py-4 space-y-3">
            {chatHistory.map((turn, idx) => (
              <div
                key={idx}
                className={`flex flex-col ${turn.role === "user" ? "items-end" : "items-start"}`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                    turn.role === "user"
                      ? "bg-[#1D1D1F] text-white"
                      : "bg-[#F5F5F7] text-[#1D1D1F] border border-black/[0.04]"
                  }`}
                >
                  {turn.text}
                </div>
                {turn.tools && turn.tools.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {turn.tools.map((t, ti) => (
                      <span
                        key={`${t}-${ti}`}
                        className="text-[10px] text-[#0071E3] bg-blue-50 border border-blue-200/60 px-1.5 py-0.5 rounded"
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          <form onSubmit={handleSendChat} className="pt-3 border-t border-black/[0.06] flex gap-2">
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Ask e.g. 'How is my protein & focus ratio today?'"
              className="flex-1 rounded-xl bg-[#F5F5F7] border border-transparent focus:border-[#0071E3] focus:bg-white px-3 py-2 text-xs outline-none"
            />
            <button
              type="submit"
              disabled={chatSending || !chatInput.trim()}
              className="inline-flex items-center gap-1 rounded-xl bg-[#0071E3] hover:bg-blue-700 disabled:opacity-40 text-white px-3.5 py-2 text-xs font-medium cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
