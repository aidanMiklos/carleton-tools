#!/usr/bin/env python3
"""Scrape degree requirements from Carleton's undergraduate calendar (calendar.carleton.ca).

Usage:
    python programs.py                 # download every program page (cached), then parse
    python programs.py --offline       # parse the cached pages only, no network
    python programs.py -p computerscience -p mathematics   # only some program pages

Pages are cached in scraper/.cache/calendar/ so parsing can be re-run without
hitting the site again.

Output (relative to the repo's data/ folder):
    programs/index.json      [{id, name, credits, program, slug, url}] one entry per degree
    programs/<id>.json       {id, name, credits, program, url, scrapedAt, sections: [...]}

A section is {title, credits, groups}; a group is one numbered line of the
calendar ("1. 2.5 credits in:") or a single required course:
    {label, credits, options: [option]}
    option = {type: "course", code, title, credits, or: [course...], and: [course...]}
           | {type: "text", text, credits}
"""
import argparse
import json
import logging
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urljoin

from bs4 import BeautifulSoup

from carleton.fetcher import fetch_page_content
from scrape import write_json

BASE = "https://calendar.carleton.ca"
INDEX_URL = f"{BASE}/undergrad/undergradprograms/"
ROOT = Path(__file__).resolve().parent
CACHE = ROOT / ".cache" / "calendar"
OUT = ROOT.parent / "data" / "programs"
log = logging.getLogger("programs")

CODE_RE = re.compile(r"\b([A-Z]{3,4})\s?(\d{4}[A-Z]?)\b")
CREDITS_RE = re.compile(r"(\d+(?:\.\d+)?)\s*credits?\b", re.I)
SECTION_RE = re.compile(r"^[A-Z]\.\s")          # "A. Credits Included in the Major CGPA"
GROUP_RE = re.compile(r"^\d+\.\s")              # "1. 2.5 credits in:"
SUBGROUP_RE = re.compile(r"^[a-z]\.\s")          # "a. 1.0 credit in: Foundations"
CONNECTOR_RE = re.compile(r"^(or|and)\b|^[a-z]")  # "or", "and one from:" styled as headers
DEGREE_RE = re.compile(r"\(\s*\d+(?:\.\d+)?\s*credits?\s*\)", re.I)  # "... (20.0 credits)"


def clean(text):
    return re.sub(r"\s+", " ", (text or "").replace("\xa0", " ")).strip()


def slugify(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def to_credits(text):
    match = CREDITS_RE.search(text or "") or re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*", text or "")
    return float(match.group(1)) if match else None


# ---------------------------------------------------------------- fetching

def cached(name, url, offline):
    path = CACHE / f"{name}.html"
    if path.exists():
        return path.read_text()
    if offline:
        return None
    html = fetch_page_content(url)
    if html:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(html)
    return html


def program_links(index_html):
    """{slug: (name, url)} for every program page linked from the programs index."""
    soup = BeautifulSoup(index_html, "html.parser")
    links = {}
    for a in soup.select('a[href*="/undergrad/undergradprograms/"]'):
        url = urljoin(INDEX_URL, a["href"].split("#")[0])
        match = re.search(r"/undergrad/undergradprograms/([^/]+)/?$", url)
        name = clean(a.get_text())
        if match and name and "." not in match.group(1):
            links.setdefault(match.group(1), (name, url))
    return links


# ---------------------------------------------------------------- parsing

def course_from_row(row):
    code_cell = row.find("td", class_="codecol") or row.find("td")
    link = code_cell.find("a")
    match = CODE_RE.search(clean((link or code_cell).get_text()))
    if not match:
        return None
    cells = row.find_all("td")
    title = ""
    for cell in cells:
        if cell is not code_cell and "hourscol" not in (cell.get("class") or []):
            title = clean(cell.get_text())
            break
    hours = row.find("td", class_="hourscol")
    bracket = re.search(r"\[(\d+(?:\.\d+)?)\]", code_cell.get_text())   # "COMP 1405 [0.5]"
    return {
        "type": "course",
        "code": f"{match.group(1)} {match.group(2)}",
        "title": title,
        "credits": float(bracket.group(1)) if bracket else None,
        "lineCredits": to_credits(hours.get_text()) if hours else None,
    }


def row_kind(row):
    classes = set(row.get("class") or [])
    comment = row.find(class_="courselistcomment")
    code_cell = row.find("td", class_="codecol")
    code_text = clean(code_cell.get_text()) if code_cell else ""
    if "areaheader" in classes or (comment and "areaheader" in (comment.get("class") or [])):
        return "header"
    if code_cell and CODE_RE.search(code_text):
        if "orclass" in classes or code_text.lower().startswith("or "):
            return "or"
        if "andclass" in classes or code_text.startswith("&"):
            return "and"
        return "course"
    if comment or clean(row.get_text()):
        return "comment"
    return None


class Degree:
    def __init__(self, name, program, slug, url):
        self.name, self.program, self.slug, self.url = name, program, slug, url
        self.credits = to_credits(DEGREE_RE.search(name).group(0)) if DEGREE_RE.search(name) else None
        self.sections = []
        self.group = None
        self.parent = None
        self.last_course = None

    def section(self, title=""):
        self.sections.append({"title": title, "credits": to_credits(title), "groups": []})
        self.group = None
        self.last_course = None

    def current_groups(self):
        if not self.sections:
            self.section()
        return self.sections[-1]["groups"]

    def add_group(self, label, credits, sub=False):
        groups = self.current_groups()
        group = {"label": label, "credits": credits, "options": []}
        if re.search(r"sufficient credits", label, re.I):
            group["credits"], group["remainder"] = None, True   # "...to make 20.0 credits"
        if sub and self.parent is not None:
            group["sub"] = True
            if not any(o["type"] == "course" for o in self.parent["options"]):
                self.parent["heading"] = True                  # its credits are the sub-lines' total
        else:
            self.parent = group
        groups.append(group)
        self.group = group
        self.last_course = None

    def add_course(self, course, in_group, line_credits=None):
        if not in_group or self.group is None:
            credits = line_credits if line_credits is not None else course["credits"]
            self.current_groups().append({"label": None, "credits": credits, "options": [course]})
            self.group = None
        else:
            self.group["options"].append(course)
        self.last_course = course

    def to_json(self):
        sections = [s for s in self.sections if s["groups"]]
        return {
            "id": f"{self.slug}--{slugify(self.name)}"[:120],
            "name": self.name,
            "credits": self.credits,
            "program": self.program,
            "slug": self.slug,
            "url": self.url,
            "sections": sections,
        }


def is_indented(row):
    return bool(row.find(class_=re.compile(r"commentindent|indent")) or
                re.match(r"^\s*(\xa0|&nbsp;)", row.find("td").decode_contents() if row.find("td") else ""))


def parse_program(html, program, slug, url):
    soup = BeautifulSoup(html, "html.parser")
    main = (soup.find(id="programrequirementstextcontainer") or soup.find(id="textcontainer")
            or soup.find(id="content") or soup.body or soup)
    degrees = []
    degree = None
    heading = None
    heading_used = True

    for node in main.find_all(["h1", "h2", "h3", "h4", "table"]):
        if node.name != "table":
            text = clean(node.get_text())
            if DEGREE_RE.search(text):
                heading, heading_used = text, False
            continue
        if "sc_courselist" not in (node.get("class") or []):
            continue
        if not heading_used:
            degree = Degree(heading, program, slug, url)
            degrees.append(degree)
            heading_used = True
        for row in node.find_all("tr"):
            if row.find_parent("table") is not node or row.find("th"):
                continue
            kind = row_kind(row)
            comment = row.find(class_="courselistcomment")
            text = clean((comment or row).get_text(" "))
            if kind == "header" and GROUP_RE.match(text) and degree:
                # Carleton styles numbered lines ("1. 6.5 credits in:") as area headers too.
                hours = row.find("td", class_="hourscol")
                credits = to_credits(hours.get_text()) if hours else None
                degree.add_group(text, credits if credits is not None else to_credits(text))
                continue
            if kind == "header" and degree and degree.group is not None and CONNECTOR_RE.match(text) and not SUBGROUP_RE.match(text):
                degree.group["options"].append({"type": "text", "text": text, "credits": None, "connector": True})
                continue
            if kind == "header" and SUBGROUP_RE.match(text) and degree:
                hours = row.find("td", class_="hourscol")
                credits = to_credits(hours.get_text()) if hours else None
                degree.add_group(text, credits if credits is not None else to_credits(text), sub=True)
                continue
            if kind == "header":
                if DEGREE_RE.search(text) and not SECTION_RE.match(text):
                    degree = Degree(text, program, slug, url)
                    degrees.append(degree)
                elif degree:
                    degree.section(text)
                continue
            if degree is None:
                degree = Degree(f"{program}", program, slug, url)
                degrees.append(degree)
            if kind in ("course",):
                course = course_from_row(row)
                if course:
                    line = course.pop("lineCredits")
                    in_group = degree.group is not None and (line is None or is_indented(row))
                    degree.add_course(course, in_group, line)
            elif kind in ("or", "and") and degree.last_course:
                course = course_from_row(row)
                if course:
                    course.pop("lineCredits")
                    degree.last_course.setdefault(kind, []).append(course)
            elif kind == "comment":
                hours = row.find("td", class_="hourscol")
                credits = to_credits(hours.get_text()) if hours else None
                body = clean((row.find(class_="courselistcomment") or row).get_text(" "))
                if not body or body.lower().startswith("total credits"):
                    continue
                if GROUP_RE.match(body) or SUBGROUP_RE.match(body):
                    degree.add_group(body, credits if credits is not None else to_credits(body), sub=bool(SUBGROUP_RE.match(body)))
                elif degree.group is not None and credits is None:
                    degree.group["options"].append({"type": "text", "text": body, "credits": None})
                else:
                    degree.current_groups().append({
                        "label": None,
                        "credits": credits if credits is not None else to_credits(body),
                        "options": [{"type": "text", "text": body, "credits": credits}],
                    })
                    degree.group = None
    return [d.to_json() for d in degrees if any(s["groups"] for s in d.sections)]


# ---------------------------------------------------------------- main

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("-p", "--program", action="append", help="program page slug, repeatable")
    ap.add_argument("--offline", action="store_true", help="parse cached pages only")
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args()
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO, format="%(message)s")

    index_html = cached("_index", INDEX_URL, args.offline)
    if not index_html:
        raise SystemExit("Could not load the programs index (run without --offline first).")
    links = program_links(index_html)
    if args.program:
        links = {k: v for k, v in links.items() if k in set(args.program)}
    log.info("%d program pages", len(links))

    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    index, empty = [], []
    for i, (slug, (name, url)) in enumerate(sorted(links.items()), 1):
        html = cached(slug, url, args.offline)
        if not html:
            log.warning("[%d/%d] %s: not available", i, len(links), slug)
            continue
        degrees = parse_program(html, name, slug, url)
        log.info("[%d/%d] %s: %d degrees", i, len(links), slug, len(degrees))
        if not degrees:
            empty.append(slug)
        for degree in degrees:
            degree["scrapedAt"] = now
            write_json(OUT / f"{degree['id']}.json", degree)
            index.append({k: degree[k] for k in ("id", "name", "credits", "program", "slug", "url")})
    index.sort(key=lambda d: (d["program"].lower(), d["name"].lower()))
    write_json(OUT / "index.json", index)
    log.info("Wrote %d degrees from %d program pages", len(index), len(links))
    if empty:
        log.info("No requirements parsed from: %s", ", ".join(empty))


if __name__ == "__main__":
    main()
