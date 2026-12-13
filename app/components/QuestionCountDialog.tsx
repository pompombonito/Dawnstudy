import { useEffect, useRef, useState } from "react";
import { Copy, Layers } from "lucide-react";
import type { CountChoice } from "../generation-jobs";

type Props = {
  unique: number;
  total: number;
  remainingMs?: number;
  onSelect?: (choice: CountChoice) => Promise<void>;
  onDismiss?: () => void;
};

export default function QuestionCountDialog({ unique, total, remainingMs, onSelect, onDismiss }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [seconds, setSeconds] = useState(Math.ceil((remainingMs ?? 0) / 1000));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const count = unique + (unique === 1 ? " question" : " questions");
  const Icon = onSelect ? Layers : Copy;

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  useEffect(() => {
    if (remainingMs === undefined) return;
    // Each poll gives the remaining server time, including after a reload.
    const end = Date.now() + remainingMs;
    const tick = () => setSeconds(previous => Math.min(previous, Math.max(0, Math.ceil((end - Date.now()) / 1000))));
    tick();
    const timer = window.setInterval(tick, 200);
    return () => window.clearInterval(timer);
  }, [remainingMs]);

  async function choose(choice: CountChoice) {
    if (!onSelect || submitting || seconds <= 0) return;
    setSubmitting(true);
    setError("");
    try {
      await onSelect(choice);
    } catch {
      setError("We couldn’t confirm your choice. Try again while there’s still time.");
      setSubmitting(false);
    }
  }

  return <dialog ref={dialog} className="count-dialog" aria-labelledby="count-title" aria-describedby="count-detail count-timing"
    onCancel={event => { event.preventDefault(); onDismiss?.(); }}>
    <div className="count-heading"><Icon size={21} aria-hidden="true"/><h2 id="count-title">
      {onSelect ? "How many questions would you like?" : "Your study set is ready"}
    </h2></div>
    <p id="count-detail">Your material supports <strong>{count}</strong> without repeats. {onSelect
      ? <>To reach <strong>{total}</strong>, we’ll repeat some for practice.</>
      : <>We repeated some for practice to reach <strong>{total}</strong>.</>}</p>
    {onSelect ? <>
      <p id="count-timing" className="count-timing">{seconds > 0 && !submitting
        ? <>We’ll create all {total} in <strong role="timer">{seconds}s</strong> unless you choose.</>
        : submitting ? "Saving your choice…" : "Finishing your set…"}</p>
      {error && seconds > 0 && <p role="alert">{error}</p>}
      <div className="count-actions">
        <button disabled={submitting || !seconds} onClick={() => void choose("unique")}>Keep {count}</button>
        <button disabled={submitting || !seconds} onClick={() => void choose("full")}>Create all {total} with repeats</button>
      </div>
    </> : <>
      <p id="count-timing" className="count-timing">You’ll see “Repeat for practice” on those questions.</p>
      <div className="count-actions"><button onClick={onDismiss}>Got it</button></div>
    </>}
  </dialog>;
}
