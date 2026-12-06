"""Grounded nutrition database loader, fuzzy matcher, and deterministic macro calculator."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from rapidfuzz import fuzz

from backend.schemas.models import ParsedFoodItem

UNIT_TO_GRAMS_DEFAULT: dict[str, float] = {
    "g": 1.0,
    "gm": 1.0,
    "gms": 1.0,
    "gram": 1.0,
    "grams": 1.0,
    "kg": 1000.0,
    "ml": 1.0,
    "l": 1000.0,
    "liter": 1000.0,
    "tsp": 5.0,
    "teaspoon": 5.0,
    "tbsp": 15.0,
    "tablespoon": 15.0,
    "cup": 240.0,
    "cups": 240.0,
    "glass": 250.0,
    "glasses": 250.0,
    "katori": 150.0,
    "bowl": 180.0,
    "bowls": 180.0,
    "plate": 250.0,
    "plates": 250.0,
    "scoop": 32.0,
    "scoops": 32.0,
    "handful": 28.0,
}

COUNTABLE_UNITS = {
    "serving",
    "servings",
    "piece",
    "pieces",
    "pc",
    "pcs",
    "unit",
    "units",
    "whole",
    "slice",
    "slices",
    "dosa",
    "dosas",
    "idli",
    "idlis",
    "roti",
    "rotis",
    "chapati",
    "chapatis",
    "paratha",
    "parathas",
    "egg",
    "eggs",
    "vada",
    "vadas",
    "samosa",
    "samosas",
    "chilla",
    "chillas",
    "bar",
    "bars",
    "bottle",
    "jar",
    "pack",
    "roll",
    "rolls",
    "wrap",
    "wraps",
    "sandwich",
    "shaker",
    "medium",
    "large",
    "small",
}


def _normalize(text: str) -> str:
    cleaned = re.sub(r"[^a-z0-9\s]", " ", text.lower())
    return re.sub(r"\s+", " ", cleaned).strip()


class NutritionDatabase:
    """In-memory grounded food database backed by `./data/food_db.json`."""

    def __init__(self, food_db_path: Path) -> None:
        self.food_db_path = Path(food_db_path)
        raw: list[dict[str, Any]] = json.loads(self.food_db_path.read_text(encoding="utf-8"))
        self.items: list[dict[str, Any]] = raw
        self.by_id: dict[str, dict[str, Any]] = {item["id"]: item for item in raw}
        self._alias_index: list[tuple[str, dict[str, Any]]] = []
        for item in raw:
            names = [item["name"], *item.get("aliases", [])]
            for alias in names:
                norm = _normalize(alias)
                if norm:
                    self._alias_index.append((norm, item))

    def search(self, query: str, limit: int = 8) -> list[dict[str, Any]]:
        """Search database entries by substring and fuzzy score."""
        norm_q = _normalize(query)
        if not norm_q:
            return self.items[:limit]

        scored: list[tuple[float, dict[str, Any]]] = []
        seen_ids: set[str] = set()
        for item in self.items:
            best = 0.0
            for candidate in [item["name"], *item.get("aliases", [])]:
                norm_c = _normalize(candidate)
                if norm_q == norm_c:
                    best = 100.0
                    break
                if norm_q in norm_c:
                    best = max(best, 92.0)
                score = fuzz.WRatio(norm_q, norm_c)
                best = max(best, float(score))
            if best >= 55.0 and item["id"] not in seen_ids:
                seen_ids.add(item["id"])
                scored.append((best, item))

        scored.sort(key=lambda pair: pair[0], reverse=True)
        return [item for _, item in scored[:limit]]

    def match_food(self, query_name: str) -> tuple[dict[str, Any] | None, float]:
        """
        Match `query_name` against aliases using exact match first, then guarded fuzzy match.

        Returns `(matched_entry, confidence_0_to_1)`.
        """
        norm_q = _normalize(query_name)
        if not norm_q:
            return None, 0.0

        # 1. Exact alias match
        for alias, item in self._alias_index:
            if norm_q == alias:
                return item, 0.99

        # 2. Whole-word containment or high-confidence fuzzy match
        q_tokens = set(norm_q.split())
        best_item: dict[str, Any] | None = None
        best_score = 0.0

        for alias, item in self._alias_index:
            a_tokens = set(alias.split())
            # Guard against short-word false matches (e.g. "egg" matching "eggplant")
            overlap = q_tokens & a_tokens
            token_ratio = fuzz.token_set_ratio(norm_q, alias)
            wratio = fuzz.WRatio(norm_q, alias)
            score = 0.55 * wratio + 0.45 * token_ratio

            if q_tokens == a_tokens:
                score = max(score, 96.0)
            elif not overlap and wratio < 86:
                score *= 0.65

            # Penalize matching a shorter query to a much longer unrelated phrase
            if len(norm_q) <= 4 and norm_q not in a_tokens:
                score *= 0.72

            if score > best_score:
                best_score = score
                best_item = item

        if best_item is not None and best_score >= 72.0:
            confidence = round(min(0.97, max(0.72, best_score / 100.0)), 2)
            return best_item, confidence

        return None, round(best_score / 100.0, 2)

    def resolve_grams(self, matched_item: dict[str, Any] | None, quantity: float, unit: str) -> float:
        """Convert `(quantity, unit)` into deterministic grams."""
        norm_unit = _normalize(unit)
        default_g = float(matched_item["default_serving_g"]) if matched_item else 120.0

        if norm_unit in {"g", "gm", "gms", "gram", "grams"}:
            return round(quantity, 1)
        if norm_unit == "kg":
            return round(quantity * 1000.0, 1)
        if norm_unit in {"ml", "l", "liter"}:
            factor = 1000.0 if norm_unit in {"l", "liter"} else 1.0
            return round(quantity * factor, 1)

        if matched_item and norm_unit in {"cup", "cups", "bowl", "bowls", "katori", "glass", "glasses", "plate", "plates", "scoop", "scoops"}:
            serving_name = _normalize(matched_item.get("default_serving_name", ""))
            if norm_unit.rstrip("s") in serving_name:
                return round(quantity * default_g, 1)

        if norm_unit in UNIT_TO_GRAMS_DEFAULT:
            return round(quantity * UNIT_TO_GRAMS_DEFAULT[norm_unit], 1)

        if not norm_unit or norm_unit in COUNTABLE_UNITS:
            return round(quantity * default_g, 1)

        return round(quantity * default_g, 1)

    def build_parsed_item(
        self,
        query_name: str,
        quantity: float = 1.0,
        unit: str = "serving",
        explicit_grams: float | None = None,
    ) -> ParsedFoodItem:
        """Create a deterministic macro-computed `ParsedFoodItem`."""
        matched, confidence = self.match_food(query_name)
        grams = (
            round(explicit_grams, 1)
            if explicit_grams is not None and explicit_grams > 0
            else self.resolve_grams(matched, quantity, unit)
        )

        if matched is not None:
            per100 = matched["per_100g"]
            scale = grams / 100.0
            return ParsedFoodItem(
                food_id=matched["id"],
                query_name=query_name,
                matched_name=matched["name"],
                source_dataset=matched["source"],
                quantity=round(quantity, 2),
                unit=unit or matched.get("default_serving_name", "serving"),
                grams=grams,
                kcal=round(per100["kcal"] * scale, 1),
                protein_g=round(per100["protein_g"] * scale, 1),
                carbs_g=round(per100["carbs_g"] * scale, 1),
                fat_g=round(per100["fat_g"] * scale, 1),
                fiber_g=round(per100["fiber_g"] * scale, 1),
                confidence_score=confidence,
                confidence_label="Database Match",
            )

        # Conservative heuristic fallback when item is outside the local dataset
        scale = grams / 100.0
        return ParsedFoodItem(
            food_id=None,
            query_name=query_name,
            matched_name=f"{query_name.strip().title()} (Est.)",
            source_dataset="Heuristic",
            quantity=round(quantity, 2),
            unit=unit or "serving",
            grams=grams,
            kcal=round(150.0 * scale, 1),
            protein_g=round(6.0 * scale, 1),
            carbs_g=round(18.0 * scale, 1),
            fat_g=round(5.5 * scale, 1),
            fiber_g=round(2.0 * scale, 1),
            confidence_score=min(0.65, max(0.35, confidence)),
            confidence_label="Estimated",
        )

    def recalculate_item(
        self,
        item: ParsedFoodItem,
        new_grams: float | None = None,
        new_quantity: float | None = None,
        new_food_id: str | None = None,
    ) -> ParsedFoodItem:
        """Deterministically recompute macros when a user edits grams, quantity, or food match."""
        entry = self.by_id.get(new_food_id or item.food_id or "")

        if new_food_id and entry is not None:
            qty = new_quantity if new_quantity is not None else item.quantity
            grams = new_grams if new_grams is not None else round(qty * float(entry["default_serving_g"]), 1)
            per100 = entry["per_100g"]
            scale = grams / 100.0
            return ParsedFoodItem(
                food_id=entry["id"],
                query_name=item.query_name,
                matched_name=entry["name"],
                source_dataset=entry["source"],
                quantity=round(qty, 2),
                unit=entry.get("default_serving_name", item.unit),
                grams=round(grams, 1),
                kcal=round(per100["kcal"] * scale, 1),
                protein_g=round(per100["protein_g"] * scale, 1),
                carbs_g=round(per100["carbs_g"] * scale, 1),
                fat_g=round(per100["fat_g"] * scale, 1),
                fiber_g=round(per100["fiber_g"] * scale, 1),
                confidence_score=0.98,
                confidence_label="Database Match",
            )

        target_grams = item.grams
        target_qty = item.quantity
        if new_grams is not None and new_grams > 0:
            target_grams = round(new_grams, 1)
            if item.grams > 0:
                target_qty = round(item.quantity * (target_grams / item.grams), 2)
        elif new_quantity is not None and new_quantity > 0:
            per_unit_g = item.grams / max(item.quantity, 0.01)
            target_qty = round(new_quantity, 2)
            target_grams = round(target_qty * per_unit_g, 1)

        if entry is not None:
            per100 = entry["per_100g"]
            scale = target_grams / 100.0
            return item.model_copy(
                update={
                    "quantity": target_qty,
                    "grams": target_grams,
                    "kcal": round(per100["kcal"] * scale, 1),
                    "protein_g": round(per100["protein_g"] * scale, 1),
                    "carbs_g": round(per100["carbs_g"] * scale, 1),
                    "fat_g": round(per100["fat_g"] * scale, 1),
                    "fiber_g": round(per100["fiber_g"] * scale, 1),
                }
            )

        ratio = target_grams / max(item.grams, 1.0)
        return item.model_copy(
            update={
                "quantity": target_qty,
                "grams": target_grams,
                "kcal": round(item.kcal * ratio, 1),
                "protein_g": round(item.protein_g * ratio, 1),
                "carbs_g": round(item.carbs_g * ratio, 1),
                "fat_g": round(item.fat_g * ratio, 1),
                "fiber_g": round(item.fiber_g * ratio, 1),
            }
        )


def sum_items_macros(items: list[ParsedFoodItem]) -> dict[str, float]:
    """Sum meal totals deterministically across items."""
    return {
        "total_kcal": round(sum(i.kcal for i in items), 1),
        "protein_g": round(sum(i.protein_g for i in items), 1),
        "carbs_g": round(sum(i.carbs_g for i in items), 1),
        "fat_g": round(sum(i.fat_g for i in items), 1),
        "fiber_g": round(sum(i.fiber_g for i in items), 1),
    }
