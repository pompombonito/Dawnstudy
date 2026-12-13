"""Rotate bounded source windows so later pages participate in large study sets."""
import re


def advance_source_window_index(window_index, completed_count, previous_completed_count, window_count, span=1):
    """Advance source context only after a batch yields new usable questions.

    Provider retries therefore see the same evidence instead of silently
    consuming a different page window on every failed call.
    """
    if window_count < 1:
        return 0
    if completed_count > previous_completed_count:
        return (window_index + span) % window_count
    return window_index % window_count


def source_windows(text, maximum=6000, full_context_maximum=48_000):
    """Keep ordinary course packets intact; bound only genuinely long inputs.

    Small windows made textbook generation less useful: a model saw only a
    slice at a time, and a continuation restarted at the first slice. Keeping a
    modest packet whole preserves the working full-source behavior while still
    bounding very large books and websites.
    """
    labels = list(dict.fromkeys(re.findall(r"(?m)^\[SOURCE: ([^\]]+)\]", text)))
    if len(text) <= full_context_maximum:
        return [(text, labels)]
    chunks = []
    for block in re.split(r"(?=\[SOURCE: )", text):
        match = re.match(r"\[SOURCE: ([^\]]+)\]\s*", block)
        label = match[1] if match else "Material"
        body = block[match.end():] if match else block
        # Always consume source text, even for a malformed oversized label.
        # A zero or negative end would keep slicing the same tail forever.
        capacity = maximum - len(label) - 24
        if capacity < 1:
            label = "Material"
            capacity = max(1, maximum - len(label) - 24)
        while body:
            end = min(len(body), capacity)
            if end < len(body):
                boundary = body.rfind(" ", 0, end)
                if boundary > end // 2:
                    end = boundary
            if fragment := body[:end].strip():
                chunks.append((label, f"[SOURCE: {label}]\n{fragment}"))
            body = body[end:]
    windows, current, size = [], [], 0
    for label, chunk in chunks:
        if current and size + len(chunk) + 2 > maximum:
            windows.append(("\n\n".join(value for _, value in current), list(dict.fromkeys(key for key, _ in current))))
            current, size = [], 0
        current.append((label, chunk))
        size += len(chunk) + 2
    if current:
        windows.append(("\n\n".join(value for _, value in current), list(dict.fromkeys(key for key, _ in current))))
    return windows or [(text, [])]
