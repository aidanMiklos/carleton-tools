// Semester view: a card per course, dragged between semesters.
import { el } from '../../shared/js/dom.js';
import { CATEGORIES, DEFAULT_COLOR, SEMESTERS } from './constants.js';
import { placementProblems } from './validation.js';

let draggedCode = null;

/**
 * @param {HTMLElement} container
 * @param {object[]} courses
 * @param {{onOpen: (code) => void, onMove: (code, year, semester) => void,
 *          onInvalidMove: (code, year, semester, problems) => void,
 *          scheduleLink: (year, semester, courses) => string|null}} handlers
 */
export function renderSemesters(container, courses, handlers) {
    if (courses.length === 0) {
        container.replaceChildren(el('p', { class: 'empty-state' }, 'No courses yet. Add some above, or load the sample plan.'));
        return;
    }
    // Show every year up to the last one used, so empty years are drop targets too.
    const lastYear = Math.max(...courses.map(c => parseInt(c.year, 10)));
    const years = Array.from({ length: lastYear }, (_, i) => String(i + 1));

    container.replaceChildren(...years.map(year => el('div', { class: 'year-group' },
        el('h3', { class: 'year-title' }, `Year ${year}`),
        el('div', { class: 'semester-row' }, SEMESTERS.map(semester => {
            const here = courses
                .filter(c => c.year === year && c.semester === semester)
                .sort((a, b) => a.code.localeCompare(b.code));
            return semesterColumn(year, semester, here, courses, handlers);
        })),
    )));
}

function semesterColumn(year, semester, here, allCourses, handlers) {
    const href = handlers.scheduleLink(year, semester, here);
    const column = el('div', { class: 'semester', dataset: { year, semester } },
        el('div', { class: 'semester-header' },
            el('h4', { class: 'semester-title' }, semester),
            href && el('a', { class: 'schedule-link', href, title: 'Open these courses in the timetable scheduler' }, 'Schedule this term →'),
        ),
        here.map(course => courseCard(course, handlers)),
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
    const card = el('div', {
        class: 'course-card',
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
        el('span', { class: 'code' }, course.code),
        el('span', { class: 'name' }, course.name || 'No name'),
        el('div', { class: 'meta' },
            el('span', {}, `${course.credits} Cr${course.grade && course.grade !== 'N/A' ? ` · ${course.grade}` : ''}`),
            el('span', { class: 'badge', style: `color:${color}` }, category?.label ?? course.category),
        ),
        course.completed && el('span', { class: 'done', title: 'Completed' }, '✔'),
    );
    return card;
}
