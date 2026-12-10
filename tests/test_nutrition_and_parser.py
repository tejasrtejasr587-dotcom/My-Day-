"""Unit tests for 5-second quick-log parser, USDA/IFCT matching, and inline macro edits."""

from __future__ import annotations

import pytest

from backend.config import settings
from backend.engines.nutrition_matcher import NutritionDatabase, sum_items_macros
from backend.engines.quick_log_parser import parse_quick_log_deterministic


@pytest.fixture(scope="module")
def food_db() -> NutritionDatabase:
    return NutritionDatabase(settings.food_path)


def test_food_db_size_and_bilingual_coverage(food_db: NutritionDatabase) -> None:
    assert len(food_db.items) >= 120
    sources = {it["source"] for it in food_db.items}
    assert "IFCT_2017" in sources
    assert "USDA_FDC" in sources


def test_composite_quick_log_parses_wake_meal_and_workout(food_db: NutritionDatabase) -> None:
    text = "Woke up at 6:40, ate 2 masala dosa with sambar and 1 boiled egg, did 45 min weight lifting"
    parsed = parse_quick_log_deterministic(text)

    assert len(parsed.routines) == 1
    assert parsed.routines[0].action == "wake"
    assert parsed.routines[0].hhmm_local == "06:40"

    assert len(parsed.meals) == 1
    meal_items = parsed.meals[0].items
    assert len(meal_items) == 3

    matched = [
        food_db.build_parsed_item(it.item_name, it.quantity, it.unit, it.explicit_grams)
        for it in meal_items
    ]
    assert matched[0].food_id == "ifct_masala_dosa"
    assert matched[0].grams == 360.0  # 2 * 180g
    assert matched[0].confidence_label == "Database Match"

    assert matched[1].food_id == "ifct_sambar"
    assert matched[2].food_id == "usda_boiled_egg"
    assert matched[2].grams == 50.0  # 1 * 50g

    assert len(parsed.workouts) == 1
    assert "weight lifting" in parsed.workouts[0].activity_name.lower()
    assert parsed.workouts[0].duration_min == 45.0


def test_shorthand_duration_push_workout_and_compact_wake() -> None:
    text = "Woke up 6:40, ate 2 masala dosa, sambar, 1 boiled egg, 45m push workout"
    parsed = parse_quick_log_deterministic(text)
    assert len(parsed.routines) == 1
    assert parsed.routines[0].hhmm_local == "06:40"
    assert len(parsed.meals) == 1
    assert len(parsed.meals[0].items) == 3
    assert len(parsed.workouts) == 1
    assert parsed.workouts[0].duration_min == 45.0
    assert "push workout" in parsed.workouts[0].activity_name.lower()


def test_fuzzy_guard_prevents_egg_matching_eggplant_and_handles_grams(food_db: NutritionDatabase) -> None:
    egg = food_db.build_parsed_item("egg", quantity=3, unit="eggs")
    assert egg.food_id == "usda_boiled_egg"
    assert egg.grams == 150.0

    chicken = food_db.build_parsed_item("chicken breast", quantity=150, unit="g", explicit_grams=150.0)
    assert chicken.food_id == "usda_chicken_breast"
    assert chicken.protein_g == pytest.approx(46.5, abs=0.2)

    unknown = food_db.build_parsed_item("exotic dragonfruit tart", quantity=1, unit="serving")
    assert unknown.confidence_label == "Estimated"

    # Inline gram adjustment recalculates deterministically
    edited = food_db.recalculate_item(chicken, new_grams=200.0)
    assert edited.grams == 200.0
    assert edited.protein_g == pytest.approx(62.0, abs=0.2)
    totals = sum_items_macros([edited, egg])
    assert totals["total_kcal"] == pytest.approx(edited.kcal + egg.kcal, abs=0.2)
