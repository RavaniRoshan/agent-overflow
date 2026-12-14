import os
import sys
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "files"))

from src.timestamps import sort_events


def main():
    events = [
        {"name": "b", "at": datetime(2026, 1, 1, 10, 0, tzinfo=timezone.utc)},
        {"name": "a", "at": datetime(2026, 1, 1, 9, 0, tzinfo=timezone.utc)},
    ]
    assert [e["name"] for e in sort_events(events)] == ["a", "b"]
    # aware offsets normalize to UTC: 12:00+02:00 == 10:00Z
    from datetime import timezone as tz
    events2 = [
        {"name": "x", "at": datetime(2026, 1, 1, 12, 0, tzinfo=tz(timedelta(hours=2)))},
        {"name": "y", "at": datetime(2026, 1, 1, 9, 30, tzinfo=timezone.utc)},
    ]
    assert [e["name"] for e in sort_events(events2)] == ["y", "x"]
    assert sort_events([]) == []
    print("regression ok")


if __name__ == "__main__":
    main()
