// Credit totals, progress bar and CGPA.
import { byId, el } from '../../shared/js/dom.js';
import { CATEGORIES, GRADE_POINTS } from './constants.js';

const fmt = n => n.toFixed(1);
const REQUIRED_KEY = { program: 'programCreditsRequired', breadth: 'breadthCreditsRequired', free: 'freeCreditsRequired' };

export function renderSummary(courses, requirements) {
    const completed = { total: 0, program: 0, breadth: 0, free: 0 };
    const planned = { total: 0, program: 0, breadth: 0, free: 0 };
    for (const course of courses) {
        const bucket = course.completed ? completed : planned;
        bucket.total += course.credits;
        if (course.category in bucket) bucket[course.category] += course.credits;
    }
    const required = requirements.totalCreditsRequired;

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
    const lines = [];
    const unplanned = required - done - planned;
    if (done >= required) {
        lines.push([`🎉 You have completed all `, b(fmt(required)), ' required credits.']);
        if (unplanned < 0) lines.push(['You also have ', b(fmt(-unplanned)), ' credits planned beyond the requirement.']);
    } else {
        lines.push(['You need ', b(`${fmt(required - done)} more completed credits`), ' to graduate.']);
        if (unplanned > 0) lines.push(['You still need to plan ', b(`${fmt(unplanned)} more credits`), '.']);
        else if (unplanned < 0) lines.push(['You have planned ', b(`${fmt(-unplanned)} credits`), ` more than the ${fmt(required)} required.`]);
        else lines.push(['All credits are planned. Focus on completing the remaining courses!']);
    }
    box.classList.toggle('warning', done < required);
    box.replaceChildren(...lines.flatMap((line, i) => (i ? [el('br'), ...line] : line)));
}

const b = text => el('b', {}, text);

function renderCgpa(courses) {
    let points = 0, credits = 0, majorPoints = 0, majorCredits = 0;
    for (const course of courses) {
        const gradePoint = GRADE_POINTS[course.grade];
        if (!course.completed || gradePoint === undefined) continue;
        points += gradePoint * course.credits;
        credits += course.credits;
        if (course.majorCGPA) {
            majorPoints += gradePoint * course.credits;
            majorCredits += course.credits;
        }
    }
    byId('cgpa').textContent = credits ? (points / credits).toFixed(2) : 'N/A';
    byId('majorCgpa').textContent = majorCredits ? (majorPoints / majorCredits).toFixed(2) : 'N/A';
}
