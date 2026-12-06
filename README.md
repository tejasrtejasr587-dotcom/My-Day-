# My-Day (v0.1) — Personal Behavioral Twin & Life OS

**My-Day** is a lightweight, local-first Personal Behavioral Twin and Life OS (built on the Chronos OS v0.1 architecture) designed to run smoothly on a standard Windows 11 laptop (8 GB RAM) with zero cloud dependencies, Docker containers, or heavyweight ML runtimes.

It unifies passive desktop screen telemetry (ActivityWatch + built-in Windows fallback simulator), mobile companion sync readiness (`UsageStatsManager` + `Health Connect`), daily routines, workouts, grounded calorie intake (IFCT 2017 Indian staples + USDA FoodData Central), anti-double-counting energy expenditure, and deterministic 30/90-day trajectory analytics inside a calm, Apple HIG-inspired light-mode dashboard.

---

## Core Guarantees

1. **Deterministic Math First, LLM Second:** All calorie totals, Mifflin-St Jeor BMR, Net METs, step-overlap NEAT guards, TEF, EWMA weight trends, Adaptive TDEE, rolling Pearson/Spearman correlations, and 30/90-day projections run in unit-tested Python modules (`backend/engines/`). Optional LLM API keys in `.env` are used strictly for structured NL parsing and narrating pre-verified JSON metrics.
2. **Anti-Double-Counting Calorie Architecture:**
   - **Net Exercise (EAT):** `max(0, MET - 1.0) * weight_kg * duration_hours` (resting 1.0 MET and passive sitting/studying excluded).
   - **NEAT Step-Overlap Guard:** Ambulatory workout steps (running, walking, badminton, cricket) are subtracted from total daily `steps_count` before calculating walking NEAT.
   - **Wearable Priority:** Properly distinguishes Health Connect `TotalCaloriesBurnedRecord` (overrides full day when coverage >= 20h) vs. `ActiveCaloriesBurnedRecord` (replaces NEAT + EAT while preserving BMR + TEF).
   - **Adaptive TDEE Calibration:** Evaluates only completed past days (`kcal >= max(800, 0.5*BMR)`), applies EWMA (`alpha = 0.15`), rejects >1.5%/week outliers, and blends smoothly once >= 14 valid days exist.
3. **100% Local-First Privacy:** Data lives in `./data/chronos.db` (SQLite WAL mode, git-ignored).

---

## Windows 11 PowerShell Quickstart

> **Python 3.11+ Note:** If default `python` on your PATH points to an older version (e.g. Python 3.8), always use the Windows `py -3.11` launcher when creating the virtual environment.

### 1. Backend Setup & Seed (PowerShell)

```powershell
# 1. Create and activate Python 3.11 virtual environment
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1

# 2. Install lightweight dependencies
pip install -r requirements.txt

# 3. Seed realistic 14-day + today synthetic behavioral & nutrition history
python scripts\seed_demo_data.py

# 4. Run unit & API integration tests (must be 100% pass)
pytest -v

# 5. Start FastAPI backend on port 8000
uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
```

### 2. Frontend Dashboard Setup (Second PowerShell Window)

```powershell
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173** in your browser.

---

## Optional Configuration (`.env`)

Copy `.env.example` to `.env` if you want to customize timezone, ActivityWatch URL, or plug in an OpenAI-compatible LLM key for NL quick-log extraction:

```powershell
Copy-Item .env.example .env
```

Everything works 100% offline with zero `.env` changes using the deterministic rule parser (`backend/engines/quick_log_parser.py`) and built-in ActivityWatch simulator fallback (`backend/telemetry/activitywatch_poller.py`).

---

## Android Mobile Companion & Read-Only MCP Server

Send batched `UsageStatsManager` and `Health Connect` payloads to:

```http
POST http://127.0.0.1:8000/api/v1/ingest/mobile
Content-Type: application/json
```

Expose your local **My-Day** twin safely (read-only) to Claude Desktop, Cursor, or VS Code via **FastMCP**:

```powershell
# STDIO transport
.\.venv\Scripts\python.exe -m backend.mcp_server --transport stdio

# Streamable HTTP transport (port 8001)
.\.venv\Scripts\python.exe -m backend.mcp_server --transport streamable-http --port 8001
```

---

## Agent Studio & File-First Config (`./config/`)

Starter templates are tracked in `./config.templates/`. On first boot, **My-Day** copies missing files into git-ignored `./config/` (`USER.md`, `MEMORY.md`, `RULES.yaml`, `mcp_servers.json`, `skills/*.md`). You can edit them directly on disk or visually inside the **Agent Studio** tab.

See [ARCHITECTURE.md](ARCHITECTURE.md) and [AGENT_ARCHITECTURE.md](AGENT_ARCHITECTURE.md) for the full design and security audit.
