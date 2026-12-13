"""Conservative project-level pacing for one Dawnstudy API process.

Google is authoritative. Reconcile our estimates against returned usage, never
spend a separate countTokens request, and honor quota signals across jobs.
"""
from collections import defaultdict, deque
from datetime import datetime, time as day_time, timedelta
import math
from threading import Lock
import time
from zoneinfo import ZoneInfo

from provider_recovery import model_scoped_quota, retry_delay_from_response


PACIFIC = ZoneInfo("America/Los_Angeles")
# Requests per minute, input tokens per minute, requests per Pacific day.
LIMITS = {
    "gemini-3.5-flash-lite": (15, 250_000, 500),
    "gemini-3.1-flash-lite": (15, 250_000, 500),
    "gemma-4-31b-it": (30, 16_000, 14_400),
    "gemma-4-26b-a4b-it": (30, 16_000, 14_400),
    "gemini-4-hydrogen": (5, 250_000, 20),
    "gemini-3.8-flash": (5, 250_000, 20),
    "gemini-3.6-flash": (5, 250_000, 20),
    "gemini-3-flash-preview": (5, 250_000, 20),
    "gemini-2.5-flash-lite": (10, 250_000, 20),
}


def scarce(model):
    return model in LIMITS and LIMITS[model][2] <= 20


def quota_ids(body):
    if not isinstance(body, dict) or not isinstance(body.get("error"), dict):
        return ""
    details = body["error"].get("details")
    if not isinstance(details, list):
        return ""
    return " ".join(
        str(v.get("quotaId", "")) for detail in details if isinstance(detail, dict)
        and isinstance(detail.get("violations"), list) for v in detail["violations"]
        if isinstance(v, dict)
    ).lower()


def reset_at(now):
    tomorrow = datetime.fromtimestamp(now, PACIFIC).date() + timedelta(days=1)
    return datetime.combine(tomorrow, day_time.min, PACIFIC).timestamp()


class Budget:
    def __init__(self, clock=time.time):
        self.clock = clock
        self.lock = Lock()
        self.minute = defaultdict(deque)
        self.daily = defaultdict(int)
        self.reset = 0
        self.blocked = defaultdict(float)

    def reserve(self, model, estimate):
        """Return a mutable usage ticket and zero, or None and seconds to wait."""
        if model not in LIMITS:
            return None, 0
        rpm, tpm, rpd = LIMITS[model]
        with self.lock:
            now = self.clock()
            if now >= self.reset:
                self.daily.clear()
                self.reset = reset_at(now)
            until = max(self.blocked[model], self.blocked["*"])
            if self.daily[model] >= rpd:
                until = max(until, self.reset)
            if until > now:
                return None, math.ceil(until - now)
            recent = self.minute[model]
            while recent and recent[0][0] <= now - 60:
                recent.popleft()
            # Permit an isolated uncertain estimate. Do not deadlock a long
            # source by waiting for a bucket larger than its entire capacity.
            estimate = min(tpm, estimate)
            total = sum(record[1] for record in recent) + estimate
            if len(recent) >= rpm or total > tpm:
                for when, tokens in recent:
                    total -= tokens
                    if total <= tpm:
                        return None, max(1, math.ceil(when + 60 - now))
            ticket = [now, estimate]
            recent.append(ticket)
            self.daily[model] += 1
            return ticket, 0

    def reconcile(self, model, ticket, status, headers, body):
        if ticket is None:
            return
        if status == 429:
            ids = quota_ids(body)
            scoped = model_scoped_quota("gemini", body)
            daily = "perday" in ids
            if not (scoped or daily):
                return
            now = self.clock()
            until = now + max(1, retry_delay_from_response(headers, body) or 60)
            if daily:
                until = max(until, reset_at(now))
            key = model if scoped else "*"
            with self.lock:
                self.blocked[key] = max(self.blocked[key], until)
            return math.ceil(until - now)
        if not isinstance(body, dict):
            return
        usage = body.get("usageMetadata") or body.get("usage")
        if isinstance(usage, dict):
            count = usage.get("promptTokenCount") or usage.get("total_input_tokens")
            if type(count) is int and count > 0:
                with self.lock:
                    ticket[1] = count


budget = Budget()
