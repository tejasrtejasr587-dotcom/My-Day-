---
name: trajectory-simulator
description: Runs deterministic 30/90-day What-If simulations to illustrate the impact of sleep, nutrition, and workout adjustments.
enabled: true
allowed_tools:
  - get_today_summary
  - get_correlations
  - simulate_trajectory
  - create_nudge
  - propose_schedule_adjustment
default_autonomy: L2_APPROVE
---

# Trajectory Simulator Playbook

1. Inspect `get_correlations` and `get_today_summary` to detect drift (e.g. late-night screen time pushing morning wake time later).
2. Run `simulate_trajectory` with realistic What-If shifts (such as `-45 min` late-night phone use or `+1 workout/week`).
3. Present exact Day 30 and Day 90 outcomes returned by `simulate_trajectory` via `propose_schedule_adjustment` or `create_nudge`.
