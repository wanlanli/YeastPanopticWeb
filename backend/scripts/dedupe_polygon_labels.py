"""One-off repair for polygons whose stored label (the `1000*class +
instance` scheme -- see app.api.annotations._next_label_for_class) collides
with another polygon's label in the same series. That invariant is meant to
be enforced on every write path, but data created outside of it (e.g. a
bulk-import script that computed one label per frame instead of per
polygon) can violate it -- this just renumbers the colliding duplicates
after the fact.

Keeps the first-seen occurrence of each (class, instance) pair (ordered by
frame_index, then polygon id) untouched, and reassigns every later
duplicate to the next free instance number for that class -- the exact
same rule _next_label_for_class uses for a brand-new polygon, so the result
is indistinguishable from labels having been assigned correctly from the
start.

Usage:
    python scripts/dedupe_polygon_labels.py --series-id 45          # dry run
    python scripts/dedupe_polygon_labels.py --series-id 45 --apply  # write it
"""

from __future__ import annotations

import argparse
import shutil
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.config import DATABASE_URL, DB_PATH  # noqa: E402
from app.db import SessionLocal  # noqa: E402
from app.models.polygon import Polygon  # noqa: E402


def dedupe(db, series_id: int) -> list[tuple[Polygon, str, str]]:
    """Returns [(polygon, old_label, new_label), ...] for every row that
    needs to change. Does not touch the database."""
    rows = (
        db.query(Polygon)
        .filter(Polygon.series_id == series_id)
        .order_by(Polygon.frame_index, Polygon.id)
        .all()
    )

    # A freshly assigned instance must out-rank every instance that already
    # exists anywhere in the series -- not just the ones scanned so far --
    # or it can collide with a legitimate occurrence that only comes up
    # later in frame/id order (a prior version of this script picked
    # "current max + 1" using the running max, which a not-yet-visited row
    # could still equal).
    global_max_instance: dict[int, int] = defaultdict(int)
    for row in rows:
        class_id, instance = divmod(int(row.label), 1000)
        global_max_instance[class_id] = max(global_max_instance[class_id], instance)

    used: dict[int, set[int]] = defaultdict(set)
    next_free_instance: dict[int, int] = dict(global_max_instance)
    changes: list[tuple[Polygon, str, str]] = []

    for row in rows:
        value = int(row.label)
        class_id, instance = divmod(value, 1000)

        if instance not in used[class_id]:
            used[class_id].add(instance)
            continue

        next_free_instance[class_id] += 1
        new_instance = next_free_instance[class_id]
        used[class_id].add(new_instance)
        new_label = str(class_id * 1000 + new_instance)
        changes.append((row, row.label, new_label))

    return changes


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--series-id", type=int, required=True)
    parser.add_argument("--apply", action="store_true", help="write the changes (default: dry run)")
    args = parser.parse_args()

    if args.apply and DATABASE_URL.startswith("sqlite"):
        # Timestamped, not a fixed name -- a fixed name would get silently
        # overwritten by a second --apply run (e.g. a follow-up fix),
        # destroying the one backup that had the truly original data.
        stamp = datetime.now().strftime("%Y%m%dT%H%M%S")
        backup = Path(f"{DB_PATH}.bak-before-dedupe-{stamp}")
        shutil.copy2(DB_PATH, backup)
        print(f"Backed up {DB_PATH} -> {backup}")

    db = SessionLocal()
    try:
        changes = dedupe(db, args.series_id)
        if not changes:
            print(f"series {args.series_id}: no duplicate labels found")
            return

        by_old = defaultdict(int)
        for _row, old_label, _new_label in changes:
            by_old[old_label] += 1
        print(f"series {args.series_id}: {len(changes)} polygon(s) need relabeling")
        for old_label, count in sorted(by_old.items(), key=lambda kv: -kv[1]):
            print(f"  label {old_label}: {count} duplicate(s) to renumber")

        if not args.apply:
            print("\nDry run -- no changes written. Re-run with --apply to write them.")
            return

        for row, old_label, new_label in changes:
            row.label = new_label
        db.commit()
        print(f"\nWrote {len(changes)} relabeled polygon(s).")
    finally:
        db.close()


if __name__ == "__main__":
    main()
