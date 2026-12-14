from unittest.mock import patch

from src import api


def test_display_name_uses_fake():
    # BUG: patches src.service.fetch_user (where defined), but the code path
    # under test resolves names through src.api's namespace after its
    # `from src.service import ...` — patching the defining module has
    # no effect on the already-bound name in src.api.
    with patch("src.service.fetch_user", return_value={"id": 1, "name": "fake-user"}):
        result = api.display_for(1)
    assert result == "fake-user", f"expected fake-user, got {result!r}"
    print("ok")


if __name__ == "__main__":
    test_display_name_uses_fake()
