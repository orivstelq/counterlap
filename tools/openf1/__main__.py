"""Fetch explicitly scoped historical data or normalize a local cache."""
import argparse
import sys

from .client import Cache, Client, ImportProblem, ROOT, atomic_write, json_bytes, local_path
from .provider import roster, session_row

TIMING_ENDPOINTS = ("laps", "position", "stints", "pit", "session_result")


def fetch(cache, drivers, refresh, client):
    rows, _ = client.get(cache, "sessions", refresh=refresh)
    session = session_row(rows, cache.session, client.now())
    records, _ = client.get(cache, "drivers", refresh=refresh)
    people = roster(records, cache.session, session["meeting_key"])
    if not set(drivers) <= people.keys():
        raise ImportProblem("Select telemetry drivers from the session roster.")
    for endpoint in TIMING_ENDPOINTS:
        client.get(cache, endpoint, refresh=refresh)
    for driver in drivers:
        client.get(cache, "car_data", driver, refresh=refresh)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    verbs = parser.add_subparsers(dest="command", required=True)
    for verb in ("fetch", "normalize"):
        command = verbs.add_parser(verb)
        command.add_argument("session_key", type=int)
        command.add_argument("--driver", type=int, action="append", default=[],
                             help="Include speed and gear for this driver. Repeat up to three times.")
        if verb == "fetch":
            command.add_argument("--refresh", action="store_true")
    args = parser.parse_args(argv)
    try:
        if len(args.driver) > 3 or len(set(args.driver)) != len(args.driver):
            raise ImportProblem("Select up to three distinct telemetry driver numbers.")
        cache = Cache(args.session_key)
        drivers = sorted(args.driver)
        if args.command == "fetch":
            fetch(cache, drivers, args.refresh, Client(progress=lambda message: print(message, file=sys.stderr, flush=True)))
            print(f"Historical cache ready for session {cache.session}. Telemetry driver scopes: {len(drivers)}.")
        else:
            from .normalize import normalize
            session = normalize(cache, drivers)
            suffix = "-" + "-".join(map(str, drivers)) if drivers else ""
            path = local_path(str(cache.session), f"session{suffix}.json")
            payload = json_bytes(session)
            if len(payload) > 24 * 1024 * 1024:
                raise ImportProblem("Normalized session exceeds the browser's 24 MiB limit. Select fewer drivers.")
            atomic_write(path, payload)
            print(f"Canonical session ready at {path.relative_to(ROOT)}.")
    except KeyboardInterrupt:
        print("OpenF1 import cancelled. Completed cache entries are reusable.", file=sys.stderr)
        return 130
    except (ImportProblem, OSError) as error:
        message = str(error) if isinstance(error, ImportProblem) else "Unable to read or write the local cache."
        print(f"OpenF1 import: {message}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
