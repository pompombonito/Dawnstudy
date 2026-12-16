import hashlib
import threading
import unittest
from desktop_handoff import DesktopHandoffs, HandoffError


class DesktopHandoffTests(unittest.TestCase):
    def setUp(self):
        self.now = 100
        self.store = DesktopHandoffs(ttl=300, capacity=2, clock=lambda: self.now)
        self.verifier = "a" * 64
        self.challenge = hashlib.sha256(self.verifier.encode()).hexdigest()
        self.key = self.store.start(self.challenge)

    def test_pending_then_approved_once(self):
        self.assertIsNone(self.store.redeem(self.key, self.verifier))
        self.store.approve(self.key, "user-one")
        self.assertEqual(self.store.redeem(self.key, self.verifier), "user-one")
        with self.assertRaises(HandoffError):
            self.store.redeem(self.key, self.verifier)

    def test_wrong_proof_does_not_consume(self):
        self.store.approve(self.key, "user-one")
        with self.assertRaises(HandoffError):
            self.store.redeem(self.key, "b" * 64)
        self.assertEqual(self.store.redeem(self.key, self.verifier), "user-one")

    def test_approval_cannot_replace_account(self):
        self.store.approve(self.key, "user-one")
        with self.assertRaises(HandoffError):
            self.store.approve(self.key, "user-two")
        self.assertEqual(self.store.redeem(self.key, self.verifier), "user-one")

    def test_expiration_and_capacity(self):
        self.store.start(self.challenge)
        with self.assertRaises(HandoffError):
            self.store.start(self.challenge)
        self.now += 300
        with self.assertRaises(HandoffError):
            self.store.approve(self.key, "user-one")
        self.store.start(self.challenge)

    def test_concurrent_redeem_only_one_winner(self):
        self.store.approve(self.key, "user-one")
        results = []
        def run():
            try:
                results.append(self.store.redeem(self.key, self.verifier))
            except HandoffError:
                results.append("rejected")
        workers = [threading.Thread(target=run) for _ in range(8)]
        for worker in workers: worker.start()
        for worker in workers: worker.join()
        self.assertEqual(results.count("user-one"), 1)
        self.assertEqual(results.count("rejected"), 7)

    def test_invalid_challenge(self):
        with self.assertRaises(HandoffError):
            self.store.start("bad")


if __name__ == "__main__":
    unittest.main()
