import os
import sys
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "files"))

from src.loader import read_resource_text


def main():
    with tempfile.TemporaryDirectory() as scratch:
        prev = os.getcwd()
        os.chdir(scratch)
        try:
            text = read_resource_text()
        finally:
            os.chdir(prev)
    assert text.strip() == "hello-from-resource"
    print("regression ok")


if __name__ == "__main__":
    main()
