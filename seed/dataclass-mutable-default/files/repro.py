import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from src.cart import Cart


def main():
    a = Cart()
    b = Cart()
    a.items.append("apple")
    assert b.items == [], f"second cart leaked items: {b.items!r}"
    print("ok")


if __name__ == "__main__":
    main()
