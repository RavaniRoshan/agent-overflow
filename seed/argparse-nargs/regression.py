import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "files"))

from src.cli import parse_tags


def main():
    assert parse_tags([]) == []
    assert parse_tags(["--tags", "solo"]) == ["solo"]
    assert parse_tags(["--tags", "a", "b", "c"]) == ["a", "b", "c"]
    print("regression ok")


if __name__ == "__main__":
    main()
