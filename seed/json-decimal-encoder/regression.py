import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "files"))

from src.serializer import serialize_payload


def main():
    assert serialize_payload({"a": 1}) == '{"a": 1}'
    assert serialize_payload({"a": "x", "b": [True, None]}) == '{"a": "x", "b": [true, null]}'
    assert serialize_payload({"nested": {"n": 2}}) == '{"nested": {"n": 2}}'
    print("regression ok")


if __name__ == "__main__":
    main()
