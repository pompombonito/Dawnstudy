"""Short-lived, proof-bound, one-time desktop login requests (single API process)."""
from dataclasses import dataclass
import hashlib
import hmac
import re
import secrets
import threading
import time


class HandoffError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


@dataclass
class Entry:
    challenge: str
    expires_at: float
    user_id: str | None = None


class DesktopHandoffs:
    def __init__(self, ttl=300, capacity=256, clock=time.monotonic):
        self.ttl = ttl
        self.capacity = capacity
        self.clock = clock
        self.entries: dict[str, Entry] = {}
        self.lock = threading.Lock()

    def _clean(self):
        now = self.clock()
        for key in list(self.entries):
            if self.entries[key].expires_at <= now:
                del self.entries[key]

    @staticmethod
    def _valid(value):
        return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{64}", value) is not None

    def start(self, challenge: str) -> str:
        if not self._valid(challenge):
            raise HandoffError(400, "Invalid desktop challenge.")
        with self.lock:
            self._clean()
            if len(self.entries) >= self.capacity:
                raise HandoffError(429, "Too many pending desktop sign-ins. Try again shortly.")
            request_id = secrets.token_hex(32)
            while request_id in self.entries:
                request_id = secrets.token_hex(32)
            self.entries[request_id] = Entry(challenge, self.clock() + self.ttl)
            return request_id

    def approve(self, request_id: str, user_id: str):
        with self.lock:
            self._clean()
            entry = self.entries.get(request_id)
            if not entry:
                raise HandoffError(410, "This sign-in request expired. Start again on the desktop.")
            if entry.user_id is not None:
                raise HandoffError(409, "This sign-in request has already been approved.")
            entry.user_id = user_id

    def redeem(self, request_id: str, verifier: str) -> str | None:
        if not self._valid(verifier):
            raise HandoffError(404, "Desktop sign-in request not found.")
        challenge = hashlib.sha256(verifier.encode("ascii")).hexdigest()
        with self.lock:
            self._clean()
            entry = self.entries.get(request_id)
            if not entry or not hmac.compare_digest(entry.challenge, challenge):
                raise HandoffError(404, "Desktop sign-in request not found or expired.")
            if entry.user_id is None:
                return None
            del self.entries[request_id]
            return entry.user_id
