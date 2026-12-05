// The student's plan, shared by every tool: courses, degree settings, and the
// timetable picked for each term. Saved to localStorage on every change; other
// open tabs pick the change up through the storage event.
import { load, save, remove, storageKey } from './storage.js';
import { DEFAULT_REQUIREMENTS } from './constants.js';
import { termCodeFor } from './data.js';

const STORAGE_KEY = 'planner:v1';

const emptyPlan = () => ({
    courses: [],
    requirements: { ...DEFAULT_REQUIREMENTS },
    startYear: null,
    degreeId: null,      // id from data/programs/index.json
    timetables: {},      // term code -> {savedAt, sections: [{code, section, crn}]}
});

let plan = { ...emptyPlan(), ...load(STORAGE_KEY, {}) };
const listeners = new Set();

export const getPlan = () => plan;
export const getCourses = () => plan.courses;
export const findCourse = code => plan.courses.find(course => course.code === code);
export const isEmpty = () => plan.courses.length === 0 && !plan.startYear && !plan.degreeId;

export function subscribe(listener) {
    listeners.add(listener);
}

const notify = () => listeners.forEach(listener => listener(plan));

/** Apply a change, save it, and re-render. */
export function update(mutate) {
    mutate(plan);
    save(STORAGE_KEY, plan);
    notify();
}

export function replacePlan(next) {
    update(() => { plan = { ...emptyPlan(), ...next }; });
}

export function clearPlan() {
    remove(STORAGE_KEY);
    replacePlan(emptyPlan());
}

window.addEventListener('storage', event => {
    if (event.key !== storageKey(STORAGE_KEY)) return;
    plan = { ...emptyPlan(), ...load(STORAGE_KEY, {}) };
    notify();
});

// ---------- terms: planner semesters <-> Carleton term codes ----------

const SEASON = { 10: 'Winter', 20: 'Summer', 30: 'Fall' };

export const termName = code => (code ? `${SEASON[code.slice(4)] ?? '?'} ${code.slice(0, 4)}` : '');

/** Term code ("202710") for a planner semester (needs the start year), else null. */
export const termOf = (year, semester) => termCodeFor(plan.startYear, year, semester);

/** Planner {year, semester} for a term code, or null if outside the plan's years. */
export function semesterOf(term) {
    if (!plan.startYear || !term) return null;
    const semester = SEASON[term.slice(4)];
    const calendarYear = parseInt(term.slice(0, 4), 10);
    const year = calendarYear - plan.startYear + (semester === 'Fall' ? 1 : 0);
    return year >= 1 ? { year: String(year), semester } : null;
}

export function coursesInTerm(term) {
    const where = semesterOf(term);
    return where ? plan.courses.filter(c => c.year === where.year && c.semester === where.semester) : [];
}

/** The first term from today on (the one you'd register for next). */
export function currentTermCode(date = new Date()) {
    const y = date.getFullYear(), m = date.getMonth() + 1;
    if (m <= 4) return `${y}10`;
    if (m <= 8) return `${y}20`;
    return `${y}30`;
}

export const getTimetable = term => plan.timetables?.[term] ?? null;

export function saveTimetable(term, sections) {
    update(p => {
        p.timetables = { ...p.timetables, [term]: {
            savedAt: new Date().toISOString(),
            sections: sections.map(({ code, section, crn }) => ({ code, section, crn })),
        } };
    });
}

export function clearTimetable(term) {
    update(p => { delete p.timetables[term]; });
}
