"""List slide previews that need a visual check after a revision."""

import argparse
import hashlib
import json
from pathlib import Path
import re


def slide_ids(deck):
    ids = [slide["id"] for slide in json.loads(deck.read_text(encoding="utf-8"))["slides"]]
    if (not ids or any(not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*", value) for value in ids)
            or len({value.lower() for value in ids}) != len(ids)):
        raise ValueError(f"Invalid or duplicate slide IDs in {deck}")
    return ids


def preview_hash(directory, slide_id):
    path = directory / f"{slide_id}.png"
    try:
        with path.open("rb") as stream:
            if stream.read(8) != b"\x89PNG\r\n\x1a\n":
                return None
            stream.seek(0)
            return hashlib.file_digest(stream, "sha256").hexdigest()
    except FileNotFoundError:
        return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("previous_deck", type=Path)
    parser.add_argument("previous_previews", type=Path)
    parser.add_argument("current_deck", type=Path)
    parser.add_argument("current_previews", type=Path)
    parser.add_argument("--pending", action="append", default=[], metavar="SLIDE_ID")
    args = parser.parse_args()

    try:
        previous = slide_ids(args.previous_deck)
        current = slide_ids(args.current_deck)
        if args.previous_previews.resolve() == args.current_previews.resolve():
            raise ValueError("Use separate preview directories for the two revisions")
        unknown = set(args.pending) - set(previous) - set(current)
        if unknown:
            raise ValueError(f"Unknown pending slide IDs: {', '.join(sorted(unknown))}")
        previous_set = set(previous)
        pending = set(args.pending)
        review = []
        for page, slide_id in enumerate(current, 1):
            new_hash = preview_hash(args.current_previews, slide_id)
            if new_hash is None:
                raise ValueError(f"Missing or invalid current preview: {slide_id}.png")
            old_hash = preview_hash(args.previous_previews, slide_id)
            reasons = []
            if slide_id not in previous_set:
                reasons.append("added")
            elif old_hash is None:
                reasons.append("missing_baseline")
            elif old_hash != new_hash:
                reasons.append("changed")
            if slide_id in pending:
                reasons.append("pending")
            if reasons:
                review.append({"page": page, "id": slide_id, "reasons": reasons})
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))

    current_set = set(current)
    result = {
        "review": review,
        "review_deck_flow": previous != current,
        "removed": [slide_id for slide_id in previous if slide_id not in current_set],
    }
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
