"""Narrates pre-verified deterministic metrics into a concise editorial daily brief."""

from __future__ import annotations

import json
import httpx

from backend.config import settings
from backend.schemas.models import DailyBrief, DaylightHud, EnergyBurnLog


def build_template_brief(hud: DaylightHud, energy: EnergyBurnLog) -> DailyBrief:
    """Deterministic clinical summary using verified HUD & Energy numbers only."""
    deep_hrs = round(hud.deep_work_minutes / 60.0, 1)
    dist_min = int(round(hud.distraction_minutes))
    net = int(round(hud.net_balance_kcal))
    net_label = f"{abs(net)} kcal deficit" if net < 0 else f"{net} kcal surplus"

    burn_qualifier = (
        f"Adaptive TDEE calibrated ({energy.valid_calibration_days} valid days)"
        if energy.is_calibrated
        else f"Approximate Burn (±{energy.uncertainty_pct:.0f}%)"
    )

    if hud.is_past_bedtime:
        headline = f"Past target bedtime by {hud.bedtime_overrun_minutes}m · {deep_hrs}h deep work logged"
    else:
        headline = f"{hud.waking_hours_remaining:.1f}h daylight left · {deep_hrs}h deep work · {net_label}"

    protein_pct = int(round((hud.protein_g / max(hud.target_protein_g, 1.0)) * 100.0))
    summary = (
        f"Logged {int(round(hud.intake_kcal))} kcal intake against {int(round(hud.approx_burn_kcal))} kcal "
        f"({burn_qualifier}). Focus ratio stands at {hud.deep_work_ratio_pct:.0f}% with {protein_pct}% of "
        f"your {int(round(hud.target_protein_g))}g protein target reached."
    )

    bullets = [
        f"Focus telemetry: {deep_hrs}h deep work vs. {dist_min}m distraction across merged devices.",
        f"Burn breakdown: {int(round(energy.bmr_kcal))} BMR + {int(round(energy.neat_steps_kcal + energy.neat_baseline_kcal))} NEAT + {int(round(energy.eat_workout_kcal))} Net EAT + {int(round(energy.tef_kcal))} TEF.",
        f"Routine adherence: {hud.routine_adherence_pct:.0f}% against wake ({hud.wake_time_local}) and focus targets.",
    ]

    return DailyBrief(
        headline=headline,
        summary=summary,
        bullets=bullets,
        narrator_mode="template",
    )


async def generate_daily_brief(hud: DaylightHud, energy: EnergyBurnLog) -> DailyBrief:
    """Optionally polish verified JSON metrics via LLM, falling back deterministically."""
    template = build_template_brief(hud, energy)
    api_key = (settings.llm_api_key or "").strip()
    if not api_key:
        return template

    verified_facts = {
        "headline_context": template.headline,
        "waking_hours_elapsed": hud.waking_hours_elapsed,
        "waking_hours_remaining": hud.waking_hours_remaining,
        "deep_work_hours": round(hud.deep_work_minutes / 60.0, 2),
        "distraction_minutes": round(hud.distraction_minutes, 0),
        "intake_kcal": hud.intake_kcal,
        "approx_burn_kcal": hud.approx_burn_kcal,
        "net_balance_kcal": hud.net_balance_kcal,
        "protein_g": hud.protein_g,
        "target_protein_g": hud.target_protein_g,
        "routine_adherence_pct": hud.routine_adherence_pct,
        "is_calibrated": energy.is_calibrated,
    }
    try:
        async with httpx.AsyncClient(timeout=6.0) as client:
            resp = await client.post(
                f"{settings.llm_base_url.rstrip('/')}/chat/completions",
                headers={"Authorization": f"Bearer {api_key}"},
                json={
                    "model": settings.llm_model,
                    "temperature": 0.2,
                    "response_format": {"type": "json_object"},
                    "messages": [
                        {
                            "role": "system",
                            "content": (
                                "You are a calm clinical life-OS editor. Rewrite the provided verified metrics "
                                "into a crisp JSON object {\"headline\": str, \"summary\": str, \"bullets\": [str]}. "
                                "Never invent or alter any number."
                            ),
                        },
                        {"role": "user", "content": json.dumps(verified_facts)},
                    ],
                },
            )
            resp.raise_for_status()
            parsed = json.loads(resp.json()["choices"][0]["message"]["content"])
            return DailyBrief(
                headline=str(parsed.get("headline") or template.headline),
                summary=str(parsed.get("summary") or template.summary),
                bullets=[str(b) for b in (parsed.get("bullets") or template.bullets)][:3],
                narrator_mode="llm",
            )
    except Exception:
        return template
