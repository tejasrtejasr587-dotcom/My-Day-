import { useCallback, useEffect, useState } from "react";
import {
  Brain,
  Cpu,
  PauseCircle,
  Play,
  Plus,
  RefreshCw,
  Save,
  Shield,
  Sliders,
  Trash2,
  Wrench,
} from "lucide-react";
import { api } from "../api/client";
import type {
  AgentModelConfig,
  CollectorStatus,
  McpServerConfig,
  PrivacyConfig,
  RulesConfig,
  SkillDefinition,
} from "../types/chronos";

const ALL_TOOLS = [
  "get_today_summary",
  "get_energy_balance",
  "get_correlations",
  "simulate_trajectory",
  "create_nudge",
  "propose_schedule_adjustment",
  "append_memory_note",
  "log_quick_entry",
];

export function AgentStudioView({ onInboxChanged }: { onInboxChanged: () => Promise<void> }) {
  const [section, setSection] = useState<"collectors" | "brain" | "rules" | "skills">(
    "collectors"
  );

  // Collectors & Privacy state
  const [collectors, setCollectors] = useState<CollectorStatus[]>([]);
  const [privacy, setPrivacy] = useState<PrivacyConfig>({
    blocked_apps: [],
    redacted_title_keywords: [],
    privacy_pause_until: null,
  });
  const [newBlockedApp, setNewBlockedApp] = useState("");
  const [newKeyword, setNewKeyword] = useState("");
  const [mcpServers, setMcpServers] = useState<McpServerConfig[]>([]);

  // Brain & Model state
  const [userMd, setUserMd] = useState("");
  const [memoryMd, setMemoryMd] = useState("");
  const [modelCfg, setModelCfg] = useState<AgentModelConfig>({
    provider: "openai",
    model_name: "gpt-4o-mini",
    base_url: "https://api.openai.com/v1",
    api_key: "",
  });
  const [clearApiKey, setClearApiKey] = useState(false);

  // Rules & Skills state
  const [rules, setRules] = useState<RulesConfig | null>(null);
  const [skills, setSkills] = useState<SkillDefinition[]>([]);
  const [selectedSkill, setSelectedSkill] = useState<SkillDefinition | null>(null);
  const [skillRunOutput, setSkillRunOutput] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  };

  const loadAll = useCallback(async () => {
    const [colRes, brainRes] = await Promise.all([api.getCollectors(), api.getStudioBrain()]);
    setCollectors(colRes.collectors);
    setPrivacy(colRes.privacy);
    setUserMd(brainRes.user_md);
    setMemoryMd(brainRes.memory_md);
    setModelCfg(brainRes.model_config);
    setRules(brainRes.rules);
    setMcpServers(brainRes.mcp_servers.servers || []);
    setSkills(brainRes.skills);
    setSelectedSkill((prev) => {
      if (prev) {
        return brainRes.skills.find((s) => s.name === prev.name) || brainRes.skills[0] || null;
      }
      return brainRes.skills[0] || null;
    });
  }, []);

  useEffect(() => {
    loadAll().catch(console.error);
  }, [loadAll]);

  const toggleCollector = async (c: CollectorStatus) => {
    await api.patchCollector(c.id, { enabled: !c.enabled });
    await loadAll();
    showToast(`${c.name} ${!c.enabled ? "enabled" : "disabled"}`);
  };

  const syncCollectorNow = async (id: string) => {
    const res = await api.syncCollector(id);
    await loadAll();
    showToast(`${id}: ${res.status} (${res.ingested_count} ingested)`);
  };

  const savePrivacy = async (next: PrivacyConfig) => {
    await api.updatePrivacy(next);
    setPrivacy(next);
    showToast("Privacy rules saved to RULES.yaml");
  };

  const pauseCollectors30m = async () => {
    const pauseUntil = new Date(Date.now() + 30 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
    await savePrivacy({ ...privacy, privacy_pause_until: pauseUntil });
  };

  const resumeCollectors = async () => {
    await savePrivacy({ ...privacy, privacy_pause_until: null });
  };

  const handleSaveBrain = async () => {
    const [, , savedModel] = await Promise.all([
      api.saveUserMd(userMd),
      api.saveMemoryMd(memoryMd),
      api.saveModelConfig({ ...modelCfg, clear_api_key: clearApiKey }),
    ]);
    setModelCfg(savedModel);
    setClearApiKey(false);
    showToast("Saved USER.md, MEMORY.md & Model configuration");
  };

  const handleSaveRules = async (updated: RulesConfig) => {
    await api.saveRules(updated);
    setRules(updated);
    showToast("Saved RULES.yaml");
  };

  const handleSaveSkill = async () => {
    if (!selectedSkill) return;
    await api.saveSkill(selectedSkill);
    await loadAll();
    showToast(`Saved skill ${selectedSkill.name}.md`);
  };

  const handleTestRunSkill = async () => {
    if (!selectedSkill) return;
    setSkillRunOutput("Running...");
    const res = await api.runSkill(selectedSkill.name);
    setSkillRunOutput(
      `Decision: ${res.decision} | Tools: [${res.tool_calls.join(", ")}]\n${res.output_text}`
    );
    await onInboxChanged();
  };

  const handleNewSkill = () => {
    setSelectedSkill({
      name: "custom-focus-check",
      description: "Custom user-authored behavioral playbook.",
      enabled: true,
      allowed_tools: ["get_today_summary", "create_nudge"],
      default_autonomy: "L1_NOTIFY",
      instructions: "# Custom Playbook\n\n1. Inspect `get_today_summary`.\n2. Emit one concise nudge via `create_nudge`.",
    });
  };

  return (
    <div className="space-y-5">
      {/* Studio Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.04)] p-3 px-4">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: "collectors", label: "Collectors & Privacy", icon: Shield },
            { id: "brain", label: "Brain, Memory & LLM", icon: Brain },
            { id: "rules", label: "Rules & Autonomy", icon: Sliders },
            { id: "skills", label: "Skills Library", icon: Wrench },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSection(tab.id as typeof section)}
                className={`inline-flex items-center gap-1.5 text-xs font-medium px-3.5 py-2 rounded-xl transition cursor-pointer ${
                  section === tab.id
                    ? "bg-[#1D1D1F] text-white"
                    : "bg-[#F5F5F7] text-[#424245] hover:bg-[#E8E8ED]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {toast && (
          <span className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full">
            {toast}
          </span>
        )}
      </div>

      {/* 1. Collectors & Privacy */}
      {section === "collectors" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 space-y-4">
            <div className="rounded-2xl bg-white border border-black/[0.06] p-5 space-y-3">
              <h3 className="text-base font-semibold text-[#1D1D1F]">Modular Collector Registry</h3>
              <p className="text-xs text-[#6E6E73]">
                Toggle local watchers or external MCP sources. All events pass the Privacy Gate before hitting SQLite.
              </p>

              <div className="space-y-2.5">
                {collectors.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-xl bg-[#FBFBFD] border border-black/[0.06] p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-[#1D1D1F]">{c.name}</span>
                        <span
                          className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${
                            c.last_status === "live"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : c.last_status === "simulator"
                              ? "bg-blue-50 text-[#0071E3] border-blue-200"
                              : c.last_status === "paused"
                              ? "bg-amber-50 text-amber-800 border-amber-200"
                              : "bg-slate-100 text-slate-600 border-slate-200"
                          }`}
                        >
                          {c.last_status}
                        </span>
                      </div>
                      <p className="text-xs text-[#6E6E73] mt-0.5 tabular-nums">
                        Interval: {c.interval_seconds}s · Last ingested: {c.last_ingested_count}
                        {c.last_error ? ` · Error: ${c.last_error.slice(0, 80)}` : ""}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => syncCollectorNow(c.id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-white border border-black/10 px-2.5 py-1.5 text-xs font-medium hover:bg-[#F5F5F7] cursor-pointer"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Sync
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleCollector(c)}
                        className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
                          c.enabled
                            ? "bg-emerald-600 text-white"
                            : "bg-[#E8E8ED] text-[#424245]"
                        }`}
                      >
                        {c.enabled ? "Enabled" : "Disabled"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* External MCP Servers */}
            <div className="rounded-2xl bg-white border border-black/[0.06] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-[#1D1D1F]">
                    External MCP Servers (config/mcp_servers.json)
                  </h3>
                  <p className="text-xs text-[#6E6E73]">Calendar, Tasks, or GitHub context feeds</p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await api.saveMcpServers(mcpServers);
                    showToast("Saved mcp_servers.json");
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#1D1D1F] text-white text-xs font-medium px-3 py-1.5 cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  Save MCP Config
                </button>
              </div>
              <div className="space-y-2">
                {mcpServers.map((srv, idx) => (
                  <div
                    key={srv.id}
                    className="rounded-xl bg-[#FBFBFD] border border-black/[0.06] p-3 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-[#1D1D1F]">{srv.name}</span>
                      <span className="ml-2 text-[#86868B]">{srv.transport}</span>
                      <p className="text-[#6E6E73] text-[11px]">{srv.url || srv.command}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setMcpServers((prev) =>
                          prev.map((s, i) => (i === idx ? { ...s, enabled: !s.enabled } : s))
                        )
                      }
                      className={`px-3 py-1 rounded-lg font-medium cursor-pointer ${
                        srv.enabled ? "bg-emerald-600 text-white" : "bg-[#E8E8ED] text-[#424245]"
                      }`}
                    >
                      {srv.enabled ? "Enabled" : "Disabled"}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Privacy Blocklist Editor */}
          <div className="lg:col-span-5 rounded-2xl bg-white border border-black/[0.06] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-[#1D1D1F]">Pre-DB Privacy Filter</h3>
                <p className="text-xs text-[#6E6E73]">
                  Blocked apps drop completely; matching title keywords redact to [REDACTED].
                </p>
              </div>
              {privacy.privacy_pause_until ? (
                <button
                  type="button"
                  onClick={resumeCollectors}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 text-white text-xs font-medium px-3 py-1.5 cursor-pointer"
                >
                  Resume
                </button>
              ) : (
                <button
                  type="button"
                  onClick={pauseCollectors30m}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-xs font-medium px-3 py-1.5 cursor-pointer"
                >
                  <PauseCircle className="h-3.5 w-3.5" />
                  Pause 30m
                </button>
              )}
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-[#1D1D1F]">Blocked Apps</p>
              <div className="flex flex-wrap gap-1.5">
                {privacy.blocked_apps.map((app) => (
                  <span
                    key={app}
                    className="inline-flex items-center gap-1 text-xs bg-[#F5F5F7] border border-black/10 px-2.5 py-1 rounded-lg"
                  >
                    {app}
                    <button
                      type="button"
                      onClick={() =>
                        savePrivacy({
                          ...privacy,
                          blocked_apps: privacy.blocked_apps.filter((x) => x !== app),
                        })
                      }
                      className="text-[#86868B] hover:text-rose-600 cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newBlockedApp}
                  onChange={(e) => setNewBlockedApp(e.target.value)}
                  placeholder="Add app (e.g. keepass.exe)"
                  className="flex-1 rounded-lg border border-black/10 px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newBlockedApp.trim()) return;
                    savePrivacy({
                      ...privacy,
                      blocked_apps: [...privacy.blocked_apps, newBlockedApp.trim()],
                    });
                    setNewBlockedApp("");
                  }}
                  className="rounded-lg bg-[#1D1D1F] text-white text-xs px-3 py-1.5 cursor-pointer"
                >
                  Add
                </button>
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-black/[0.06]">
              <p className="text-xs font-medium text-[#1D1D1F]">Redacted Title Keywords</p>
              <div className="flex flex-wrap gap-1.5">
                {privacy.redacted_title_keywords.map((kw) => (
                  <span
                    key={kw}
                    className="inline-flex items-center gap-1 text-xs bg-amber-50/70 border border-amber-200 px-2.5 py-1 rounded-lg text-amber-900"
                  >
                    {kw}
                    <button
                      type="button"
                      onClick={() =>
                        savePrivacy({
                          ...privacy,
                          redacted_title_keywords: privacy.redacted_title_keywords.filter(
                            (x) => x !== kw
                          ),
                        })
                      }
                      className="text-amber-700 hover:text-rose-600 cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newKeyword}
                  onChange={(e) => setNewKeyword(e.target.value)}
                  placeholder="Add keyword (e.g. otp, salary)"
                  className="flex-1 rounded-lg border border-black/10 px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newKeyword.trim()) return;
                    savePrivacy({
                      ...privacy,
                      redacted_title_keywords: [
                        ...privacy.redacted_title_keywords,
                        newKeyword.trim(),
                      ],
                    });
                    setNewKeyword("");
                  }}
                  className="rounded-lg bg-[#1D1D1F] text-white text-xs px-3 py-1.5 cursor-pointer"
                >
                  Add
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. Brain, Memory & Model Provider */}
      {section === "brain" && (
        <div className="space-y-5">
          <div className="rounded-2xl bg-white border border-black/[0.06] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-[#1D1D1F] flex items-center gap-2">
                  <Cpu className="h-4 w-4 text-[#0071E3]" />
                  Pydantic AI Model Provider (Model-Agnostic)
                </h3>
                <p className="text-xs text-[#6E6E73]">
                  Switch between Gemini, Anthropic, OpenAI, local Ollama, or a custom OpenAI-compatible proxy.
                </p>
              </div>
              <button
                type="button"
                onClick={handleSaveBrain}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1D1D1F] text-white text-xs font-medium px-4 py-2 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                Save Brain & Model
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
              <label className="space-y-1">
                <span className="font-medium text-[#6E6E73]">Provider</span>
                <select
                  value={modelCfg.provider}
                  onChange={(e) => setModelCfg({ ...modelCfg, provider: e.target.value })}
                  className="w-full rounded-lg border border-black/15 px-3 py-2 bg-white"
                >
                  <option value="openai">OpenAI</option>
                  <option value="gemini">Google Gemini</option>
                  <option value="anthropic">Anthropic Claude</option>
                  <option value="ollama">Ollama (Local)</option>
                  <option value="custom">Custom OpenAI Proxy</option>
                  <option value="test">TestModel (Offline CI)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="font-medium text-[#6E6E73]">Model Name</span>
                <input
                  type="text"
                  value={modelCfg.model_name}
                  onChange={(e) => setModelCfg({ ...modelCfg, model_name: e.target.value })}
                  placeholder="gpt-4o-mini / gemini-2.5-flash / llama3.2"
                  className="w-full rounded-lg border border-black/15 px-3 py-2"
                />
              </label>

              <label className="space-y-1">
                <span className="font-medium text-[#6E6E73]">Base URL (Ollama/Proxy)</span>
                <input
                  type="text"
                  value={modelCfg.base_url}
                  onChange={(e) => setModelCfg({ ...modelCfg, base_url: e.target.value })}
                  placeholder="http://localhost:11434/v1"
                  className="w-full rounded-lg border border-black/15 px-3 py-2"
                />
              </label>

              <label className="space-y-1">
                <span className="font-medium text-[#6E6E73]">API Key (stored locally)</span>
                <input
                  type="password"
                  value={modelCfg.api_key}
                  onChange={(e) => {
                    setClearApiKey(false);
                    setModelCfg({ ...modelCfg, api_key: e.target.value });
                  }}
                  placeholder={
                    modelCfg.has_api_key
                      ? `Stored ${modelCfg.api_key_masked} — type a new key to replace`
                      : "Optional (leave blank for offline/Ollama)"
                  }
                  className="w-full rounded-lg border border-black/15 px-3 py-2"
                />
                {modelCfg.has_api_key && (
                  <button
                    type="button"
                    onClick={() => {
                      setModelCfg({ ...modelCfg, api_key: "" });
                      setClearApiKey((prev) => !prev);
                    }}
                    className="text-xs font-medium text-[#0071E3] hover:underline cursor-pointer"
                  >
                    {clearApiKey ? "Keep stored key on save" : "Clear stored key on save"}
                  </button>
                )}
              </label>

              <p className="rounded-lg bg-[#E9F1ED] border border-[#0E6E5C]/25 px-3 py-2 text-[11.5px] leading-relaxed text-[#0A5446]">
                Your key is masked on screen and stored only in this browser's vault —
                the website never sends it anywhere. Live third-party LLM calls are
                blocked here by the Content-Security-Policy and run exclusively through
                the Local Desktop Bridge. The deterministic commands (/log, /simulate,
                /brief, /focus, /rule) work immediately with zero API key.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-2xl bg-white border border-black/[0.06] p-5 space-y-2">
              <h4 className="text-sm font-semibold text-[#1D1D1F]">USER.md (Identity & Targets)</h4>
              <textarea
                rows={12}
                value={userMd}
                onChange={(e) => setUserMd(e.target.value)}
                className="w-full rounded-xl bg-[#FBFBFD] border border-black/10 p-3 font-mono text-xs outline-none focus:border-[#0071E3]"
              />
            </div>

            <div className="rounded-2xl bg-white border border-black/[0.06] p-5 space-y-2">
              <h4 className="text-sm font-semibold text-[#1D1D1F]">MEMORY.md (Agent Learnings)</h4>
              <textarea
                rows={12}
                value={memoryMd}
                onChange={(e) => setMemoryMd(e.target.value)}
                className="w-full rounded-xl bg-[#FBFBFD] border border-black/10 p-3 font-mono text-xs outline-none focus:border-[#0071E3]"
              />
            </div>
          </div>
        </div>
      )}

      {/* 3. Rules & Autonomy Builder */}
      {section === "rules" && rules && (
        <div className="rounded-2xl bg-white border border-black/[0.06] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-[#1D1D1F]">
                Deterministic Rules & Autonomy Builder (RULES.yaml)
              </h3>
              <p className="text-xs text-[#6E6E73]">
                Evaluated deterministically every 5 minutes—zero LLM cost unless a trigger fires.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleSaveRules(rules)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1D1D1F] text-white text-xs font-medium px-4 py-2 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              Save RULES.yaml
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-[#FBFBFD] border border-black/[0.06] rounded-xl p-3.5 text-xs">
            <label className="space-y-1">
              <span className="font-medium text-[#6E6E73]">Quiet Hours Start</span>
              <input
                type="time"
                value={rules.quiet_hours.start}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    quiet_hours: { ...rules.quiet_hours, start: e.target.value },
                  })
                }
                className="w-full rounded-lg border border-black/15 px-2.5 py-1.5 bg-white"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-[#6E6E73]">Quiet Hours End</span>
              <input
                type="time"
                value={rules.quiet_hours.end}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    quiet_hours: { ...rules.quiet_hours, end: e.target.value },
                  })
                }
                className="w-full rounded-lg border border-black/15 px-2.5 py-1.5 bg-white"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-[#6E6E73]">Max Daily Agent Runs (Budget Cap)</span>
              <input
                type="number"
                min={1}
                max={100}
                value={rules.max_daily_agent_runs}
                onChange={(e) =>
                  setRules({ ...rules, max_daily_agent_runs: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-black/15 px-2.5 py-1.5 bg-white"
              />
            </label>
          </div>

          <div className="space-y-2.5">
            {rules.triggers.map((trig, idx) => (
              <div
                key={trig.id}
                className="rounded-xl bg-[#FBFBFD] border border-black/[0.06] p-4 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1 min-w-[240px]">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm text-[#1D1D1F]">{trig.name}</span>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-white border border-black/10 text-[#6E6E73]">
                      skill: {trig.skill}
                    </span>
                  </div>
                  <p className="text-[#6E6E73]">{trig.description}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1 text-[#6E6E73]">
                    Cooldown(m)
                    <input
                      type="number"
                      value={trig.cooldown_minutes}
                      onChange={(e) =>
                        setRules({
                          ...rules,
                          triggers: rules.triggers.map((t, i) =>
                            i === idx ? { ...t, cooldown_minutes: Number(e.target.value) } : t
                          ),
                        })
                      }
                      className="w-16 rounded-lg border border-black/15 px-2 py-1 bg-white"
                    />
                  </label>

                  <select
                    value={trig.autonomy}
                    onChange={(e) =>
                      setRules({
                        ...rules,
                        triggers: rules.triggers.map((t, i) =>
                          i === idx ? { ...t, autonomy: e.target.value } : t
                        ),
                      })
                    }
                    className="rounded-lg border border-black/15 px-2.5 py-1 bg-white font-medium"
                  >
                    <option value="L1_NOTIFY">L1 Notify</option>
                    <option value="L2_APPROVE">L2 Ask Me</option>
                    <option value="L3_AUTO">L3 Auto</option>
                  </select>

                  <button
                    type="button"
                    onClick={() =>
                      setRules({
                        ...rules,
                        triggers: rules.triggers.map((t, i) =>
                          i === idx ? { ...t, enabled: !t.enabled } : t
                        ),
                      })
                    }
                    className={`rounded-lg px-3 py-1 font-medium cursor-pointer ${
                      trig.enabled
                        ? "bg-emerald-600 text-white"
                        : "bg-[#E8E8ED] text-[#424245]"
                    }`}
                  >
                    {trig.enabled ? "On" : "Off"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. Skills Library */}
      {section === "skills" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-4 rounded-2xl bg-white border border-black/[0.06] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#1D1D1F]">SKILL.md Playbooks</h3>
              <button
                type="button"
                onClick={handleNewSkill}
                className="inline-flex items-center gap-1 rounded-lg bg-[#F5F5F7] hover:bg-[#E8E8ED] px-2.5 py-1 text-xs font-medium cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                New
              </button>
            </div>

            <div className="space-y-1.5">
              {skills.map((sk) => (
                <button
                  key={sk.name}
                  type="button"
                  onClick={() => {
                    setSelectedSkill(sk);
                    setSkillRunOutput(null);
                  }}
                  className={`w-full text-left rounded-xl p-3 border text-xs transition cursor-pointer ${
                    selectedSkill?.name === sk.name
                      ? "bg-[#1D1D1F] text-white border-[#1D1D1F]"
                      : "bg-[#FBFBFD] hover:bg-[#F5F5F7] text-[#1D1D1F] border-black/[0.05]"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">{sk.name}</span>
                    <span className="text-[10px] opacity-80">{sk.default_autonomy}</span>
                  </div>
                  <p className="mt-1 opacity-80 line-clamp-2">{sk.description}</p>
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-8 rounded-2xl bg-white border border-black/[0.06] p-5 space-y-4">
            {selectedSkill ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-semibold text-[#1D1D1F]">
                    Edit Skill: {selectedSkill.name}
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleTestRunSkill}
                      className="inline-flex items-center gap-1 rounded-xl bg-[#0071E3] text-white text-xs font-medium px-3.5 py-2 cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Test Run Skill
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveSkill}
                      className="inline-flex items-center gap-1 rounded-xl bg-[#1D1D1F] text-white text-xs font-medium px-3.5 py-2 cursor-pointer"
                    >
                      <Save className="h-3.5 w-3.5" />
                      Save SKILL.md
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteSkill(selectedSkill.name);
                        setSelectedSkill(null);
                        await loadAll();
                        showToast(`Deleted ${selectedSkill.name}.md`);
                      }}
                      className="p-2 rounded-xl bg-rose-50 text-rose-600 hover:bg-rose-100 cursor-pointer"
                      title="Delete skill"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <label className="space-y-1">
                    <span className="font-medium text-[#6E6E73]">Skill Slug</span>
                    <input
                      type="text"
                      value={selectedSkill.name}
                      onChange={(e) =>
                        setSelectedSkill({ ...selectedSkill, name: e.target.value })
                      }
                      className="w-full rounded-lg border border-black/15 px-3 py-1.5"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-[#6E6E73]">Default Autonomy</span>
                    <select
                      value={selectedSkill.default_autonomy}
                      onChange={(e) =>
                        setSelectedSkill({
                          ...selectedSkill,
                          default_autonomy: e.target.value,
                        })
                      }
                      className="w-full rounded-lg border border-black/15 px-3 py-1.5 bg-white"
                    >
                      <option value="L1_NOTIFY">L1_NOTIFY</option>
                      <option value="L2_APPROVE">L2_APPROVE</option>
                      <option value="L3_AUTO">L3_AUTO</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-[#6E6E73]">Status</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedSkill({
                          ...selectedSkill,
                          enabled: !selectedSkill.enabled,
                        })
                      }
                      className={`w-full rounded-lg px-3 py-1.5 font-medium cursor-pointer ${
                        selectedSkill.enabled
                          ? "bg-emerald-600 text-white"
                          : "bg-[#E8E8ED] text-[#424245]"
                      }`}
                    >
                      {selectedSkill.enabled ? "Enabled" : "Disabled"}
                    </button>
                  </label>
                </div>

                <label className="block space-y-1 text-xs">
                  <span className="font-medium text-[#6E6E73]">Description</span>
                  <input
                    type="text"
                    value={selectedSkill.description}
                    onChange={(e) =>
                      setSelectedSkill({ ...selectedSkill, description: e.target.value })
                    }
                    className="w-full rounded-lg border border-black/15 px-3 py-1.5"
                  />
                </label>

                <div className="space-y-1.5 text-xs">
                  <span className="font-medium text-[#6E6E73] block">Allowed Tools Whitelist</span>
                  <div className="flex flex-wrap gap-1.5">
                    {ALL_TOOLS.map((t) => {
                      const active = selectedSkill.allowed_tools.includes(t);
                      return (
                        <button
                          key={t}
                          type="button"
                          onClick={() =>
                            setSelectedSkill({
                              ...selectedSkill,
                              allowed_tools: active
                                ? selectedSkill.allowed_tools.filter((x) => x !== t)
                                : [...selectedSkill.allowed_tools, t],
                            })
                          }
                          className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                            active
                              ? "bg-blue-50 text-[#0071E3] border-blue-200 font-medium"
                              : "bg-[#F5F5F7] text-[#6E6E73] border-black/[0.06]"
                          }`}
                        >
                          {t}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <label className="block space-y-1 text-xs">
                  <span className="font-medium text-[#6E6E73]">Playbook Markdown Instructions</span>
                  <textarea
                    rows={8}
                    value={selectedSkill.instructions}
                    onChange={(e) =>
                      setSelectedSkill({ ...selectedSkill, instructions: e.target.value })
                    }
                    className="w-full rounded-xl bg-[#FBFBFD] border border-black/10 p-3 font-mono text-xs outline-none focus:border-[#0071E3]"
                  />
                </label>

                {skillRunOutput && (
                  <pre className="rounded-xl bg-blue-50/60 border border-blue-200/80 p-3 text-xs text-[#1D1D1F] whitespace-pre-wrap">
                    {skillRunOutput}
                  </pre>
                )}
              </>
            ) : (
              <p className="text-xs text-[#86868B]">Select or create a SKILL.md playbook.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
