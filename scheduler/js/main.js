import { renderNav } from '../../shared/js/nav.js';
import { byId, el, toast } from '../../shared/js/dom.js';
import { attachAutocomplete } from '../../shared/js/autocomplete.js';
import { load, downloadJson, readJsonFile } from '../../shared/js/storage.js';
import { getTerms, getTermIndex, getCourse, spacedCode, compactCode, termCodeFor } from '../../shared/js/data.js';
import { state, persist, resetForTerm, exportable, importSettings } from './state.js';
import { findSchedules, isOnline, isFull, DAYS } from './solver.js';
import { initCalendar, renderCalendar, PALETTE } from './calendar.js';

let terms = [];
let shownCode = null;     // course in the details panel
let results = [];         // [{sections, score}]
let activeResult = -1;
const courseCache = new Map();

// ---------- data ----------

async function loadCourse(code) {
    const key = `${state.term}|${spacedCode(code)}`;
    if (!courseCache.has(key)) {
        const course = await getCourse(state.term, code);
        course?.sections.forEach(section => { section.code = course.code; });
        courseCache.set(key, course);
    }
    return courseCache.get(key);
}

async function lockedSections() {
    const sections = await Promise.all(state.locked.map(async ({ crn, code }) =>
        (await loadCourse(code))?.sections.find(s => s.crn === crn)));
    return sections.filter(Boolean);
}

const termName = code => terms.find(t => t.code === code)?.name ?? code;
const allCodes = () => [...new Set([...state.courses.map(c => c.code), ...state.locked.map(l => l.code)])];
const colorOf = code => PALETTE[Math.max(0, allCodes().indexOf(code)) % PALETTE.length];
const professorsOf = course => [...new Set(course.sections
    .filter(s => /^[A-Z]+$/.test(s.section) && s.instructor && s.instructor !== 'TBA')
    .map(s => s.instructor))].sort();
const meetingText = s => (s.meetings.length ? s.meetings.map(m => `${m.day} ${m.start}-${m.end}`).join(', ') : 'No set time');

// ---------- course list / locked sections ----------

async function addCourse(code, { quiet = false } = {}) {
    const course = await loadCourse(code);
    if (!course) {
        if (!quiet) toast(`${spacedCode(code)} isn't offered in ${termName(state.term)}`);
        return false;
    }
    if (!state.courses.some(c => c.code === course.code)) {
        state.courses.push({ code: course.code, title: course.title, professor: null });
        persist();
    }
    return true;
}

function removeCourse(code) {
    state.courses = state.courses.filter(c => c.code !== code);
    persist();
    settingsChanged();
}

function toggleLock(section) {
    const index = state.locked.findIndex(l => l.crn === section.crn);
    if (index >= 0) state.locked.splice(index, 1);
    else state.locked.push({ crn: section.crn, code: section.code });
    persist();
    settingsChanged();
}

async function renderCourseList() {
    const items = await Promise.all(state.courses.map(async entry => {
        const course = await loadCourse(entry.code);
        const professors = course ? professorsOf(course) : [];
        let picker = null;
        if (state.options.preferProfessor && professors.length > 1) {
            picker = el('select', {
                'aria-label': `Professor for ${entry.code}`,
                onchange: event => { entry.professor = event.target.value || null; persist(); settingsChanged(); },
            }, el('option', { value: '' }, 'Any professor'), professors.map(p => el('option', { value: p, selected: p === entry.professor }, p)));
        }
        return el('li', {},
            el('span', { class: 'swatch', style: `background:${colorOf(entry.code)}` }),
            el('span', { class: 'label', title: entry.title }, `${entry.code} · ${entry.title}`),
            picker,
            el('button', { class: 'remove', title: 'Remove', 'aria-label': `Remove ${entry.code}`, onclick: () => removeCourse(entry.code) }, '×'),
        );
    }));
    byId('courseList').replaceChildren(...(items.length ? items : [el('li', { class: 'empty' }, 'None yet. Search for a course and add it.')]));

    const locked = await lockedSections();
    byId('lockedList').replaceChildren(...(locked.length ? locked.map(section => el('li', {},
        el('span', { class: 'swatch', style: `background:${colorOf(section.code)}` }),
        el('span', { class: 'label' }, `${section.code} ${section.section} · CRN ${section.crn}`),
        el('button', { class: 'remove', title: 'Unlock', 'aria-label': `Unlock ${section.code} ${section.section}`, onclick: () => toggleLock(section) }, '×'),
    )) : [el('li', { class: 'empty' }, state.options.manual ? 'None. Lock sections from the course details.' : 'Turn on "Pick sections manually" to lock sections.')]));
}

// ---------- course details ----------

async function renderDetails() {
    const box = byId('courseDetails');
    if (!shownCode) {
        box.replaceChildren(el('p', { class: 'muted' }, 'Search for a course to see its sections.'));
        return;
    }
    const course = await loadCourse(shownCode);
    if (!course) {
        box.replaceChildren(el('p', { class: 'muted' }, `${shownCode} isn't offered in ${termName(state.term)}.`));
        return;
    }
    const added = state.courses.find(c => c.code === course.code);
    const header = [
        el('h3', { class: 'course-head' }, `${course.code} · ${course.title}`),
        el('p', { class: 'course-sub' }, `${course.credits} credit${course.prereqs ? ` · Prerequisites: ${course.prereqs}` : ''}`),
    ];

    if (state.options.manual) {
        const lockedCrns = new Set(state.locked.map(l => l.crn));
        box.replaceChildren(...header, ...course.sections.map(section => {
            const locked = lockedCrns.has(section.crn);
            const alsoRegister = section.alsoRegister.map(group => group.join(' or ')).join(', and ');
            return el('div', { class: `section-card ${/^[A-Z]+$/.test(section.section) ? 'primary' : 'secondary'}` },
                el('div', { class: 'title' }, `Section ${section.section} · CRN ${section.crn}`,
                    isOnline(section) && el('span', { class: 'tag online' }, 'Online'),
                    isFull(section) && el('span', { class: 'tag full' }, 'Full'),
                    locked && el('span', { class: 'tag locked' }, 'Locked')),
                el('p', {}, `${meetingText(section)} · ${section.instructor}`),
                el('p', {}, section.status, alsoRegister && ` · Also register in ${alsoRegister}`),
                el('button', { class: 'btn', onclick: () => { toggleLock(section); } }, locked ? 'Unlock' : 'Lock this section'),
            );
        }));
        return;
    }

    const professors = professorsOf(course);
    const picker = state.options.preferProfessor && professors.length > 1
        ? el('select', { id: 'detailProfessor', 'aria-label': 'Preferred professor' },
            el('option', { value: '' }, 'Any professor'),
            professors.map(p => el('option', { value: p, selected: p === added?.professor }, p)))
        : null;
    const primaries = course.sections.filter(s => /^[A-Z]+$/.test(s.section));
    box.replaceChildren(...header,
        el('p', { class: 'muted small' }, `${primaries.length || course.sections.length} section(s): `,
            (primaries.length ? primaries : course.sections).map(s => `${s.section} (${meetingText(s)})`).join('; ')),
        el('div', { class: 'row', style: 'margin-top:0.75rem' }, picker,
            el('button', {
                class: 'btn btn-primary',
                onclick: async () => {
                    await addCourse(course.code);
                    const entry = state.courses.find(c => c.code === course.code);
                    if (entry && picker) { entry.professor = picker.value || null; persist(); }
                    toast(added ? `Updated ${course.code}` : `Added ${course.code}`);
                    settingsChanged();
                },
            }, added ? (picker ? 'Update professor' : 'Added ✓') : 'Add to schedule')),
    );
}

// ---------- results ----------

function settingsChanged() {
    results = [];
    activeResult = -1;
    byId('resultsList').replaceChildren(el('li', { class: 'message' }, 'Press "Find Schedules" to build timetables.'));
    byId('copyCrnsButton').disabled = true;
    refresh();
}

function refresh() {
    renderCourseList();
    renderDetails();
    drawCalendar();
}

async function drawCalendar() {
    const locked = await lockedSections();
    const shown = activeResult >= 0 ? results[activeResult].sections : locked;
    const sections = [...new Map([...locked, ...shown].map(s => [s.crn, s])).values()];
    renderCalendar(byId('calendarGrid'), byId('unscheduledList'), sections, new Set(state.locked.map(l => l.crn)), colorOf);
}

const hoursText = minutes => `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}`;

async function find() {
    const list = byId('resultsList');
    if (!state.courses.length && !state.locked.length) {
        list.replaceChildren(el('li', { class: 'message' }, 'Add some courses first.'));
        return;
    }
    list.replaceChildren(el('li', { class: 'message' }, 'Searching…'));
    const courses = (await Promise.all(state.courses.map(c => loadCourse(c.code)))).filter(Boolean);
    const professors = Object.fromEntries(state.courses.filter(c => c.professor).map(c => [c.code, c.professor]));
    const outcome = findSchedules(courses, {
        lockedSections: await lockedSections(),
        professors,
        timePrefs: state.timePrefs,
        excludeOnline: state.options.excludeOnline,
        excludeFull: state.options.excludeFull,
    });
    results = outcome.schedules;
    activeResult = results.length ? 0 : -1;
    byId('copyCrnsButton').disabled = !results.length;

    if (outcome.unschedulable.length) {
        list.replaceChildren(el('li', { class: 'message' },
            `No usable sections for ${outcome.unschedulable.join(', ')} with these settings (time limits, online/full filters, professor or locked sections).`));
    } else if (!results.length) {
        list.replaceChildren(el('li', { class: 'message' }, 'Every combination has a time conflict. Try loosening your time preferences or unlocking sections.'));
    } else {
        list.replaceChildren(...results.map((result, i) => el('li', {
            class: i === activeResult ? 'active' : null,
            onclick: event => {
                activeResult = i;
                list.querySelectorAll('li').forEach(li => li.classList.toggle('active', li === event.currentTarget));
                drawCalendar();
            },
        },
            `Schedule ${i + 1}: ${result.score.days} day${result.score.days === 1 ? '' : 's'} on campus, ${hoursText(result.score.gaps)} of gaps`,
            el('small', {}, result.sections.map(s => `${s.code} ${s.section}`).join(', ')),
        )));
        if (outcome.truncated) list.append(el('li', { class: 'message' }, 'Showing the best of the first 5,000 timetables found.'));
    }
    drawCalendar();
}

async function copyCrns() {
    const crns = [...new Set(results[activeResult]?.sections.map(s => s.crn) ?? [])];
    try {
        await navigator.clipboard.writeText(crns.join(', '));
        toast(`Copied ${crns.length} CRNs for Carleton Central registration`);
    } catch {
        prompt('Copy these CRNs:', crns.join(', '));
    }
}

// ---------- settings panels ----------

function renderOptions() {
    const map = { optPreferProfessor: 'preferProfessor', optManual: 'manual', optExcludeOnline: 'excludeOnline', optExcludeFull: 'excludeFull' };
    for (const [id, key] of Object.entries(map)) {
        const box = byId(id);
        box.checked = state.options[key];
        box.onchange = () => { state.options[key] = box.checked; persist(); settingsChanged(); };
    }
}

function renderPrefs() {
    const names = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday' };
    byId('prefsBody').replaceChildren(...DAYS.map(day => {
        const pref = state.timePrefs[day];
        const change = () => { persist(); row.classList.toggle('disabled', !pref.enabled); settingsChanged(); };
        const row = el('tr', { class: pref.enabled ? null : 'disabled' },
            el('td', {}, names[day]),
            el('td', {}, el('input', { type: 'checkbox', checked: pref.enabled, 'aria-label': `Classes on ${names[day]}`, onchange: e => { pref.enabled = e.target.checked; change(); } })),
            el('td', {}, el('input', { type: 'time', value: pref.earliest, 'aria-label': `${names[day]} earliest`, onchange: e => { pref.earliest = e.target.value; change(); } })),
            el('td', {}, el('input', { type: 'time', value: pref.latest, 'aria-label': `${names[day]} latest`, onchange: e => { pref.latest = e.target.value; change(); } })),
        );
        return row;
    }));
}

function renderTermSelect() {
    const select = byId('termSelect');
    select.replaceChildren(...terms.map(t => el('option', { value: t.code, selected: t.code === state.term }, t.name)));
    byId('termLabel').textContent = termName(state.term);
    const term = terms.find(t => t.code === state.term);
    byId('dataAge').textContent = term?.updated
        ? `From Carleton Central, updated ${new Date(term.updated).toLocaleDateString()}. Always confirm in Carleton Central before registering.`
        : '';
}

function changeTerm(code) {
    if (code === state.term) return;
    if ((state.courses.length || state.locked.length)
        && !confirm('Switching terms clears your course list and locked sections. Continue?')) {
        byId('termSelect').value = state.term;
        return;
    }
    resetForTerm(code);
    shownCode = null;
    renderTermSelect();
    settingsChanged();
}

// ---------- planner import (same site, so the plan is in localStorage) ----------

function openPlannerImport() {
    const plan = load('planner:v1', null);
    const todo = (plan?.courses ?? []).filter(c => !c.completed);
    const box = byId('plannerCourses');
    if (!todo.length) {
        box.replaceChildren(el('p', {}, 'Your degree plan has no unfinished courses. Add some in the ',
            el('a', { href: '../planner/' }, 'Degree Planner'), ' first.'));
    } else {
        const groups = new Map();
        for (const course of todo) {
            const label = `Year ${course.year} ${course.semester}`;
            if (!groups.has(label)) groups.set(label, []);
            groups.get(label).push(course);
        }
        box.replaceChildren(...[...groups].flatMap(([label, courses]) => [
            el('h4', {}, label),
            ...courses.map(course => el('label', {},
                el('input', {
                    type: 'checkbox', value: course.code,
                    checked: termCodeFor(plan.startYear, course.year, course.semester) === state.term,
                }),
                `${spacedCode(course.code)} · ${course.name}`)),
        ]));
    }
    byId('plannerModal').hidden = false;
}

async function confirmPlannerImport() {
    const codes = [...byId('plannerCourses').querySelectorAll('input:checked')].map(i => i.value);
    byId('plannerModal').hidden = true;
    await addCodes(codes);
}

async function addCodes(codes) {
    const missing = [];
    for (const code of codes) if (!(await addCourse(code, { quiet: true }))) missing.push(spacedCode(code));
    settingsChanged();
    const added = codes.length - missing.length;
    toast(`Added ${added} course${added === 1 ? '' : 's'}` + (missing.length ? `; not offered in ${termName(state.term)}: ${missing.join(', ')}` : ''));
}

// ---------- setup ----------

async function init() {
    renderNav('scheduler');
    initCalendar(document.querySelector('.calendar-head'), byId('timeLabels'), byId('calendarGrid'));

    terms = await getTerms();
    if (!terms.length) {
        byId('courseDetails').replaceChildren(el('p', { class: 'muted' }, 'No timetable data has been published yet.'));
        return;
    }
    if (!terms.some(t => t.code === state.term)) resetForTerm(terms[0].code);

    // Courses handed over from the planner: ?term=202710&courses=COMP2402,COMP2804
    const params = new URLSearchParams(location.search);
    const handoff = params.get('courses')?.split(',').map(compactCode).filter(Boolean) ?? [];
    const handoffTerm = params.get('term');
    if (handoffTerm && terms.some(t => t.code === handoffTerm) && handoffTerm !== state.term) resetForTerm(handoffTerm);

    renderTermSelect();
    renderOptions();
    renderPrefs();
    byId('termSelect').addEventListener('change', event => changeTerm(event.target.value));
    byId('findButton').addEventListener('click', find);
    byId('copyCrnsButton').addEventListener('click', copyCrns);
    byId('plannerImportButton').addEventListener('click', openPlannerImport);
    byId('plannerImportConfirm').addEventListener('click', confirmPlannerImport);
    byId('plannerModal').addEventListener('click', event => {
        if (event.target.id === 'plannerModal' || event.target.closest('[data-close]')) byId('plannerModal').hidden = true;
    });
    document.addEventListener('keydown', event => { if (event.key === 'Escape') byId('plannerModal').hidden = true; });
    byId('exportButton').addEventListener('click', () => downloadJson(`scheduler-${state.term}.json`, exportable()));
    byId('importButton').addEventListener('click', () => byId('importInput').click());
    byId('importInput').addEventListener('change', async event => {
        const file = event.target.files[0];
        event.target.value = '';
        if (!file) return;
        try {
            importSettings(await readJsonFile(file));
            if (!terms.some(t => t.code === state.term)) resetForTerm(terms[0].code);
            renderTermSelect(); renderOptions(); renderPrefs(); settingsChanged();
            toast('Settings imported');
        } catch (error) {
            toast(`Couldn't import: ${error.message}`);
        }
    });

    attachAutocomplete(byId('courseSearch'), async query => {
        const needle = query.toUpperCase().replace(/\s+/g, '');
        if (needle.length < 2) return [];
        const index = await getTermIndex(state.term).catch(() => []);
        return index
            .filter(([code, title]) => compactCode(code).includes(needle) || title.toUpperCase().replace(/\s+/g, '').includes(needle))
            .slice(0, 12)
            .map(([code, title]) => ({ value: code, hint: title }));
    }, { delay: 150, onPick: code => { shownCode = code; renderDetails(); } });

    if (handoff.length) {
        history.replaceState(null, '', location.pathname);
        await addCodes(handoff);
    } else {
        settingsChanged();
    }
}

init();
