import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from src.loader import read_resource_text


def main():
    # Run from a different working directory, as a real consumer would.
    with tempfile.TemporaryDirectory() as scratch:
        prev = os.getcwd()
        os.chdir(scratch)
        try:
            text = read_resource_text()
        finally:
            os.chdir(prev)
    assert text == "hello-from-resource\n", repr(text)
    print("ok")


if __name__ == "__main__":
    main()
