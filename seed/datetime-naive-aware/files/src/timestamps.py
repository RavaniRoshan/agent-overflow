def sort_events(events):
    """Return events sorted by their 'at' timestamp."""
    return sorted(events, key=lambda e: e["at"])
