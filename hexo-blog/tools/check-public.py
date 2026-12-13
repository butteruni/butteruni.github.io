"""Check the generated Pages artifact before publishing it."""

import html
from pathlib import Path
import re
import sys
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[1] / "public"
CHECKS = {
    "personal email": r"[\w.+-]{1,64}@(?!(?:gmail\.com)\b)(?:[\w-]+\.)+[a-z]{2,}\b",
    "local path": r"(?:file://|(?<![\w/])[a-z]:[\\/]+(?:users|dev|capture|documents and settings)[\\/]|/(?:Users|home)/[^/\s]+/)",
    "credential": r"-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|github_pat_\w{32,}|gh[pousr]_\w{30,}|AIza[\w-]{35}|ya29\.[\w.-]{20,}|x-goog-signature=",
}
BLOCKED = {".rdc", ".pem", ".pfx", ".key", ".pdb", ".env"}
TEXT = {".html", ".htm", ".js", ".css", ".xml", ".json", ".txt", ".svg", ".md", ".yml", ".map"}


def main():
    if not (ROOT / "index.html").is_file():
        sys.exit("Build the site before checking it.")
    failures = []
    rules = {key: re.compile(pattern, re.I) for key, pattern in CHECKS.items()}
    for file in ROOT.rglob("*"):
        if not file.is_file():
            continue
        path = file.relative_to(ROOT)
        if (path.parts[0] in {"scene-capture-comparison", "peanut-data", "_drafts"}
                or file.name.startswith(".env") or file.suffix.lower() in BLOCKED):
            failures.append((path, "local or raw export"))
        if file.suffix.lower() in TEXT:
            text = unquote(html.unescape(file.read_text(encoding="utf-8")))
            for label, rule in rules.items():
                if rule.search(text):
                    failures.append((path, label))
    for path, label in failures[:12]:
        print(f"{path} ({label})", file=sys.stderr)
    if failures:
        sys.exit(f"{len(failures)} findings in the Pages artifact.")
    print("Pages artifact checks passed.")


if __name__ == "__main__":
    main()
