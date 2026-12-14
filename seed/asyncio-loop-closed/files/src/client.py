import asyncio


class FetchClient:
    def __init__(self):
        self._loop = asyncio.new_event_loop()
        asyncio.set_event_loop(self._loop)

    async def _fetch(self, name):
        return f"ok:{name}"

    def fetch(self, name):
        try:
            return self._loop.run_until_complete(self._fetch(name))
        finally:
            self._loop.close()
