# Carleton Tools

Free planning tools for Carleton University students, live at
**https://aidanmiklos.github.io/carleton-tools/**

- **Degree Planner** (`planner/`): lay out your courses year by year, see the prerequisite
  graph, track credits by category and your CGPA.
- **Timetable Scheduler** (`scheduler/`): choose courses for a term and get ranked,
  conflict-free timetables that respect your days and hours.

Everything runs in the browser and is saved to `localStorage`; there is no server or account.
The planner can hand a semester's courses to the scheduler ("Schedule this term").

## Layout

```
index.html          landing page
planner/            degree planner (vis-network graph + semester view)
scheduler/          timetable scheduler (solver.js is pure and runs in Node too)
shared/             nav, theme, storage, course-data access, autocomplete
data/               timetable data produced by the scraper (committed)
scraper/            Python scraper for Carleton Central's public timetable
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

## Licence

The website is MIT-licensed (`LICENSE`). The scraper includes code adapted from
[va9id/carleton-scheduler](https://github.com/va9id/carleton-scheduler) and is therefore
AGPL-3.0 (`scraper/LICENSE`).
