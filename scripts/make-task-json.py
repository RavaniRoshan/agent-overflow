#!/usr/bin/env python3
"""Generate seed/<slug>/task.json from files/, regression.py, canary.json."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "seed"

META = {
    "json-decimal-encoder": {
        "title": "json.dumps raises TypeError on Decimal values",
        "problem": "Amounts are Decimal; the API serializer crashes with TypeError: Object of type Decimal is not JSON serializable.",
        "error_signature": "TypeError: Object of type Decimal is not JSON serializable",
        "expected": "The payload serializes with Decimal amounts as strings; nested Decimals in lists also serialize.",
        "actual": "TypeError at json.dumps; the request fails with a 500.",
    },
    "datetime-naive-aware": {
        "title": "Sorting naive and aware datetimes raises TypeError",
        "problem": "Events mix naive and timezone-aware timestamps; sorting them raises TypeError: can't compare offset-naive and offset-aware datetimes.",
        "error_signature": "TypeError: can't compare offset-naive and offset-aware datetimes",
        "expected": "All timestamps are normalized to UTC before comparison; naive ones are treated as UTC.",
        "actual": "TypeError at sort time; the timeline endpoint crashes.",
    },
    "dataclass-mutable-default": {
        "title": "Dataclass with mutable default list is rejected (and would share state)",
        "problem": "A dataclass field defaults to a list; Python rejects mutable defaults, and the naive workaround shares one list across instances.",
        "error_signature": "ValueError: mutable default <class 'list'> for field items is not allowed: use default_factory",
        "expected": "Each instance owns its own list via field(default_factory=list).",
        "actual": "ValueError at class definition; carts cannot be created.",
    },
    "asyncio-loop-closed": {
        "title": "Second asyncio.run on a cached client hits a closed event loop",
        "problem": "A long-lived client caches one event loop and closes it after the first call; the second fetch raises RuntimeError: Event loop is closed.",
        "error_signature": "RuntimeError: Event loop is closed",
        "expected": "The client can be called repeatedly; each fetch runs cleanly.",
        "actual": "First call succeeds, second raises RuntimeError: Event loop is closed.",
    },
    "sqlite-connection-leak": {
        "title": "sqlite3 write leaves the database locked for the next writer",
        "problem": "write_row opens a connection, writes, and returns without committing or closing; the implicit transaction holds a lock and the next writer gets 'database is locked'.",
        "error_signature": "sqlite3.OperationalError: database is locked",
        "expected": "Writes commit and the connection closes; a second writer succeeds immediately.",
        "actual": "Second writer fails with OperationalError: database is locked.",
    },
    "argparse-nargs": {
        "title": "argparse nargs='+' default returns a string instead of a list",
        "problem": "A --tags argument uses nargs='+' with a string default; when the flag is omitted the parser returns the string, when supplied it returns a list — callers expecting list[str] break on the default path.",
        "error_signature": "AssertionError: default path type: str (expected list)",
        "expected": "parse_tags returns a list on both paths ([] when the flag is omitted).",
        "actual": "Default path returns the string 'untagged'; type differs by path.",
    },
    "importlib-resource-missing": {
        "title": "Package data file not found when CWD differs from package dir",
        "problem": "read_resource_text builds 'src/pkgdata/data.txt' relative to the current working directory, so it fails with FileNotFoundError whenever the process runs from elsewhere.",
        "error_signature": "FileNotFoundError: [Errno 2] No such file or directory: 'src/pkgdata/data.txt'",
        "expected": "The resource is read via importlib.resources regardless of CWD.",
        "actual": "FileNotFoundError when CWD is not the package parent.",
    },
    "csv-newline": {
        "title": "CSV output contains carriage returns / blank rows",
        "problem": "csv.writer defaults to \\r\\n line terminators; writing to a StringIO without newline='' semantics leaves CR characters in the output that break strict downstream parsers.",
        "error_signature": "AssertionError: unexpected CR in output (csv row terminator)",
        "expected": "Output uses \\n line endings and parses back to the same rows with no blank lines.",
        "actual": "Output contains \\r\\n terminators; strict readers see stray CRs.",
    },
    "decimal-rounding": {
        "title": "round(2.675, 2) yields 2.67 instead of 2.68 for money",
        "problem": "Float round() uses banker's rounding on a binary approximation (2.675 is stored slightly below), so invoice totals are off by a cent.",
        "error_signature": "AssertionError: expected 2.68, got 2.67",
        "expected": "Money rounds half-up via Decimal.quantize: 2.675 -> 2.68.",
        "actual": "round() returns 2.67.",
    },
    "unittest-mock-patch": {
        "title": "unittest.mock.patch doesn't take effect (wrong target module)",
        "problem": "The test patches src.service.fetch_user where it is defined, but src.api imported the name into its own namespace; the mock never replaces the looked-up name, so the real function runs.",
        "error_signature": "AssertionError: expected fake-user, got 'real-user' (mock patch had no effect)",
        "expected": "Patch where the name is looked up (src.api.fetch_user); assertion passes with the fake.",
        "actual": "Mock has no effect; test sees the real user.",
    },
}


def main():
    for slug, meta in META.items():
        seed_dir = ROOT / slug
        files_dir = seed_dir / "files"
        files = {}
        for p in sorted(files_dir.rglob("*")):
            if p.is_file():
                rel = str(p.relative_to(files_dir))
                files[rel] = p.read_text(encoding="utf-8")
        canary = json.loads((seed_dir / "canary.json").read_text(encoding="utf-8"))["prompts"]
        regression = (seed_dir / "regression.py").read_text(encoding="utf-8")
        task = {
            "slug": slug,
            "title": meta["title"],
            "problem": meta["problem"],
            "stack": "python",
            "error_signature": meta["error_signature"],
            "files": files,
            "repro_path": "repro.py",
            "regression_script": regression,
            "environment": {"python": "3.12"},
            "expected": meta["expected"],
            "actual": meta["actual"],
            "canary": canary,
        }
        (seed_dir / "task.json").write_text(json.dumps(task, indent=2) + "\n", encoding="utf-8")
        print(f"{slug}: {len(files)} files, canary={len(canary)} prompts")


if __name__ == "__main__":
    main()
