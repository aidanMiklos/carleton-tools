# Carleton Tools

Free planning tools for Carleton University students, live at
**https://aidanmiklos.github.io/carleton-tools/**

- **Home** (`index.html`): a two-question setup on the first visit, then a dashboard of your
  degree progress and next term's timetable.
- **Degree Planner** (`planner/`): your courses term by term, your degree's requirements from
  the undergraduate calendar (checked against the plan), a prerequisite map, credits and CGPA.
- **Timetable Scheduler** (`scheduler/`): choose courses for a term and get ranked,
  conflict-free timetables that respect your days and hours.

Both tools share one plan (`shared/js/plan.js`), saved to `localStorage`; there is no server
or account. For any term the plan covers, the scheduler's course list *is* the plan's courses
for that semester: adding or removing a course in either tool changes both. The timetable you
pick is saved into the plan, where the planner and home page show it. Both tools' Export and
Import use the same file (`shared/js/planFile.js`): courses, degree, timetables and the
scheduler's settings. Older planner and scheduler exports still import.

## Layout

```
index.html, home.*  home page / dashboard
planner/            degree planner (semesters, requirements, vis-network prerequisite map)
scheduler/          timetable scheduler (solver.js is pure and runs in Node too)
shared/             the shared plan, degree matching, theme, nav, data access, autocomplete
data/               timetables and degree requirements produced by the scrapers (committed)
scraper/            Python scrapers for Carleton Central and the undergraduate calendar
```

## Running locally

Any static file server works, e.g. `python3 -m http.server` in the repo root, then open
http://localhost:8000/. (Opening the HTML files directly won't work: ES modules and the
data files need HTTP.)

## Refreshing course data

```
cd scraper
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python scrape.py "Winter 2027"          # all subjects, ~1 hour
.venv/bin/python scrape.py "Winter 2027" -s COMP  # one subject
```

Subjects already on disk are skipped unless you pass `--force`. Requests are spaced 0.5 s
apart. Commit the changed `data/` files to publish them.

Degree requirements come from calendar.carleton.ca:

```
.venv/bin/python programs.py                # every program page (cached in scraper/.cache/)
.venv/bin/python programs.py --offline      # re-parse the cached pages, no network
.venv/bin/python programs.py -p computerscience
```

This writes `data/programs/index.json` and one file per degree. Requirement lines that name
courses are matched exactly; text lines ("1.0 credit in COMP at the 4000 level", "free
electives", "breadth electives") are filled from leftover courses, so the result is a guide,
not an official audit.

## Licence

The website is MIT-licensed (`LICENSE`). The scraper includes code adapted from
[va9id/carleton-scheduler](https://github.com/va9id/carleton-scheduler) and is therefore
AGPL-3.0 (`scraper/LICENSE`).
