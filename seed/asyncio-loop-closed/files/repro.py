import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from src.client import FetchClient


def main():
    client = FetchClient()
    first = client.fetch("a")
    assert first == "ok:a", first
    second = client.fetch("b")
    assert second == "ok:b", second
    print("ok", first, second)


if __name__ == "__main__":
    main()
