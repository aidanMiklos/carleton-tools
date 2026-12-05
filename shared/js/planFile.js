// The one file format shared by the planner and the scheduler: the whole plan,
// including the scheduler's settings and the timetable picked for each term.
import { compactCode, spacedCode } from './data.js';
import { CATEGORIES, DEFAULT_REQUIREMENTS, GRADES, SEMESTERS, YEARS } from './constants.js';

export const FILE_APP = 'carleton-tools';
export const FILE_NAME = 'carleton-tools-plan.json';
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

export const defaultTimePrefs = () =>
    Object.fromEntries(WEEKDAYS.map(day => [day, { enabled: true, earliest: '08:00', latest: '22:00' }]));

export const defaultScheduler = () => ({
    term: null,          // term open in the scheduler
    options: { preferProfessor: false, manual: false, excludeOnline: false, excludeFull: false },
    timePrefs: defaultTimePrefs(),
    locked: [],          // [{crn, code}] sections pinned in the scheduler (for its term)
    professors: {},      // "COMP 3004" -> preferred professor
    courses: [],         // [{code, title}] only for a term the plan doesn't cover (no start year, or before it)
});

/** Scheduler settings from a file or old storage, with every field checked. */
export function schedulerFrom(raw) {
    const base = defaultScheduler();
    if (!raw || typeof raw !== 'object') return base;
    const professors = { ...(raw.professors && typeof raw.professors === 'object' ? raw.professors : {}) };
    for (const c of Array.isArray(raw.courses) ? raw.courses : []) if (c?.professor) professors[spacedCode(c.code)] = c.professor;
    return {
        term: typeof raw.term === 'string' ? raw.term : null,
        options: { ...base.options, ...raw.options },
        timePrefs: { ...base.timePrefs, ...raw.timePrefs },
        locked: (Array.isArray(raw.locked) ? raw.locked : []).filter(l => l?.crn && l?.code),
        professors,
        courses: (Array.isArray(raw.courses) ? raw.courses : []).filter(c => c?.code).map(c => ({ code: spacedCode(c.code), title: String(c.title ?? '') })),
    };
}

/** What both tools' Export buttons save. */
export function exportData(plan) {
    const { courses, requirements, startYear, degreeId, timetables, scheduler } = plan;
    return { app: FILE_APP, version: 3, savedAt: new Date().toISOString(), courses, requirements, startYear, degreeId, timetables, scheduler };
}

/**
 * Reads a Carleton Tools file. Accepts:
 *  - the current file (plan + scheduler settings), from either tool's Export,
 *  - older planner exports (courses only), and
 *  - older scheduler exports (app "carleton-tools/scheduler"): returned as {schedulerOnly: settings}.
 */
export function planFromFile(data) {
    if (data?.app === 'carleton-tools/scheduler') return { schedulerOnly: schedulerFrom(data) };
    if (!data || !Array.isArray(data.courses)) throw new Error('This file has no "courses" list.');
    const seen = new Set();
    const courses = data.courses.map((raw, i) => {
        const code = compactCode(raw.code ?? '');
        if (!code) throw new Error(`Course #${i + 1} has no code.`);
        if (seen.has(code)) throw new Error(`${code} appears twice.`);
        seen.add(code);
        return {
            code,
            name: String(raw.name || 'Unnamed Course'),
            prereqs: Array.isArray(raw.prereqs) ? raw.prereqs.map(compactCode).filter(Boolean) : [],
            credits: Number(raw.credits) > 0 ? Number(raw.credits) : 0.5,
            category: raw.category in CATEGORIES ? raw.category : 'free',
            grade: GRADES.includes(raw.grade) ? raw.grade : 'N/A',
            year: YEARS.includes(String(raw.year)) ? String(raw.year) : '1',
            semester: SEMESTERS.includes(raw.semester) ? raw.semester : 'Fall',
            majorCGPA: typeof raw.majorCGPA === 'boolean' ? raw.majorCGPA : true,
            completed: Boolean(raw.completed),
        };
    });
    const requirements = { ...DEFAULT_REQUIREMENTS };
    for (const key of Object.keys(requirements)) {
        const value = parseFloat(data.requirements?.[key]);
        if (value >= 0) requirements[key] = value;
    }
    const startYear = parseInt(data.startYear, 10);
    return {
        courses,
        requirements,
        startYear: startYear > 1900 ? startYear : null,
        degreeId: typeof data.degreeId === 'string' ? data.degreeId : null,
        timetables: data.timetables && typeof data.timetables === 'object' ? data.timetables : {},
        scheduler: schedulerFrom(data.scheduler),
    };
}
