// The course dialog's form, and importing plan files.
import { byId } from '../../shared/js/dom.js';
import { compactCode } from '../../shared/js/data.js';
import { CATEGORIES, GRADES, SEMESTERS, YEARS } from '../../shared/js/constants.js';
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

export { planFromFile } from '../../shared/js/planFile.js';
