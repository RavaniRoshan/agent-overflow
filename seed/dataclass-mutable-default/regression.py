import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "files"))

from src.cart import Cart


def main():
    a = Cart()
    b = Cart()
    assert a.items == [] and b.items == []
    a.items.append("x")
    assert a.items == ["x"] and b.items == []
    c = Cart(items=["seed"])
    assert c.items == ["seed"]
    print("regression ok")


if __name__ == "__main__":
    main()
