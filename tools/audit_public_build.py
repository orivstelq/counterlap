"""Audit the static artifact before sharing or uploading it to Pages."""
import argparse
import gzip
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path, PurePosixPath
import re
import sys
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
BREAKWATER = ROOT / "data/synthetic/breakwater-race.json"


class ReleaseError(Exception):
    pass


class EntryPage(HTMLParser):
    def __init__(self):
        super().__init__()
        self.mode = None
        self.policy = None
        self.metadata = {}
        self.references = set()
        self.in_title = False
        self.title = ""

    def handle_starttag(self, tag, attributes):
        fields = dict(attributes)
        if tag == "title":
            self.in_title = True
        if tag == "meta":
            key = fields.get("name") or fields.get("property")
            if key:
                self.metadata[key] = fields.get("content")
            if fields.get("name") == "workstation-build":
                self.mode = fields.get("content")
            if fields.get("http-equiv") == "Content-Security-Policy":
                self.policy = fields.get("content")
        for attribute in ("src", "href"):
            if attribute not in fields:
                continue
            url = urlsplit(fields[attribute] or "")
            path = PurePosixPath(url.path)
            if url.scheme or url.netloc or url.query or url.fragment or path.is_absolute() or ".." in path.parts:
                raise ReleaseError("HTML asset references must use relative paths inside the build.")
            self.references.add(path.as_posix())

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False

    def handle_data(self, data):
        if self.in_title:
            self.title += data


def audit(directory, brand):
    paths = list(directory.rglob("*"))
    if directory.is_symlink() or any(path.is_symlink() for path in paths):
        raise ReleaseError("The build contains a symbolic link.")
    files = {path.relative_to(directory).as_posix(): path for path in paths if path.is_file()}
    fixed = {"index.html", "robots.txt", "LICENSE.txt", "THIRD-PARTY-LICENSES.md", brand["icon"]}
    required = [
        r"assets/index-[A-Za-z0-9_-]+\.js",
        r"assets/index-[A-Za-z0-9_-]+\.css",
        r"assets/breakwater-race-[A-Za-z0-9_-]+\.json",
    ]
    selected = [[name for name in files if re.fullmatch(pattern, name)] for pattern in required]
    if any(len(group) != 1 for group in selected) or set(files) != fixed.union(*selected):
        raise ReleaseError("The build inventory differs from the public static allowlist.")
    script, style, dataset = (group[0] for group in selected)
    page = EntryPage()
    page.feed(files["index.html"].read_text(encoding="utf8"))
    if page.mode != "production" or page.title != brand["name"] or "connect-src 'self'" not in (page.policy or ""):
        raise ReleaseError("Expected the default public entry point with its restricted network policy.")
    expected_brand = {
        "application-name": brand["name"],
        "description": brand["description"],
        "og:title": brand["name"],
        "og:description": brand["tagline"] + " " + brand["description"],
    }
    if any(page.metadata.get(key) != content for key, content in expected_brand.items()):
        raise ReleaseError("Entry-page branding differs from the product configuration.")
    if page.references != {brand["icon"], "LICENSE.txt", script, style}:
        raise ReleaseError("Unexpected or missing HTML asset references.")
    data = files[dataset].read_bytes()
    if data != BREAKWATER.read_bytes():
        raise ReleaseError("The bundled dataset differs from original Breakwater.")
    parsed = json.loads(data)
    if parsed["metadata"]["origin"] != "synthetic" or any(
            source["type"] != "synthetic" or source["license"] != "CC0-1.0" for source in parsed["sources"]):
        raise ReleaseError("The synthetic dataset must declare original CC0-1.0 sources.")
    if files["LICENSE.txt"].read_bytes() != (ROOT / "LICENSE").read_bytes():
        raise ReleaseError("The build must include the project software license.")
    if files[brand["icon"]].read_bytes() != (ROOT / "public" / brand["icon"]).read_bytes():
        raise ReleaseError("The built icon differs from the original source asset.")
    notices = files["THIRD-PARTY-LICENSES.md"].read_text(encoding="utf8")
    if not all(re.search(r"(?m)^## " + item + r" - .+ \(MIT\)$", notices)
               for item in ("react", "react-dom", "scheduler")):
        raise ReleaseError("Expected the full runtime dependency license notices.")
    forbidden = rb"sourceMappingURL=|Local canonical JSON|api\.openf1\.org|openf1-9839|apple-hig-review|apple-web-motion"
    for name in (script, style):
        if re.search(forbidden, files[name].read_bytes(), re.I):
            raise ReleaseError("An unexpected source map, import control or private marker is present.")
    print("Public static build verified. Raw and gzip inventory follows.")
    for name, path in sorted(files.items()):
        content = path.read_bytes()
        print(f"{len(content):7} B raw  {len(gzip.compress(content, mtime=0)):6} B gzip  {name}")
    print(f"Breakwater SHA-256 {sha256(data).hexdigest()}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", type=Path, default=ROOT / "dist")
    parser.add_argument("--require-approved-brand", action="store_true")
    args = parser.parse_args()
    try:
        brand = json.loads((ROOT / "src/app/brand.json").read_text(encoding="utf8"))
        if args.require_approved_brand and (brand["approvedForPublication"] is not True
                                            or brand["name"].strip().casefold() == "raceops"):
            raise ReleaseError("Publication requires an approved public brand.")
        audit(args.dist, brand)
    except (ReleaseError, OSError, ValueError) as error:
        message = str(error) if isinstance(error, ReleaseError) else "Could not read the build and its metadata."
        print("Public artifact audit failed. " + message, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
