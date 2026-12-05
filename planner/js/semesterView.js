// Semester view: a card per course, dragged between semesters. Each semester
// shows its real term (once the start year is set) and links to the scheduler.
import { el } from '../../shared/js/dom.js';
import { spacedCode } from '../../shared/js/data.js';
import { CATEGORIES, DEFAULT_COLOR, SEMESTERS } from '../../shared/js/constants.js';
import { placementProblems } from './validation.js';

let draggedCode = null;

/**
 * handlers: {onOpen(code), onMove(code, year, semester), onInvalidMove(code, year, semester, problems),
 *            onAdd(year, semester), termInfo(year, semester, courses) -> {label, now, action}|null}
 *   action: {href, text, title} link shown in the semester's footer
 */
export function renderSemesters(container, courses, handlers) {
    if (courses.length === 0) {
        container.replaceChildren(el('div', { class: 'empty-state' },
            el('p', {}, el('b', {}, 'Your plan is empty.')),
            el('p', {}, 'Add the courses you have taken and the ones you plan to take, semester by semester.'),
            el('p', {}, el('button', { class: 'btn btn-primary', onclick: () => handlers.onAdd('1', 'Fall') }, '+ Add your first course'),
                ' or ', el('button', { class: 'btn', onclick: handlers.onSample }, 'Load the sample plan')),
        ));
        return;
    }
    // Every year up to the last one used (plus one), so there's always room to plan ahead.
    const lastYear = Math.min(6, Math.max(...courses.map(c => parseInt(c.year, 10))) + 1);
    const years = Array.from({ length: lastYear }, (_, i) => String(i + 1));

    container.replaceChildren(...years.map(year => {
        const inYear = courses.filter(c => c.year === year);
        const credits = inYear.reduce((n, c) => n + c.credits, 0);
        return el('div', { class: 'year-group' },
            el('h3', { class: 'year-title' }, `Year ${year}`, credits ? el('span', { class: 'year-credits' }, `${credits.toFixed(1)} credits`) : null),
            el('div', { class: 'semester-row' }, SEMESTERS.map(semester => {
                const here = inYear.filter(c => c.semester === semester).sort((a, b) => a.code.localeCompare(b.code));
                return semesterColumn(year, semester, here, courses, handlers);
            })),
        );
    }));
}

function semesterColumn(year, semester, here, allCourses, handlers) {
    const info = handlers.termInfo(year, semester, here);
    const credits = here.reduce((n, c) => n + c.credits, 0);
    const column = el('div', { class: `semester${info?.now ? ' now' : ''}`, dataset: { year, semester } },
        el('div', { class: 'semester-header' },
            el('h4', { class: 'semester-title', title: `Year ${year} ${semester}` }, info?.label ?? semester),
            info?.now ? el('span', { class: 'now-badge' }, 'Next up') : credits ? el('span', { class: 'small muted' }, `${credits.toFixed(1)} cr`) : null,
        ),
        here.map(course => courseCard(course, handlers)),
        el('div', { class: 'semester-footer' },
            el('button', { class: 'add-here', title: `Add a course to ${semester} Year ${year}`, onclick: () => handlers.onAdd(year, semester) }, '+ Add'),
            info?.action && el('a', { class: 'schedule-link', href: info.action.href, title: info.action.title }, info.action.text),
        ),
    );

    const problemsFor = () => {
        const course = allCourses.find(c => c.code === draggedCode);
        return course ? placementProblems(allCourses, { ...course, year, semester }) : [];
    };
    column.addEventListener('dragover', event => {
        if (!draggedCode) return;
        event.preventDefault();
        const valid = problemsFor().length === 0;
        column.classList.toggle('drag-over', valid);
        column.classList.toggle('drag-invalid', !valid);
    });
    column.addEventListener('dragleave', event => {
        if (!column.contains(event.relatedTarget)) column.classList.remove('drag-over', 'drag-invalid');
    });
    column.addEventListener('drop', event => {
        event.preventDefault();
        column.classList.remove('drag-over', 'drag-invalid');
        const code = draggedCode;
        if (!code) return;
        const problems = problemsFor();
        if (problems.length) handlers.onInvalidMove(code, year, semester, problems);
        else handlers.onMove(code, year, semester);
    });
    return column;
}

function courseCard(course, handlers) {
    const category = CATEGORIES[course.category];
    const color = category?.color ?? DEFAULT_COLOR;
    const section = handlers.sectionOf?.(course);
    const card = el('div', {
        class: `course-card${course.completed ? ' completed' : ''}`,
        style: `--card-color:${color}`,
        draggable: 'true',
        onclick: () => handlers.onOpen(course.code),
        ondragstart: event => {
            draggedCode = course.code;
            event.dataTransfer.setData('text/plain', course.code);
            event.dataTransfer.effectAllowed = 'move';
            card.classList.add('dragging');
        },
        ondragend: () => {
            draggedCode = null;
            card.classList.remove('dragging');
            document.querySelectorAll('.semester').forEach(s => s.classList.remove('drag-over', 'drag-invalid'));
        },
    },
        el('span', { class: 'code' }, el('span', { dataset: { course: spacedCode(course.code) } }, course.code), section ? el('span', { class: 'section-tag', title: 'Section from your saved timetable' }, section) : null),
        el('span', { class: 'name' }, course.name || 'No name'),
        el('div', { class: 'meta' },
            el('span', {}, `${course.credits} cr${course.grade && course.grade !== 'N/A' ? ` · ${course.grade}` : ''}`),
            el('span', { class: 'badge', style: `color:${color}` }, category?.label ?? course.category),
        ),
        course.completed && el('span', { class: 'done', title: 'Completed' }, '✔'),
    );
    return card;
}
