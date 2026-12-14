import os


def read_resource_text():
    # BUG: builds a filesystem path relative to CWD instead of using the
    # importlib.resources API, so it breaks whenever CWD is not the package dir.
    path = os.path.join("src", "pkgdata", "data.txt")
    with open(path, "r", encoding="utf-8") as fh:
        return fh.read()
