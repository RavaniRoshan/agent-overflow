import csv
import io
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from src.exporter import export_csv


def main():
    text = export_csv([[1, "ada"], [2, "grace"]])
    # The csv module writes \r\n row terminators by default; reading back
    # must not leave embedded carriage returns or blank rows.
    assert "\r" not in text, f"unexpected CR in output: {text!r}"
    parsed = list(csv.reader(io.StringIO(text)))
    assert parsed == [["id", "name"], ["1", "ada"], ["2", "grace"]], parsed
    print("ok")


if __name__ == "__main__":
    main()
