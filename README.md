<div align="center">

# ☀️ My-Day

### **Local-First Spatial Personal Behavioral Twin & Agentic Life OS**

*Your laptop screen time, Android phone usage, biometrics, nutrition, and 90-day future trajectory—unified in one calm, local-first Spatial Browser OS.*

[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-3776AB?style=flat-square&logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-Backend-009688?style=flat-square&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![React + TypeScript](https://img.shields.io/badge/React_18-TypeScript_&_Vite-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://vitejs.dev/)
[![Flutter + Kotlin](https://img.shields.io/badge/Android-Flutter_&_Kotlin-02569B?style=flat-square&logo=flutter&logoColor=white)](https://flutter.dev/)
[![Pydantic AI](https://img.shields.io/badge/Agent-Pydantic_AI-E92063?style=flat-square)](https://ai.pydantic.dev/)
[![FastMCP](https://img.shields.io/badge/MCP-FastMCP_Read--Only-111827?style=flat-square)](https://modelcontextprotocol.io/)
[![Local-First](https://img.shields.io/badge/Privacy-100%25_Local_SQLite-16A34A?style=flat-square&logo=sqlite&logoColor=white)](#privacy--security-by-design)

<p>
  <a href="#-why-my-day">Why My-Day</a> •
  <a href="#-inside-the-spatial-browser-os">Spatial OS Apps</a> •
  <a href="#-system-architecture">Architecture</a> •
  <a href="#-one-click-windows-11-quickstart">Quickstart</a> •
  <a href="#-android-companion-mobile">Android Companion</a> •
  <a href="#-read-only-fastmcp-server">MCP Server</a> •
  <a href="#-privacy--security-by-design">Security</a>
</p>

</div>

---

## ✨ Why My-Day?

Most "Life OS" apps and habit trackers fail for the same three reasons: **tedious manual logging**, **hallucinated AI math**, and **cloud-first surveillance** of your personal habits.

**My-Day** is engineered from the ground up around five strict principles:

| Principle | How My-Day Does It Differently |
| :--- | :--- |
| **🧲 90% Passive, 10% Active** | Desktop telemetry (**ActivityWatch** + optional **Screenpipe**) and **Android UsageStatsManager + Health Connect** flow in automatically. Everything else takes a **5-second voice/text Quick-Log** (*"Woke up 6:40, ate 2 masala dosa, 45m push workout"*) with zero forms and a **100% offline fallback parser**. |
| **📐 Deterministic Math First, LLM Second** | Zero-shot LLMs average ~52% accuracy on raw behavioral time-series. Every calorie, Net MET workout burn, Adaptive TDEE calibration, Pearson/Spearman correlation, and 30/90-day forecast runs in **unit-tested Python first**—the LLM handles only parsing, Generative UI routing, and coaching narration. |
| **🍛 Honest Bio-Energy & Indian + Global Foods** | Grounded against **IFCT 2017 (Indian staples)** + **USDA FoodData Central** (160+ foods with confidence badges & 1-click gram edits). Uses **Mifflin-St Jeor BMR**, **2024 Compendium Net METs** (`max(0, MET - 1.0)` so workouts never double-count BMR), step NEAT, macro-weighted TEF, Health Connect overrides, and **EWMA (`α = 0.15`) Adaptive TDEE** calibration after ≥14 days. |
| **🤖 File-First, Bounded Agentic Studio** | No black-box AI memory. Your twin runs off transparent, editable files (`USER.md`, `MEMORY.md`, `RULES.yaml`, `SKILL.md` playbooks), a **zero-token 5-minute deterministic trigger loop**, and a strict **`L1` Notify / `L2` Approve / `L3` Auto** gatekeeper. |
| **🔒 Zero-Docker Local-First Privacy** | Runs smoothly on **Windows 11 (8 GB RAM, zero Docker)** with all raw telemetry stored in local **SQLite (WAL mode)**. Pre-DB privacy filters redact sensitive apps/titles before writes, and LAN sync enforces constant-time token auth. |

---

## 🖥️ Inside the Spatial Browser OS

Built with a refined **Apple HIG light-mode aesthetic** (*Inter / Plus Jakarta Sans + JetBrains Mono*, 60fps Framer Motion, circadian background tinting across Morning, Midday, Evening, and Late Night—zero dark-neon clutter or WebGL bloat):

- **Top Bar & Dynamic Island (*My-Day Pulse*):** Live countdown of waking **Daylight Remaining**, breathing AI status dot, Energy Balance pill, inline `L2` agent approvals, and 1-click **Privacy Pause**.
- **`Ctrl+K` AI Spotlight & Generative UI:** Global command palette with typing, Web Speech voice input, and slash commands (`/log`, `/simulate`, `/brief`, `/focus`, `/rule`) rendering interactive **Generative UI Cards** (editable meal cards, trajectory deltas, clickable Timeline citations, and rule diffs).
- **Dual-Mode Architecture:** Auto-connects to your local FastAPI backend when running, or seamlessly launches in **Interactive Web Sandbox Mode** with 14 days of realistic synthetic data when opened standalone.

### The 6 Dock Apps

| App | What It Does |
| :--- | :--- |
| **☀️ Today *(Daylight Cockpit)*** | Real-time waking daylight ring, unified laptop + phone deep-work vs. distraction split, bio-energy balance, and inline 5-second Quick-Log bar. |
| **🕒 Timeline *(24h Life Stream)*** | Unified chronological stream merging laptop windows, Android apps, meals, workouts, classes, and sleep with click-to-edit tagging and SHA-256 deduplication. |
| **🔥 Energy & Fuel Studio** | Grounded meal logs with `Database Match` vs. `Estimated` badges, 1-click portion editing, stacked BMR + NEAT + Net MET + TEF chart, and EWMA weight vs. Adaptive TDEE curve. |
| **🔮 Future Mirror** | Interactive 30/90-day trajectory simulator with live What-If sliders (*Bedtime, Phone Limit, Deep Work, Calorie Delta, Workouts/Week*) and a grounded *"Note from 90-Day Future You"*. |
| **🧠 Agent Studio** | Visual control room for Collector toggles, Privacy Blocklist, split-view `USER.md` & `MEMORY.md` editors, `RULES.yaml` builder, model provider switcher, `SKILL.md` playbooks, and approval audit logs. |
| **🎧 Zen Focus** | Distraction-free fullscreen focus timer with built-in Web Audio brown-noise/rain synthesis (zero external audio files) that auto-logs deep-work blocks to your timeline. |

---

## 🏗️ System Architecture

```mermaid
flowchart LR
    subgraph Sources["1. Passive & Active Collectors"]
        AW["Desktop: ActivityWatch<br/>+ Optional Screenpipe"]
        MOB["Android Companion<br/>UsageStats + Health Connect"]
        QL["5-Second Quick-Log<br/>Voice / Text"]
        EXT["External MCP<br/>Calendar / GitHub / Notion"]
    end

    PF["🛡️ Pre-DB Privacy Filter<br/>Blocklist • Keyword Redact • Pause"]

    subgraph Core["2. Local-First Core (Windows 11 • Zero Docker)"]
        DB[("SQLite WAL<br/>data/chronos.db<br/>SHA-256 Idempotency")]
        ENG["Deterministic Python Engines<br/>Energy • Nutrition • Trajectory"]
        AG["Bounded Pydantic AI Runtime<br/>Zero-Token 5m Loop • L1/L2/L3 Gatekeeper"]
        CFG["File-First Config (./config/)<br/>USER.md • MEMORY.md • RULES.yaml • SKILL.md"]
    end

    subgraph Surfaces["3. Interfaces & Ecosystem"]
        OS["Spatial Browser OS<br/>React + TS + Vite<br/>Live Local / Sandbox Mode"]
        MCP["Read-Only FastMCP Server<br/>Claude Desktop • Cursor • VS Code"]
    end

    AW & MOB & QL & EXT --> PF --> DB
    DB <--> ENG
    CFG --> AG
    DB <--> AG
    ENG & AG --> OS
    DB --> MCP
```

---

## ⚡ One-Click Windows 11 Quickstart

Launch both the FastAPI backend and the Spatial Browser OS in one command:

```powershell
.\start-myday.ps1
```

To allow your **Android Companion** app on the same Wi-Fi network to push background telemetry batches to your laptop:

```powershell
.\start-myday.ps1 -LanSync
```

Then open:
- **Spatial OS:** `http://localhost:5173`
- **FastAPI OpenAPI Docs:** `http://localhost:8000/docs`

> **💡 Interactive Web Sandbox Mode:** Opening the frontend standalone without FastAPI running automatically switches into **Interactive Web Sandbox Mode** pre-loaded with 14 days of synthetic telemetry—ideal for instant demos and UI exploration.

---

## 🛠️ Manual Setup (Backend, Frontend & Mobile)

### 1. Backend (`py -3.11`)

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python scripts\seed_demo_data.py
pytest -v
uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
```

### 2. Frontend (`frontend/`)

```powershell
cd frontend
npm install
npx tsc --noEmit
npm run build
npm run dev
```

### 3. Android Companion (`mobile/`)

Closes the smartphone blind spot with native Kotlin bridges (`MethodChannel`) and offline-first Wi-Fi syncing:

- **`UsageStatsBridge.kt`** — Exact foreground app intervals via `UsageStatsManager.queryEvents()` with `AppOpsManager` verification, `<3s` noise filtering, and a 5-minute trailing cursor.
- **`HealthConnectBridge.kt`** — Aggregates Steps (`COUNT_TOTAL`), Sleep, Workouts, and Active/Total Calories with background permission checks.
- **`OfflineQueueDb.kt` & `MyDaySyncWorker.kt`** — Local `sqflite` queue flushed automatically via Android `WorkManager` every 30 minutes on unmetered Wi-Fi with SHA-256 deduplication and `X-MyDay-Token` auth.

Run static analysis & unit tests:

```powershell
cd mobile
flutter analyze
flutter test
```

---

## 🔌 Read-Only FastMCP Server

Query your Personal Behavioral Twin directly from **Claude Desktop**, **Cursor**, or **VS Code** over read-only MCP tools (`get_daylight_status`, `get_energy_summary`, `query_life_events`, `get_trajectory_report`):

```powershell
# STDIO transport (Claude Desktop / local IDE MCP)
.\.venv\Scripts\python.exe -m backend.mcp_server --transport stdio

# Streamable HTTP transport
.\.venv\Scripts\python.exe -m backend.mcp_server --transport streamable-http --port 8001
```

---

## 🛡️ Privacy & Security by Design

- **100% Local Data Ownership:** Raw events live exclusively in `./data/chronos.db` (SQLite WAL). Personal configs (`./config/USER.md`, `MEMORY.md`, `mcp_servers.json`), `.env*`, and `*.db*` files are strictly `.gitignore`d, while clean starter templates live in `./config.templates/`.
- **Pre-Write Privacy Filter:** Blocked apps, sensitive window title keywords, and active Privacy Pause windows are dropped *before* touching SQLite.
- **Hardened LAN Sync:** Constant-time `X-MyDay-Token` authentication (`hmac.compare_digest`) with fail-closed protection on non-loopback binds (`0.0.0.0`) so unknown devices on shared Wi-Fi cannot query or mutate your twin.
- **Secret Redaction & Prompt-Injection Defense:** Stored LLM API keys are masked in responses and redacted from error tracebacks and audit logs. Untrusted screen/app telemetry is wrapped in `<untrusted_telemetry>` boundaries before reaching any model, and all agent actions are recorded in a tamper-evident `agent_audit_log`.

---

## 📚 Architecture & Audit Documentation

| Document | Contents |
| :--- | :--- |
| **[`AUDIT_REPORT.md`](AUDIT_REPORT.md)** | Stage 0 full-stack audit & resolved technical risks. |
| **[`ARCHITECTURE.md`](ARCHITECTURE.md)** | Core calorie math, anti-double-counting invariants, SQLite schema & REST API contract. |
| **[`AGENT_ARCHITECTURE.md`](AGENT_ARCHITECTURE.md)** | Collector registry, pre-DB privacy filter, Pydantic AI gatekeeper (`L1`/`L2`/`L3`), and MCP safety design. |

---

<div align="center">
  <sub>Built local-first for focus, honest bio-energy math, and long-horizon clarity.</sub>
</div>
