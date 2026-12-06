---
name: morning-briefing
description: Synthesizes verified Daylight HUD metrics, energy balance, and correlation signals into a calm daily brief.
enabled: true
allowed_tools:
  - get_today_summary
  - get_energy_balance
  - get_correlations
  - create_nudge
default_autonomy: L1_NOTIFY
---

# Morning Briefing & Night Audit Playbook

1. Always read verified numbers first via `get_today_summary` and `get_energy_balance`.
2. Check `get_correlations` for the strongest active behavioral lever (e.g. post-11 PM screen vs. wake drift).
3. Never recalculate calories, BMR, or percentages manually—quote exact numbers returned by the deterministic tools.
4. Emit one concise, supportive notification via `create_nudge` highlighting:
   - Remaining waking hours & focus progress
   - Calorie intake vs. approximate burn & protein gap
   - One concrete priority action for the next 2 hours
