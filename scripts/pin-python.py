"""Writes the hashes of every pinned package into the requirements files named as arguments.

    python3 scripts/pin-python.py ingestion/requirements-runtime.txt ingestion/requirements.txt

It takes each "name==version" line, asks PyPI for the files of that version and lists their SHA-256
hashes below it. Every other line stays.
"""

import json
import re
import sys
import urllib.request
from pathlib import Path

for path in map(Path, sys.argv[1:]):
    out = []
    for line in path.read_text().replace("\\\n", " ").splitlines():
        pin = re.match(r"([A-Za-z0-9_.-]+)==([^\s;]+)", line)
        if not pin:
            out.append(line)
            continue
        requirement, _, comment = line.partition("#")
        if comment.strip():
            out.append("# " + comment.strip())
        requirement = re.sub(r"\s+--hash=\S+", "", requirement).rstrip()
        url = "https://pypi.org/pypi/{}/{}/json".format(*pin.groups())
        files = json.load(urllib.request.urlopen(url, timeout=30))["urls"]
        hashes = sorted(f["digests"]["sha256"] for f in files)
        out.append(" \\\n".join([requirement] + ["    --hash=sha256:" + h for h in hashes]))
    path.write_text("\n".join(out) + "\n")
