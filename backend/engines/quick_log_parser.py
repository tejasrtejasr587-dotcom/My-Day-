"""Two-stage 5-second quick-log parser (optional LLM extraction + deterministic rule fallback)."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any, Literal

import httpx

from backend.config import settings
from backend.schemas.models import MealType

MEAL_VERBS_RE = re.compile(
    r"\b(?:ate|eat|had|drank|drink|consumed|breakfast|lunch|dinner|snack|meal)\b",
    re.IGNORECASE,
)
WORKOUT_VERBS_RE = re.compile(
    r"\b(?:did|worked\s*out|workout|trained|exercised|ran|run|jogged|walked|cycled|swam|played|lifted)\b",
    re.IGNORECASE,
)
WAKE_RE = re.compile(
    r"\b(?:woke\s*up|wake\s*up|awakened)\s*(?:at|around|@)?\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b",
    re.IGNORECASE,
)
SLEEP_RE = re.compile(
    r"\b(?:slept|went\s*to\s*sleep|went\s*to\s*bed|sleep)\s*(?:at|around|@)?\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b",
    re.IGNORECASE,
)
WEIGHT_RE = re.compile(
    r"\b(?:weight|weighed|bw)\s*(?:is|was|:|at)?\s*(\d{2,3}(?:\.\d{1,2})?)\s*(?:kg|kgs)?\b",
    re.IGNORECASE,
)
DURATION_RE = re.compile(
    r"(\d+(?:\.\d+)?)\s*(min|mins|minute|minutes|hr|hrs|hour|hours|m|h)\b",
    re.IGNORECASE,
)

FOOD_QUANTITY_RE = re.compile(
    r"^(\d+(?:\.\d+)?|half|one|two|three|four|five|six|a|an)\s*"
    r"(g|gm|gms|gram|grams|kg|ml|l|liter|tsp|teaspoon|tbsp|tablespoon|cups?|glass(?:es)?|"
    r"katori|bowls?|plates?|scoops?|slices?|pieces?|pcs?|servings?|handful|bars?|jar|pack|rolls?|wraps?|shaker)?\s*"
    r"(?:of\s+)?(.+)$",
    re.IGNORECASE,
)

WORD_NUMBERS: dict[str, float] = {
    "a": 1.0,
    "an": 1.0,
    "one": 1.0,
    "two": 2.0,
    "three": 3.0,
    "four": 4.0,
    "five": 5.0,
    "six": 6.0,
    "half": 0.5,
}

WEIGHT_UNITS = {"g", "gm", "gms", "gram", "grams", "kg", "ml", "l", "liter"}


@dataclass
class ParsedRoutineIntent:
    action: Literal["wake", "sleep"]
    hhmm_local: str


@dataclass
class ParsedMealItemIntent:
    item_name: str
    quantity: float = 1.0
    unit: str = "serving"
    explicit_grams: float | None = None


@dataclass
class ParsedMealIntent:
    meal_type_hint: MealType | None = None
    items: list[ParsedMealItemIntent] = field(default_factory=list)


@dataclass
class ParsedWorkoutIntent:
    activity_name: str
    duration_min: float


@dataclass
class ParsedStudyIntent:
    category: Literal["deep_work", "college"]
    label: str
    duration_min: float


@dataclass
class QuickLogParseResult:
    parser_mode: Literal["llm", "deterministic"]
    routines: list[ParsedRoutineIntent] = field(default_factory=list)
    meals: list[ParsedMealIntent] = field(default_factory=list)
    workouts: list[ParsedWorkoutIntent] = field(default_factory=list)
    focus_blocks: list[ParsedStudyIntent] = field(default_factory=list)
    weight_kg: float | None = None


def _to_24h_hhmm(hour_str: str, minute_str: str | None, ampm: str | None, is_sleep: bool = False) -> str:
    hour = int(hour_str)
    minute = int(minute_str) if minute_str else 0
    if ampm:
        tag = ampm.lower()
        if tag == "pm" and hour < 12:
            hour += 12
        elif tag == "am" and hour == 12:
            hour = 0
    elif is_sleep and 8 <= hour <= 11:
        hour += 12
    hour = max(0, min(23, hour))
    minute = max(0, min(59, minute))
    return f"{hour:02d}:{minute:02d}"


def _infer_meal_type(text: str) -> MealType | None:
    low = text.lower()
    for candidate in ("breakfast", "lunch", "dinner", "snack"):
        if candidate in low:
            return candidate  # type: ignore[return-value]
    return None


def _split_top_clauses(raw: str) -> list[str]:
    """
    Split a natural log into top-level clauses without breaking compound food lists.
    E.g., "Woke up at 6:40, ate 2 masala dosa with sambar and 1 boiled egg, did 45 min weight lifting"
    """
    # Insert boundary markers before known action prefixes if user omitted commas
    normalized = re.sub(
        r"\s+(?:and|then)\s+(?=(?:woke\s*up|wake\s*up|slept|went\s*to\s*(?:sleep|bed)|ate|had|drank|did|worked\s*out|ran|jogged|walked|cycled|played|studied|coded|weight)\b)",
        " ; ",
        raw.strip(),
        flags=re.IGNORECASE,
    )
    parts = [p.strip() for p in re.split(r"[,;\n]+", normalized) if p.strip()]
    return parts


def _parse_food_fragment(fragment: str) -> ParsedMealItemIntent | None:
    cleaned = fragment.strip()
    cleaned = re.sub(
        r"^(?:breakfast|lunch|dinner|snack|meal)\s*[:\-]?\s*",
        "",
        cleaned,
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(
        r"^(?:i\s+)?(?:ate|eat|had|drank|drink|consumed)\s+",
        "",
        cleaned,
        flags=re.IGNORECASE,
    ).strip()
    if not cleaned:
        return None

    m = FOOD_QUANTITY_RE.match(cleaned)
    if not m:
        return ParsedMealItemIntent(item_name=cleaned, quantity=1.0, unit="serving")

    raw_qty, raw_unit, item_name = m.groups()
    qty_lower = raw_qty.lower()
    qty = WORD_NUMBERS.get(qty_lower) if qty_lower in WORD_NUMBERS else float(raw_qty)
    unit = (raw_unit or "serving").lower()
    item_name = item_name.strip(" .")
    if not item_name:
        return None

    explicit_grams: float | None = None
    if unit in WEIGHT_UNITS:
        multiplier = 1000.0 if unit in {"kg", "l", "liter"} else 1.0
        explicit_grams = round(qty * multiplier, 1)

    return ParsedMealItemIntent(
        item_name=item_name,
        quantity=qty,
        unit=unit,
        explicit_grams=explicit_grams,
    )


def parse_quick_log_deterministic(raw_text: str) -> QuickLogParseResult:
    """100% offline deterministic clause/regex parser producing typed intents."""
    result = QuickLogParseResult(parser_mode="deterministic")
    clauses = _split_top_clauses(raw_text)

    pending_meal_items: list[ParsedMealItemIntent] = []
    meal_hint = _infer_meal_type(raw_text)

    for clause in clauses:
        # 1. Check weight measurement
        wm = WEIGHT_RE.search(clause)
        if wm:
            val = float(wm.group(1))
            if 30.0 <= val <= 300.0:
                result.weight_kg = round(val, 2)
                continue

        # 2. Check wake / sleep routines
        wake_m = WAKE_RE.search(clause)
        if wake_m:
            hhmm = _to_24h_hhmm(wake_m.group(1), wake_m.group(2), wake_m.group(3), is_sleep=False)
            result.routines.append(ParsedRoutineIntent(action="wake", hhmm_local=hhmm))
            continue

        sleep_m = SLEEP_RE.search(clause)
        if sleep_m:
            hhmm = _to_24h_hhmm(sleep_m.group(1), sleep_m.group(2), sleep_m.group(3), is_sleep=True)
            result.routines.append(ParsedRoutineIntent(action="sleep", hhmm_local=hhmm))
            continue

        # 3. Check duration-based blocks (workouts OR study/college)
        dur_m = DURATION_RE.search(clause)
        if dur_m:
            dur_val = float(dur_m.group(1))
            dur_unit = dur_m.group(2).lower()
            duration_min = dur_val * 60.0 if dur_unit.startswith("h") else dur_val

            low_c = clause.lower()
            if any(k in low_c for k in ("studied", "study", "coded", "coding", "deep work", "lecture", "college", "class")):
                category: Literal["deep_work", "college"] = (
                    "college" if any(k in low_c for k in ("lecture", "college", "class")) else "deep_work"
                )
                label = re.sub(DURATION_RE, "", clause).strip(" :-") or (
                    "College Session" if category == "college" else "Deep Work Session"
                )
                result.focus_blocks.append(
                    ParsedStudyIntent(category=category, label=label.title(), duration_min=round(duration_min, 1))
                )
                continue

            # Treat as workout
            cleaned_act = re.sub(DURATION_RE, "", clause)
            cleaned_act = re.sub(
                r"^(?:i\s+)?(?:did|worked\s*out|trained|exercised|played|for|of)\s+",
                "",
                cleaned_act.strip(),
                flags=re.IGNORECASE,
            )
            cleaned_act = re.sub(r"\b(?:for|of)\b", "", cleaned_act, flags=re.IGNORECASE).strip(" .:-")
            if not cleaned_act:
                cleaned_act = "Workout"
            result.workouts.append(
                ParsedWorkoutIntent(activity_name=cleaned_act, duration_min=round(duration_min, 1))
            )
            continue

        # 4. Check meal clauses or comma-separated food items inside an active meal context
        if MEAL_VERBS_RE.search(clause) or pending_meal_items or not WORKOUT_VERBS_RE.search(clause):
            clause_hint = _infer_meal_type(clause)
            if clause_hint:
                meal_hint = clause_hint
            # Split inner "with" / "and" / "+" food connectors
            sub_items = re.split(r"\s+(?:with|and|\+|&)\s+", clause, flags=re.IGNORECASE)
            for frag in sub_items:
                parsed_item = _parse_food_fragment(frag)
                if parsed_item is not None:
                    pending_meal_items.append(parsed_item)

    if pending_meal_items:
        result.meals.append(ParsedMealIntent(meal_type_hint=meal_hint, items=pending_meal_items))

    return result


async def parse_quick_log(raw_text: str) -> QuickLogParseResult:
    """
    Parse natural-language quick log into structured intents.
    Uses LLM JSON extraction only if `LLM_API_KEY` is configured; never performs LLM math.
    Falls back seamlessly to deterministic rule/regex parsing.
    """
    api_key = (settings.llm_api_key or "").strip()
    if not api_key:
        return parse_quick_log_deterministic(raw_text)

    system_prompt = (
        "Extract structured JSON intents from a personal behavioral log. "
        "Do NOT calculate calories or macros. Return strictly valid JSON with keys: "
        '"routines": [{"action": "wake"|"sleep", "hhmm_local": "HH:MM"}], '
        '"meals": [{"meal_type_hint": "breakfast"|"lunch"|"dinner"|"snack"|null, '
        '"items": [{"item_name": str, "quantity": float, "unit": str, "explicit_grams": float|null}]}], '
        '"workouts": [{"activity_name": str, "duration_min": float}], '
        '"focus_blocks": [{"category": "deep_work"|"college", "label": str, "duration_min": float}], '
        '"weight_kg": float|null.'
    )
    payload = {
        "model": settings.llm_model,
        "temperature": 0.0,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": raw_text},
        ],
    }
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(
                f"{settings.llm_base_url.rstrip('/')}/chat/completions",
                headers={"Authorization": f"Bearer {api_key}"},
                json=payload,
            )
            resp.raise_for_status()
            data = resp.json()
            content = data["choices"][0]["message"]["content"]
            parsed: dict[str, Any] = json.loads(content)

        out = QuickLogParseResult(parser_mode="llm")
        for r in parsed.get("routines", []):
            if r.get("action") in ("wake", "sleep") and r.get("hhmm_local"):
                out.routines.append(
                    ParsedRoutineIntent(action=r["action"], hhmm_local=str(r["hhmm_local"])[:5])
                )
        for m in parsed.get("meals", []):
            items = []
            for item in m.get("items", []):
                if item.get("item_name"):
                    items.append(
                        ParsedMealItemIntent(
                            item_name=str(item["item_name"]),
                            quantity=float(item.get("quantity") or 1.0),
                            unit=str(item.get("unit") or "serving"),
                            explicit_grams=float(item["explicit_grams"]) if item.get("explicit_grams") else None,
                        )
                    )
            if items:
                hint = m.get("meal_type_hint")
                out.meals.append(
                    ParsedMealIntent(
                        meal_type_hint=hint if hint in ("breakfast", "lunch", "dinner", "snack") else None,
                        items=items,
                    )
                )
        for w in parsed.get("workouts", []):
            if w.get("activity_name") and float(w.get("duration_min") or 0) > 0:
                out.workouts.append(
                    ParsedWorkoutIntent(
                        activity_name=str(w["activity_name"]),
                        duration_min=float(w["duration_min"]),
                    )
                )
        for fb in parsed.get("focus_blocks", []):
            if fb.get("label") and float(fb.get("duration_min") or 0) > 0:
                cat = fb.get("category") if fb.get("category") in ("deep_work", "college") else "deep_work"
                out.focus_blocks.append(
                    ParsedStudyIntent(category=cat, label=str(fb["label"]), duration_min=float(fb["duration_min"]))
                )
        if parsed.get("weight_kg"):
            val = float(parsed["weight_kg"])
            if 30.0 <= val <= 300.0:
                out.weight_kg = round(val, 2)

        if any([out.routines, out.meals, out.workouts, out.focus_blocks, out.weight_kg is not None]):
            return out
    except Exception:
        pass

    return parse_quick_log_deterministic(raw_text)
