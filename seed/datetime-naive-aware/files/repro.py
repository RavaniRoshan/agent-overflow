import os
import sys
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from src.timestamps import sort_events


def main():
    events = [
        {"name": "aware", "at": datetime(2026, 1, 1, 12, 0, tzinfo=timezone.utc)},
        {"name": "naive", "at": datetime(2026, 1, 1, 11, 0)},
    ]
    ordered = sort_events(events)
    assert [e["name"] for e in ordered] == ["naive", "aware"], ordered
    print("ok", [e["name"] for e in ordered])


if __name__ == "__main__":
    main()
