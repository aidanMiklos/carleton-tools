// The "My degree" box: credit totals, progress bar, CGPA.
import { byId, el } from '../../shared/js/dom.js';
import { CATEGORIES, GRADE_POINTS } from '../../shared/js/constants.js';
import { termName, termOf } from '../../shared/js/plan.js';

const fmt = n => n.toFixed(1);
const REQUIRED_KEY = { program: 'programCreditsRequired', breadth: 'breadthCreditsRequired', free: 'freeCreditsRequired' };

/** degree: the chosen degree (or null); evaluation: evaluate(degree, courses) (or null). */
export function renderSummary(plan, degree, evaluation) {
    const { courses, requirements, startYear } = plan;
    const completed = { total: 0, program: 0, breadth: 0, free: 0 };
    const planned = { total: 0, program: 0, breadth: 0, free: 0 };
    for (const course of courses) {
        const bucket = course.completed ? completed : planned;
        bucket.total += course.credits;
        if (course.category in bucket) bucket[course.category] += course.credits;
    }
    const required = degree?.credits ?? requirements.totalCreditsRequired;

    byId('degreeTitle').textContent = degree ? degree.name : 'My degree';
    const started = startYear ? `Started ${termName(termOf('1', 'Fall'))}` : null;
    byId('degreeLine').replaceChildren(...(degree
        ? [el('b', {}, degree.program), started ? ` · ${started}` : '',
            evaluation ? ` · requirements ${Math.round((evaluation.done / evaluation.required) * 100)}% met` : '']
        : [el('a', { href: '#', onclick: e => { e.preventDefault(); byId('settingsButton').click(); } }, 'Choose your degree and start year'),
            ' to see real term names and your degree requirements.']));

    byId('completedCredits').textContent = fmt(completed.total);
    byId('plannedCredits').textContent = fmt(planned.total);
    byId('requiredCredits').textContent = fmt(required);

    const completedPct = required > 0 ? Math.min(100, (completed.total / required) * 100) : 0;
    const plannedPct = required > 0 ? Math.min(100 - completedPct, (planned.total / required) * 100) : 0;
    byId('completedBar').style.width = `${completedPct}%`;
    byId('plannedBar').style.width = `${plannedPct}%`;
    byId('creditsProgress').setAttribute('aria-valuenow', String(Math.round(completedPct)));

    byId('creditsTable').tBodies[0].replaceChildren(...Object.entries(CATEGORIES).map(([key, category]) => el('tr', {},
        el('td', {}, category.longLabel),
        el('td', {}, fmt(completed[key])),
        el('td', {}, fmt(planned[key])),
        el('td', {}, fmt(requirements[REQUIRED_KEY[key]])),
    )));

    renderMessage(completed.total, planned.total, required);
    renderCgpa(courses);
}

function renderMessage(done, planned, required) {
    const box = byId('creditsMessage');
    const unplanned = required - done - planned;
    let line;
    if (done >= required) line = ['🎉 You have completed all ', b(fmt(required)), ' required credits.'];
    else if (unplanned > 0) line = ['Still to plan: ', b(`${fmt(unplanned)} credits`), '.'];
    else if (unplanned < 0) line = ['You have planned ', b(`${fmt(-unplanned)} credits`), ` more than the ${fmt(required)} required.`];
    else line = ['Every credit is planned. Now finish them!'];
    box.classList.toggle('done', done >= required);
    box.replaceChildren(...line);
}

const b = text => el('b', {}, text);

export function cgpaOf(courses, majorOnly = false) {
    let points = 0, credits = 0;
    for (const course of courses) {
        const gradePoint = GRADE_POINTS[course.grade];
        if (!course.completed || gradePoint === undefined || (majorOnly && !course.majorCGPA)) continue;
        points += gradePoint * course.credits;
        credits += course.credits;
    }
    return credits ? (points / credits).toFixed(2) : 'N/A';
}

function renderCgpa(courses) {
    byId('cgpa').textContent = cgpaOf(courses);
    byId('majorCgpa').textContent = cgpaOf(courses, true);
}
