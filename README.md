# My-Day — Local-First Spatial Personal Behavioral Twin & Agentic Life OS

**My-Day** unifies desktop screen telemetry (ActivityWatch + optional Screenpipe), Android phone usage & Health Connect sync, daily routines, grounded Indian + global calorie tracking (IFCT 2017 + USDA FoodData Central), anti-double-counting energy expenditure, deterministic 30/90-day trajectory simulation, and a model-agnostic Pydantic AI agent studio inside an Apple HIG light-mode **Spatial Browser OS**.

---

## One-Click Windows 11 Startup

```powershell
.\start-myday.ps1
```

To allow your Android Companion app on the same Wi-Fi network to push batches to your laptop:

```powershell
.\start-myday.ps1 -LanSync
```

Open **http://localhost:5173** (Spatial OS) or **http://localhost:8000/docs** (FastAPI OpenAPI).

> **Sandbox Mode:** Opening the frontend standalone without FastAPI running automatically enters **Interactive Web Sandbox Mode** with realistic 14-day synthetic data.

---

## Manual Backend, Frontend & Mobile Commands

### Backend (`py -3.11`)

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python scripts\seed_demo_data.py
pytest -v
uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
```

### Frontend (`frontend/`)

```powershell
cd frontend
npm install
npx tsc --noEmit
npm run build
npm run dev
```

### Android Companion (`mobile/`)

- Native Kotlin bridges: `UsageStatsBridge.kt`, `HealthConnectBridge.kt`, `OfflineQueueDb.kt`, `MyDaySyncWorker.kt`.
- Run static analysis & unit tests:

```powershell
cd mobile
flutter analyze
flutter test
```

---

## Read-Only FastMCP Server

Expose read-only My-Day tools (`get_daylight_status`, `get_energy_summary`, `query_life_events`, `get_trajectory_report`) to Claude Desktop, Cursor, or VS Code:

```powershell
.\.venv\Scripts\python.exe -m backend.mcp_server --transport stdio
# or Streamable HTTP:
.\.venv\Scripts\python.exe -m backend.mcp_server --transport streamable-http --port 8001
```

---

## Architecture & Audit Docs

- [`AUDIT_REPORT.md`](AUDIT_REPORT.md) — Stage 0 full-stack audit & resolved technical risks.
- [`ARCHITECTURE.md`](ARCHITECTURE.md) — Core calorie math, anti-double-counting invariants, schema & REST API contract.
- [`AGENT_ARCHITECTURE.md`](AGENT_ARCHITECTURE.md) — Collector registry, pre-DB privacy filter, Pydantic AI gatekeeper (`L1`/`L2`/`L3`), and MCP safety design.
