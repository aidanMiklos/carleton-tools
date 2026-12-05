#!/usr/bin/env python3
"""Scrape Carleton Central's public class timetable into static JSON for carleton-tools.

Usage:
    python scrape.py "Winter 2027"                  # every subject in the term
    python scrape.py "Winter 2027" -s COMP -s MATH  # only some subjects
    python scrape.py "Winter 2027" --force          # re-scrape subjects already on disk
    python scrape.py --reindex                      # rebuild index/catalog files only

Output (relative to the repo's data/ folder):
    terms.json               terms available, with their subjects
    <term>/<SUBJ>.json       every section of every course in that subject
    <term>/index.json        [code, title] pairs for search across subjects
    catalog/<SUBJ>.json      newest title/credits/prereqs per course, across terms
"""
import argparse
import json
import logging
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

from carleton.parser import (get_available_categories, parse_dated_courses,
                             select_category, select_semester)

DATA = Path(__file__).resolve().parent.parent / "data"
log = logging.getLogger("scrape")

TERM_NAMES = {"10": "Winter", "20": "Summer", "30": "Fall"}
SUBJECT_RE = re.compile(r"^(.*?)\s*\(([A-Z]{3,4})\)$")


def term_name(code):
    return f"{TERM_NAMES.get(code[4:], '?')} {code[:4]}"


def write_json(path, obj):
    """Write atomically so an interrupted run never leaves a half-written file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")))
    os.replace(tmp, path)


def to_float(value):
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


def normalize(sections, term, subject, subject_name):
    """Group the parser's flat section dicts into courses with compact sections."""
    courses = {}
    for s in sections:
        code = s["course_code"]
        course = courses.setdefault(code, {
            "code": code,
            "title": s.get("course_long_title") or s.get("title") or "",
            "credits": 0.0,
            "description": s.get("course_description_full") or "",
            "prereqs": s.get("prerequisites") or "",
            "sections": [],
        })
        credits = to_float(s.get("credit_value"))
        course["credits"] = max(course["credits"], credits)
        course["sections"].append({
            "crn": s["crn"],
            "section": s["section_id"],
            "status": s.get("status") or "",
            "instructor": s.get("instructor") or "TBA",
            "mode": s.get("section_type") or "",
            "info": s.get("section_information_detail") or "",
            "credits": credits,
            "meetings": [
                {"day": m["DayOfWeek"][:3], "start": m["StartTime"], "end": m["EndTime"]}
                for m in s.get("meeting_dates") or []
                if m.get("DayOfWeek") and m.get("StartTime") and m.get("EndTime")
            ],
            "alsoRegister": s.get("also_register") or [],
            "start": s.get("start_date") or "",
            "end": s.get("end_date") or "",
        })
    return {
        "term": term,
        "subject": subject,
        "name": subject_name,
        "scrapedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "courses": sorted(courses.values(), key=lambda c: c["code"]),
    }


def scrape_term(label, subjects, force):
    season, year = label.split()
    selected = select_semester(season.capitalize(), year)
    if not selected:
        sys.exit(f"Term {label!r} is not offered on Carleton Central right now.")
    page, term, session = selected

    categories = get_available_categories(page)
    if subjects:
        wanted = {s.upper() for s in subjects}
        categories = [c for c in categories if c["code"] in wanted]
        missing = wanted - {c["code"] for c in categories}
        if missing:
            log.warning("Not offered in %s: %s", label, ", ".join(sorted(missing)))

    failed = []
    for i, cat in enumerate(categories, 1):
        code = cat["code"]
        out = DATA / term / f"{code}.json"
        if out.exists() and not force:
            log.info("[%d/%d] %s already scraped, skipping", i, len(categories), code)
            continue
        match = SUBJECT_RE.match(cat["name"])
        name = match.group(1) if match else cat["name"]
        log.info("[%d/%d] %s (%s)", i, len(categories), code, name)
        listing = select_category(page, code, term, session)
        if listing is None:
            failed.append(code)
            continue
        sections = parse_dated_courses(listing, cat["name"], term)
        write_json(out, normalize(sections, term, code, name))
        log.info("    %d sections", len(sections))
    if failed:
        log.error("Failed subjects (re-run to retry): %s", ", ".join(failed))
    return term


def reindex():
    """Rebuild terms.json, every <term>/index.json and catalog/ from the subject files."""
    terms = []
    catalog = {}  # subject -> code -> entry (newest term wins)
    for term_dir in sorted(p for p in DATA.iterdir() if p.is_dir() and p.name.isdigit()):
        subjects, index, updated = [], [], ""
        for f in sorted(term_dir.glob("[A-Z]*.json")):
            doc = json.loads(f.read_text())
            updated = max(updated, doc["scrapedAt"])
            subjects.append({"code": doc["subject"], "name": doc["name"],
                             "courses": len(doc["courses"])})
            for c in doc["courses"]:
                index.append([c["code"], c["title"]])
                catalog.setdefault(doc["subject"], {})[c["code"]] = {
                    "title": c["title"], "credits": c["credits"],
                    "prereqs": c["prereqs"], "term": term_dir.name,
                }
        if subjects:
            write_json(term_dir / "index.json", index)
            terms.append({"code": term_dir.name, "name": term_name(term_dir.name),
                          "updated": updated, "subjects": subjects})
    write_json(DATA / "terms.json", sorted(terms, key=lambda t: t["code"], reverse=True))
    for subject, courses in catalog.items():
        write_json(DATA / "catalog" / f"{subject}.json", courses)
    log.info("Indexed %d terms, %d catalog subjects", len(terms), len(catalog))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("terms", nargs="*", help='e.g. "Winter 2027"')
    ap.add_argument("-s", "--subject", action="append", help="subject code, repeatable")
    ap.add_argument("--force", action="store_true", help="re-scrape subjects already on disk")
    ap.add_argument("--reindex", action="store_true", help="only rebuild index files")
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args()

    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO, format="%(message)s")
    if not args.verbose:
        logging.getLogger("carleton").setLevel(logging.ERROR)
    if not args.terms and not args.reindex:
        ap.error("give at least one term, or --reindex")
    for label in args.terms:
        scrape_term(label, args.subject, args.force)
    reindex()


if __name__ == "__main__":
    main()
