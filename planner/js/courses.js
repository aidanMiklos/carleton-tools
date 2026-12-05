// Reading/writing the course forms, and importing plan files.
import { byId } from '../../shared/js/dom.js';
import { compactCode } from '../../shared/js/data.js';
import { CATEGORIES, DEFAULT_REQUIREMENTS, GRADES, SEMESTERS, YEARS } from './constants.js';

const FIELDS = ['courseCode', 'courseName', 'prerequisites', 'credits', 'category', 'grade', 'year', 'semester', 'majorCGPA', 'completed'];

// The add form uses plain ids (courseCode); the modal prefixes them (modalCourseCode).
const field = (prefix, name) => byId(prefix ? prefix + name[0].toUpperCase() + name.slice(1) : name);

export const parsePrereqs = text => [...new Set(text.split(',').map(compactCode).filter(Boolean))];

function fillSelect(select, options, placeholder) {
    select.replaceChildren(
        ...(placeholder ? [new Option(placeholder, '', true, true)] : []),
        ...options.map(([value, label]) => new Option(label, value)),
    );
    if (placeholder) select.options[0].disabled = true;
}

export function populateSelects() {
    for (const prefix of ['', 'modal']) {
        fillSelect(field(prefix, 'category'), Object.entries(CATEGORIES).map(([key, c]) => [key, c.longLabel]));
        fillSelect(field(prefix, 'grade'), GRADES.map(g => [g, g]), 'Select Grade');
        fillSelect(field(prefix, 'year'), YEARS.map(y => [y, `Year ${y}`]), 'Select Year');
        fillSelect(field(prefix, 'semester'), SEMESTERS.map(s => [s, s]), 'Select Semester');
    }
}

export function readCourseForm(prefix = '') {
    const value = name => field(prefix, name).value.trim();
    return {
        code: compactCode(value('courseCode')),
        name: value('courseName'),
        prereqs: parsePrereqs(value('prerequisites')),
        credits: parseFloat(value('credits')),
        category: value('category'),
        grade: value('grade'),
        year: value('year'),
        semester: value('semester'),
        majorCGPA: field(prefix, 'majorCGPA').checked,
        completed: field(prefix, 'completed').checked,
    };
}

export function writeCourseForm(prefix, course) {
    const values = {
        courseCode: course.code, courseName: course.name, prerequisites: course.prereqs.join(', '),
        credits: course.credits, category: course.category, grade: course.grade,
        year: course.year, semester: course.semester,
    };
    for (const [name, value] of Object.entries(values)) field(prefix, name).value = value ?? '';
    field(prefix, 'majorCGPA').checked = course.majorCGPA;
    field(prefix, 'completed').checked = course.completed;
}

export function resetAddForm() {
    writeCourseForm('', {
        code: '', name: '', prereqs: [], credits: 0.5, category: 'program', grade: '',
        year: '', semester: '', majorCGPA: true, completed: false,
    });
}

export function missingFields(course) {
    const missing = [];
    if (!course.code) missing.push('Course Code');
    if (!course.name) missing.push('Name');
    if (!(course.credits > 0)) missing.push('Credits');
    if (!course.year) missing.push('Year');
    if (!course.semester) missing.push('Semester');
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
            grade: GRADES.includes(raw.grade) ? raw.grade : '',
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
    return { courses, requirements, startYear: startYear > 1900 ? startYear : null };
}
