import sqlite3


def write_row(db_path, value):
    conn = sqlite3.connect(db_path)
    conn.execute("create table if not exists kv (k text primary key, v text)")
    conn.execute("insert or replace into kv (k, v) values ('k', ?)", (value,))
    # BUG: no commit and no close. The implicit transaction stays open,
    # holding a RESERVED lock, so the next writer hits "database is locked".
    return conn
