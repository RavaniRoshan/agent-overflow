import csv
import io
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "files"))

from src.exporter import export_csv


def main():
    text = export_csv([[1, "ada"]])
    assert "\r" not in text
    parsed = list(csv.reader(io.StringIO(text)))
    assert parsed == [["id", "name"], ["1", "ada"]], parsed
    print("regression ok")


if __name__ == "__main__":
    main()
