import json
import os
import sys
from decimal import Decimal

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from src.serializer import serialize_payload


def main():
    payload = {"amount": Decimal("1.50"), "items": [Decimal("2.00")]}
    out = serialize_payload(payload)
    data = json.loads(out)
    assert data["amount"] == "1.50", f"unexpected amount: {data['amount']!r}"
    assert data["items"] == ["2.00"], f"unexpected items: {data['items']!r}"
    print("ok", out)


if __name__ == "__main__":
    main()
