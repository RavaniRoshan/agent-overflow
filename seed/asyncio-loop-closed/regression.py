import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "files"))

from src.client import FetchClient


def main():
    client = FetchClient()
    assert client.fetch("one") == "ok:one"
    assert client.fetch("two") == "ok:two"
    other = FetchClient()
    assert other.fetch("three") == "ok:three"
    print("regression ok")


if __name__ == "__main__":
    main()
