import os
import sys
from decimal import Decimal

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from src.money import round_money


def main():
    # 2.675 stored as a float is slightly less than 2.675; textbook half-up is 2.68.
    result = round_money(2.675)
    assert result == 2.68, f"expected 2.68, got {result!r}"
    assert isinstance(result, float) or str(result) == "2.68"
    print("ok", result)


if __name__ == "__main__":
    main()
