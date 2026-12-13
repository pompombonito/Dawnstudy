"""Shared question-quality rules for every generation format and provider."""
import re


QUESTION_QUALITY_INSTRUCTIONS = (
    "Test a supported property, distinction, process or application, not the layout, "
    "lists or location of the source. Each question must stand alone without a page, "
    "timestamp or unseen visual. Never invent facts, examples or citations."
)

_LOCATION = re.compile(
    r"\b(?:pages?|slides?|chapters?|sections?|tables?|figures?|paragraphs?|appendi(?:x|ces)|"
    r"pp?\.)\s*(?:no\.?\s*|number\s*|#\s*)?(?:\d+[a-z]?|[ivxlcdm]+)\b",
    re.IGNORECASE,
)
_SOURCE_LOOKUP = re.compile(
    r"\b(?:which|what|name|identify|list)\b.{0,200}?"
    r"\b(?:listed|mentioned|named|found|shown|included|appears?|presented|printed)\b"
    r".{0,80}?\b(?:material|document|slides?|textbook|handout|pdf|presentation|reading|source)\b",
    re.IGNORECASE,
)
_NAVIGATION = re.compile(
    r"\b(?:which|what|how many|give|name|identify)\s+(?:is\s+the\s+|the\s+)?"
    r"(?:pages?|slides?|chapters?|sections?|file\s*names?|page\s+numbers?)\b"
    r".{0,100}?\b(?:contains?|discuss(?:es)?|covers?|mentions?|lists?|shows?|describes?|"
    r"document|material|uploaded|file|pdf|presentation)\b",
    re.IGNORECASE,
)


_PRESENTATION = re.compile(
    r"\b(?:presenter|speaker|instructor|narrator|lecturer|tutorial|walkthrough|video|"
    r"lab (?:series|demo|exercise)|demonstration|after introducing|in (?:this|the) lab)\b", re.I)
_ORDER = re.compile(
    r"\b(?:initial|first|second|third|next|last|final|then|after|before|follow(?:s|ed|ing)|"
    r"preced(?:es|ed|ing)|immediately|begin(?:s)? with|at the start)\b", re.I)
_OBSERVED_STEP = re.compile(
    r"\b(?:initial|first|next|last|final) (?:step|action|task|command)\s+(?:was |is )?"
    r"(?:performed|taken|shown|entered|executed|demonstrated|done)\b"
    r"|\b(?:was|were)\b.{0,60}\b(?:configured|shown|introduced|demonstrated|executed|typed) "
    r"(?:first|next|last)\b", re.I)


def is_source_lookup_question(question: str) -> bool:
    """Catch explicit source-location trivia, without banning topic references.

    A reference such as 'Chapter 4' belongs in source_refs even when the rest of
    the stem is useful. Reject and refill it rather than stripping text in a way
    that could change the question's meaning or correct answer.
    """
    text = re.sub(r"\s+", " ", question).strip()
    return bool(_LOCATION.search(text) or _SOURCE_LOOKUP.search(text) or _NAVIGATION.search(text)
                or _OBSERVED_STEP.search(text)
                or (_PRESENTATION.search(text) and _ORDER.search(text)
                    and not re.match(r"^(?:why|what (?:would|will|happens|must)|which .{1,50} must)\b", text, re.I)))


_SUPERLATIVE = re.compile(
    r"\b(?:fastest|slowest|strongest|weakest|largest|smallest|highest|lowest|greatest|longest|shortest)\b",
    re.I,
)
_PAIR = re.compile(r"\b\w+er\s+(?:in\s+\w+\s+)?than\b", re.I)
_LIMITED = re.compile(r"\b(?:between|of the two|of these two|which of (?:these|the following)|compared with)\b", re.I)


def overstates_comparison(item):
    """A single pairwise comparison cannot establish an unqualified extreme."""
    evidence = item.get("source_evidence", "")
    question = item["question"]
    return bool(not item.get("statement_combinations")
                and _SUPERLATIVE.search(question) and not _LIMITED.search(question)
                and _PAIR.search(evidence) and not _SUPERLATIVE.search(evidence))
