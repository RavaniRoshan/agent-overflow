import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from src.cli import parse_tags


def main():
    no_flags = parse_tags([])
    with_flags = parse_tags(["--tags", "a", "b"])
    # parse_tags documents a list[str] return on both paths.
    assert isinstance(no_flags, list), f"default path type: {type(no_flags).__name__} {no_flags!r}"
    assert no_flags == [], no_flags
    assert with_flags == ["a", "b"], with_flags
    print("ok", no_flags, with_flags)


if __name__ == "__main__":
    main()
