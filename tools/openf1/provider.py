"""Interpret documented provider fields without retaining media or arbitrary URLs."""
from datetime import UTC, datetime, timedelta
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from math import isfinite

from .client import ImportProblem, numeric_id


def timestamp(value):
    if not isinstance(value, str):
        raise ImportProblem("Expected a timezone-aware ISO 8601 timestamp.")
    try:
        date = datetime.fromisoformat(value)
        if date.tzinfo is None:
            raise ValueError
        return date.astimezone(UTC)
    except (ValueError, OverflowError) as error:
        raise ImportProblem("Expected a timezone-aware ISO 8601 timestamp.") from error


def clock_ms(delta):
    micros = (delta.days * 86_400 + delta.seconds) * 1_000_000 + delta.microseconds
    return micros // 1000


def duration_ms(value):
    if type(value) not in (int, float) or value < 0 or value > 86400:
        return None
    try:
        return int((Decimal(str(value)) * 1000).to_integral_value(rounding=ROUND_HALF_UP))
    except (ValueError, InvalidOperation):
        return None


def integer(value, minimum, maximum):
    return value if type(value) is int and minimum <= value <= maximum else None


def text(value, fallback):
    return value.strip()[:160] if isinstance(value, str) and value.strip() else fallback


def session_row(rows, session, now):
    if len(rows) != 1 or numeric_id(rows[0].get("session_key")) != session:
        raise ImportProblem("sessions: expected exactly one record for the requested session key.")
    row = rows[0]
    if row.get("session_type") != "Race" or row.get("session_name") != "Race":
        raise ImportProblem("Only completed Grand Prix race sessions are supported.")
    if row.get("is_cancelled", False) is not False or not integer(row.get("year"), 2023, 9998):
        raise ImportProblem("Race is cancelled or outside supported seasons.")
    start, end = timestamp(row.get("date_start")), timestamp(row.get("date_end"))
    if end <= start or end - start > timedelta(days=1):
        raise ImportProblem("Invalid session metadata clock interval.")
    if now <= end + timedelta(minutes=30):
        raise ImportProblem("Race is inside the provider live-access window.")
    numeric_id(row.get("meeting_key"), "meeting key")
    return row


def scope(rows, session, meeting, drivers=None, requested_driver=None):
    for row in rows:
        if (numeric_id(row.get("session_key")) != session
                or numeric_id(row.get("meeting_key"), "meeting key") != meeting):
            raise ImportProblem("Provider record conflicts with the requested session or meeting.")
        number = numeric_id(row.get("driver_number"), "driver number")
        if (drivers is not None and number not in drivers) or (requested_driver is not None and number != requested_driver):
            raise ImportProblem("Provider record conflicts with the requested driver or roster.")
        yield number, row


def roster(rows, session, meeting):
    people = {}
    for number, row in scope(rows, session, meeting):
        name = text(row.get("full_name"), text(row.get("broadcast_name"), f"Driver {number}"))
        if number in people and people[number] != name:
            raise ImportProblem("Conflicting records for the same driver identifier.")
        people[number] = name
    if not 1 <= len(people) <= 100:
        raise ImportProblem("Expected between 1 and 100 unique drivers.")
    return dict(sorted(people.items()))


def car_value(row, channel):
    if channel == "speed":
        value = row.get("speed")
        return value / 3.6 if type(value) in (int, float) and 0 <= value <= 600 and isfinite(value) else None
    return integer(row.get("n_gear"), 0, 8)
