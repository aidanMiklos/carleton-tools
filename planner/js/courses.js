// The course dialog's form, and importing plan files.
import { byId } from '../../shared/js/dom.js';
import { compactCode } from '../../shared/js/data.js';
import { CATEGORIES, DEFAULT_REQUIREMENTS, GRADES, SEMESTERS, YEARS } from '../../shared/js/constants.js';
import { termOf, termName } from '../../shared/js/plan.js';

export const parsePrereqs = text => [...new Set(text.split(',').map(compactCode).filter(Boolean))];

function fillSelect(select, options, placeholder) {
    select.replaceChildren(
        ...(placeholder ? [new Option(placeholder, '', true, true)] : []),
        ...options.map(([value, label]) => new Option(label, value)),
    );
    if (placeholder) select.options[0].disabled = true;
}

export function populateSelects() {
    fillSelect(byId('category'), Object.entries(CATEGORIES).map(([key, c]) => [key, c.longLabel]));
    fillSelect(byId('grade'), GRADES.map(g => [g, g === 'N/A' ? 'No grade yet' : g]));
    fillSelect(byId('year'), YEARS.map(y => [y, `Year ${y}`]), 'Select year');
    labelSemesters();
}

/** Semester options show the real term ("Winter 2027") once the year and start year are known. */
export function labelSemesters() {
    const year = byId('year').value;
    const current = byId('semester').value;
    fillSelect(byId('semester'), SEMESTERS.map(s => {
        const term = year ? termOf(year, s) : null;
        return [s, term ? `${s} (${termName(term)})` : s];
    }), 'Select semester');
    if (current) byId('semester').value = current;
}

export function readCourseForm() {
    const value = id => byId(id).value.trim();
    return {
        code: compactCode(value('courseCode')),
        name: value('courseName'),
        prereqs: parsePrereqs(value('prerequisites')),
        credits: parseFloat(value('credits')),
        category: value('category'),
        grade: value('grade'),
        year: value('year'),
        semester: value('semester'),
        majorCGPA: byId('majorCGPA').checked,
        completed: byId('completed').checked,
    };
}

export const blankCourse = (overrides = {}) => ({
    code: '', name: '', prereqs: [], credits: 0.5, category: 'program', grade: 'N/A',
    year: '', semester: '', majorCGPA: true, completed: false, ...overrides,
});

export function writeCourseForm(course) {
    const values = {
        courseCode: course.code, courseName: course.name, prerequisites: course.prereqs.join(', '),
        credits: course.credits, category: course.category, grade: course.grade || 'N/A', year: course.year,
    };
    for (const [id, value] of Object.entries(values)) byId(id).value = value ?? '';
    labelSemesters();
    byId('semester').value = course.semester ?? '';
    byId('majorCGPA').checked = course.majorCGPA;
    byId('completed').checked = course.completed;
}

export function missingFields(course) {
    const missing = [];
    if (!course.code) missing.push('course code');
    if (!course.name) missing.push('name');
    if (!(course.credits > 0)) missing.push('credits');
    if (!course.year) missing.push('year');
    if (!course.semester) missing.push('semester');
    return missing;
}

/** Accepts files exported by this planner, including the pre-hub format. */
export function planFromFile(data) {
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
    };
}
