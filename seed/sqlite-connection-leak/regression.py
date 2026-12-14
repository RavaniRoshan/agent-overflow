import os
import sqlite3
import sys
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "files"))

from src.store import write_row


def main():
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    try:
        write_row(path, "a")
        write_row(path, "b")
        conn = sqlite3.connect(path, timeout=1)
        try:
            row = conn.execute("select v from kv where k = 'k'").fetchone()
        finally:
            conn.close()
        assert row == ("b",), row
        print("regression ok")
    finally:
        if os.path.exists(path):
            os.unlink(path)


if __name__ == "__main__":
    main()
