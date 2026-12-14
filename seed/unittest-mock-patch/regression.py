import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "files"))

from src.api import display_for


def main():
    assert display_for(7) == "real-user"
    print("regression ok")


if __name__ == "__main__":
    main()
