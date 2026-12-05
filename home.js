// Home: a two-question setup on the first visit, a dashboard of the plan after that.
import { renderNav } from './shared/js/nav.js';
import { byId, el, toast } from './shared/js/dom.js';
import { attachAutocomplete } from './shared/js/autocomplete.js';
import { getTerms, getCourse, spacedCode } from './shared/js/data.js';
import { getDegree, getDegreeIndex, searchDegrees, evaluate } from './shared/js/degrees.js';
import * as Plan from './shared/js/plan.js';
import { cgpaOf } from './planner/js/summary.js';
import { courseLink } from './shared/js/courseTips.js';

const fmt = n => n.toFixed(1);
const DAYS = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };

// ---------- first visit ----------

function setup() {
    byId('welcome').hidden = false;
    const now = new Date();
    const likely = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
    byId('setupYear').replaceChildren(...Array.from({ length: 10 }, (_, i) => likely + 1 - i)
        .map(y => el('option', { value: y, selected: y === likely }, `Fall ${y}`)));

    let chosen = null;
    attachAutocomplete(byId('setupDegree'), async query =>
        (await searchDegrees(query)).map(d => ({ value: d.id, label: d.name, hint: d.program })),
    { delay: 120, onPick: async id => {
        chosen = (await getDegreeIndex()).find(d => d.id === id) ?? null;
        byId('setupDegree').value = '';
        byId('setupDegreeChosen').replaceChildren('✔ ', el('b', {}, chosen.name), ` (${chosen.program})`);
    } });
    getDegreeIndex().then(index => {
        if (!index.length) byId('setupDegree').closest('.label').hidden = true;
    });

    byId('setupForm').addEventListener('submit', event => {
        event.preventDefault();
        Plan.update(plan => {
            plan.startYear = parseInt(byId('setupYear').value, 10);
            plan.degreeId = chosen?.id ?? null;
            if (chosen?.credits) plan.requirements.totalCreditsRequired = chosen.credits;
        });
        location.href = `planner/${chosen ? '#requirements' : '#add'}`;
    });
}

// ---------- dashboard ----------

async function degreeBox(plan) {
    const degree = await getDegree(plan.degreeId);
    const evaluation = degree ? evaluate(degree, plan.courses) : null;
    const done = plan.courses.filter(c => c.completed).reduce((n, c) => n + c.credits, 0);
    const planned = plan.courses.filter(c => !c.completed).reduce((n, c) => n + c.credits, 0);
    const required = degree?.credits ?? plan.requirements.totalCreditsRequired;
    const pct = n => (required ? Math.min(100, (n / required) * 100) : 0);

    byId('degreeName').textContent = degree?.name ?? 'My degree';
    byId('degreeBody').replaceChildren(
        el('p', { class: 'degree-sub' },
            degree ? el('b', {}, degree.program) : el('a', { href: 'planner/#settings' }, 'Choose your degree'),
            plan.startYear ? ` · started Fall ${plan.startYear}` : ''),
        el('div', { class: 'progress', title: `${fmt(done)} of ${fmt(required)} credits completed` },
            el('div', { class: 'progress-bar completed', style: `width:${pct(done)}%` }),
            el('div', { class: 'progress-bar planned', style: `width:${Math.min(100 - pct(done), pct(planned))}%` })),
        el('div', { class: 'stats' },
            stat(`${fmt(done)}/${fmt(required)}`, 'Credits done'),
            stat(fmt(planned), 'Planned'),
            stat(cgpaOf(plan.courses), 'CGPA'),
            evaluation ? stat(`${Math.round((evaluation.done / evaluation.required) * 100)}%`, 'Requirements met')
                : stat(cgpaOf(plan.courses, true), 'Major CGPA')),
        el('div', { class: 'actions' },
            el('a', { class: 'btn', href: 'planner/' }, '📅 Semesters'),
            el('a', { class: 'btn', href: 'planner/#requirements' }, '✔ Degree requirements'),
            el('a', { class: 'btn', href: 'planner/#add' }, '+ Add a course')),
    );
    byId('degreeBox').hidden = false;
}

const stat = (value, label) => el('div', { class: 'stat' }, el('b', {}, value), el('span', {}, label));

/** The term worth showing: the first upcoming term with timetable data that has planned courses. */
function pickTerm(plan, terms) {
    const current = Plan.currentTermCode();
    const upcoming = terms.map(t => t.code).filter(code => code >= current).sort();
    return upcoming.find(code => Plan.coursesInTerm(code).some(c => !c.completed)) ?? upcoming.at(-1) ?? terms[0]?.code;
}

async function termBox(plan, terms) {
    const term = pickTerm(plan, terms);
    if (!term) return;
    const name = Plan.termName(term);
    byId('termTitle').textContent = term === Plan.currentTermCode() ? `This term: ${name}` : `Next term: ${name}`;
    byId('termBox').hidden = false;
    const body = byId('termBody');

    if (!plan.startYear) {
        body.replaceChildren(el('p', {}, el('a', { href: 'planner/#settings' }, 'Set the year you started'),
            ` and the courses you plan for ${name} show up here, with their timetable.`));
        return;
    }
    const todo = Plan.coursesInTerm(term).filter(c => !c.completed);
    const timetable = Plan.getTimetable(term);
    if (!todo.length && !timetable) {
        body.replaceChildren(el('p', {}, `Nothing planned for ${name} yet. `),
            el('div', { class: 'actions' }, el('a', { class: 'btn btn-primary', href: 'planner/#add' }, '+ Plan a course'),
                el('a', { class: 'btn', href: `scheduler/?term=${term}` }, '📅 Browse the timetable')));
        return;
    }
    const courseList = el('ul', { class: 'term-courses' }, todo.map(c => el('li', {}, courseLink(c.code), ' ', el('small', {}, c.name))));
    if (!timetable) {
        body.replaceChildren(courseList, el('p', { class: 'small muted' }, 'No timetable saved for this term yet.'),
            el('div', { class: 'actions' }, el('a', { class: 'btn btn-primary', href: `scheduler/?term=${term}&courses=${todo.map(c => c.code).join(',')}` }, '📅 Build my timetable »')));
        return;
    }
    const sections = (await Promise.all(timetable.sections.map(async s => {
        const course = await getCourse(term, s.code);
        return course?.sections.find(x => x.crn === s.crn) && { ...course.sections.find(x => x.crn === s.crn), code: s.code };
    }))).filter(Boolean);
    const byDay = new Map();
    for (const section of sections) {
        for (const m of section.meetings) {
            if (!byDay.has(m.day)) byDay.set(m.day, []);
            byDay.get(m.day).push({ ...m, code: section.code, label: `${section.code} ${section.section}` });
        }
    }
    const rows = Object.keys(DAYS).filter(d => byDay.has(d)).map(day => el('tr', {},
        el('th', {}, day),
        el('td', {}, byDay.get(day).sort((a, b) => a.start.localeCompare(b.start))
            .map(m => el('span', { class: 'slot' }, el('b', { dataset: { course: m.code } }, m.label), ` ${m.start}–${m.end}`)))));
    const crns = [...new Set(timetable.sections.map(s => s.crn))];
    body.replaceChildren(courseList,
        rows.length ? el('table', { class: 'week' }, el('tbody', {}, rows)) : el('p', { class: 'muted' }, 'No scheduled meeting times.'),
        el('p', { class: 'crns' }, 'CRNs: ', crns.join(', ')),
        el('div', { class: 'actions' },
            el('button', { class: 'btn btn-primary', onclick: () => copy(crns.join(', ')) }, '📋 Copy CRNs for registration'),
            el('a', { class: 'btn', href: `scheduler/?term=${term}` }, 'Change timetable')));
}

async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('CRNs copied. Paste them into Carleton Central.'); }
    catch { prompt('Copy these CRNs:', text); }
}

async function dataBox(terms) {
    const degrees = await getDegreeIndex();
    byId('dataBox').replaceChildren(
        ...terms.map(t => el('p', {}, el('b', {}, t.name), el('span', { class: 'muted small' },
            ` ${t.subjects.reduce((n, s) => n + s.courses, 0)} courses, updated ${new Date(t.updated).toLocaleDateString()}`))),
        el('p', {}, el('b', {}, `${degrees.length || 'No'} degrees`), el('span', { class: 'muted small' }, ' from the undergraduate calendar')),
        ...(terms.length ? [] : [el('p', { class: 'muted' }, 'No timetable data yet.')]),
    );
}

async function init() {
    renderNav('home');
    const terms = await getTerms();
    dataBox(terms);
    if (Plan.isEmpty()) return setup();
    const plan = Plan.getPlan();
    await Promise.all([degreeBox(plan), termBox(plan, terms)]);
}

init();
