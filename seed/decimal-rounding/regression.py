import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "files"))

from src.money import round_money


def main():
    assert float(round_money(1.005)) == 1.01 or str(round_money(1.005)) == "1.01"
    assert float(round_money(2.5)) == 2.5
    assert float(round_money(0.125)) == 0.13 or str(round_money(0.125)) == "0.13"
    print("regression ok")


if __name__ == "__main__":
    main()
