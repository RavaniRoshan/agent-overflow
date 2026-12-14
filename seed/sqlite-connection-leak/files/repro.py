import os
import sqlite3
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from src.store import write_row


def main():
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    try:
        write_row(path, "one")
        # Second writer with no busy-wait must succeed immediately.
        conn = sqlite3.connect(path, timeout=0, isolation_level=None)
        try:
            conn.execute("BEGIN EXCLUSIVE")
            conn.execute("insert or replace into kv (k, v) values ('k2', 'v2')")
            conn.commit()
        finally:
            conn.close()
        print("ok")
    finally:
        if os.path.exists(path):
            os.unlink(path)


if __name__ == "__main__":
    main()
