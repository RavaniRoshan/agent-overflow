import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from src.consumer import test_display_name_uses_fake


def main():
    test_display_name_uses_fake()
    print("repro ok")


if __name__ == "__main__":
    main()
