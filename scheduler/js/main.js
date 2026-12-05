import { renderNav } from '../../shared/js/nav.js';
import { byId, el, toast } from '../../shared/js/dom.js';
import { attachAutocomplete } from '../../shared/js/autocomplete.js';
import { downloadJson, readJsonFile } from '../../shared/js/storage.js';
import { getTerms, getTermIndex, getCourse, spacedCode, compactCode } from '../../shared/js/data.js';
import { FILE_NAME } from '../../shared/js/planFile.js';
import * as Plan from '../../shared/js/plan.js';
import { courseLink, linkify, prereqBox } from '../../shared/js/courseTips.js';
import { checkPrereqs } from '../../shared/js/prereqs.js';
import {
    state, persist, setTerm, setProfessor, addStatus, addCourse as addToTerm, removeCourse as removeFromTerm,
    isLinked, linkedSemester, absorbScratchList,
} from './state.js';
import { findSchedules, explainConflicts, isOnline, isFull, DAYS } from './solver.js';
import { initCalendar, renderCalendar, PALETTE } from './calendar.js';

let terms = [];
let shownCode = null;     // course in the details panel
let results = [];         // [{sections, score}]
let activeResult = -1;
let conflictCodes = new Set(); // courses named in the last conflict report
let clashPreview = [];          // example clashing sections drawn on the calendar
let saved = [];            // sections of the timetable saved in the plan for this term
let lastSignature = '';    // what the current results were computed from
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

/** Add a course to this term's list (and so to the plan, when the plan covers the term). */
async function addCourse(code, { quiet = false } = {}) {
    const course = await loadCourse(code);
    if (!course) {
        if (!quiet) toast(`${spacedCode(code)} isn't offered in ${termName(state.term)}`);
        return false;
    }
    const status = addStatus(course.code);
    if (status === 'listed') return true;
    if (status === 'completed') {
        if (!quiet) toast(`You've already completed ${course.code}`);
        return false;
    }
    if (status.moveFrom) {
        const from = Plan.termName(Plan.termOf(status.moveFrom.year, status.moveFrom.semester));
        if (quiet || !confirm(`${course.code} is planned for ${from}. Move it to ${termName(state.term)} in your plan?`)) return false;
    }
    const problems = addToTerm(course);
    if (problems.length) {
        if (!quiet) alert(`Can't put ${course.code} in ${termName(state.term)}:\n\n${problems.join('\n')}`);
        return false;
    }
    if (!quiet && isLinked()) toast(status.moveFrom ? `Moved ${course.code} to ${termName(state.term)} in your plan` : `Added ${course.code} to your plan for ${termName(state.term)}`);
    return true;
}

function removeCourse(code) {
    if (isLinked() && !confirm(`Remove ${code} from your degree plan (${termName(state.term)})?`)) return;
    removeFromTerm(code);
    toast(isLinked() ? `Removed ${code} from your plan` : `Removed ${code}`);
}

function toggleLock(section) {
    const index = state.locked.findIndex(l => l.crn === section.crn);
    if (index >= 0) state.locked.splice(index, 1);
    else state.locked.push({ crn: section.crn, code: section.code });
    persist();
}

async function renderCourseList() {
    const items = await Promise.all(state.courses.map(async entry => {
        const course = await loadCourse(entry.code);
        const professors = course ? professorsOf(course) : [];
        let picker = null;
        if (state.options.preferProfessor && professors.length > 1) {
            picker = el('select', {
                'aria-label': `Professor for ${entry.code}`,
                onchange: event => setProfessor(entry.code, event.target.value || null),
            }, el('option', { value: '' }, 'Any professor'), professors.map(p => el('option', { value: p, selected: p === entry.professor }, p)));
        }
        const check = course?.prereqs ? checkPrereqs(course.prereqs, planCoursesExcept(entry.code), Plan.semesterOf(state.term)) : null;
        return el('li', {},
            el('span', { class: 'swatch', style: `background:${colorOf(entry.code)}` }),
            el('span', { class: 'label' }, el('span', { dataset: { course: entry.code } }, entry.code), ` · ${entry.title}`),
            check?.verdict === 'missing' ? el('span', { class: 'prereq-warning', title: `Missing prerequisites: ${course.prereqs}` }, '⚠') : null,
            conflictCodes.has(entry.code) ? el('span', { class: 'conflict-flag', title: 'Clashes with another course: see Step 3' }, '⏰') : null,
            picker,
            el('button', { class: 'remove', title: isLinked() ? 'Remove from your plan' : 'Remove', 'aria-label': `Remove ${entry.code}`, onclick: () => removeCourse(entry.code) }, '×'),
        );
    }));
    byId('courseList').replaceChildren(...(items.length ? items : [el('li', { class: 'empty' },
        isLinked() ? `Nothing planned for ${termName(state.term)} yet. Search for a course and add it.` : 'None yet. Search for a course and add it.')]));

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
        el('h3', { class: 'course-head' }, courseLink(course.code), ` · ${course.title}`),
        el('p', { class: 'course-sub' }, `${course.credits} credit · `, el('a', { href: calendarPage(course.code), target: '_blank', rel: 'noopener' }, 'Calendar description ↗')),
        planNote(course) ?? '',
        prereqBox(course.prereqs, planCoursesExcept(course.code), Plan.semesterOf(state.term)),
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
                    if (!(await addCourse(course.code))) return;
                    if (picker) setProfessor(course.code, picker.value || null);
                    if (added) toast(`Updated ${course.code}`);
                    else if (!isLinked()) toast(`Added ${course.code}`);
                },
            }, added ? (picker ? 'Update professor' : 'Added ✓') : isLinked() ? `Add to ${termName(state.term)}` : 'Add to schedule')),
    );
}

// ---------- results ----------

function settingsChanged() {
    results = [];
    activeResult = -1;
    conflictCodes = new Set();
    clashPreview = [];
    byId('resultsList').replaceChildren(el('li', { class: 'message' }, 'Press "Find Schedules" to build timetables.'));
    refresh();
    loadSaved().then(() => {
        if (saved.length) byId('resultsList').replaceChildren(el('li', { class: 'message' }, 'The calendar shows the timetable saved in your plan. Press "Find Schedules" to look for others.'));
        drawCalendar();
        renderStatus();
    });
}

function refresh() {
    renderPlanBox();
    renderStatus();
    renderCourseList();
    renderDetails();
    drawCalendar();
}

async function drawCalendar() {
    const locked = await lockedSections();
    const shown = activeResult >= 0 ? results[activeResult].sections : clashPreview.length ? clashPreview : saved.length ? saved : locked;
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
    const settings = {
        lockedSections: await lockedSections(),
        professors,
        timePrefs: state.timePrefs,
        excludeOnline: state.options.excludeOnline,
        excludeFull: state.options.excludeFull,
    };
    const outcome = findSchedules(courses, settings);
    conflictCodes = new Set();
    clashPreview = [];
    results = outcome.schedules;
    activeResult = results.length ? 0 : -1;
    if (results.length) keepTimetable();
    renderStatus();

    if (outcome.unschedulable.length) {
        list.replaceChildren(el('li', { class: 'message' },
            `No usable sections for ${outcome.unschedulable.join(', ')} with these settings (time limits, online/full filters, professor or locked sections).`));
    } else if (!results.length) {
        list.replaceChildren(conflictReport(explainConflicts(courses, settings)));
        renderCourseList();
    } else {
        list.replaceChildren(...results.map((result, i) => el('li', {
            class: i === activeResult ? 'active' : null,
            onclick: event => {
                activeResult = i;
                list.querySelectorAll('li').forEach(li => li.classList.toggle('active', li === event.currentTarget));
                keepTimetable();
                renderStatus();
                drawCalendar();
            },
        },
            `${result.score.days} day${result.score.days === 1 ? '' : 's'} on campus · ${hoursText(result.score.gaps)} gaps`,
            el('small', {}, ...linkify(result.sections.map(s => `${s.code} ${s.section}`).join(', '))),
        )));
        if (outcome.truncated) list.append(el('li', { class: 'message' }, 'Showing the best of the first 5,000 timetables found.'));
    }
    drawCalendar();
}

/** "These courses always clash" box, shown when no timetable exists. */
function conflictReport({ pairs, droppable }) {
    for (const pair of pairs) pair.codes.forEach(code => conflictCodes.add(code.split(' ').slice(0, 2).join(' ')));
    clashPreview = pairs.filter(p => p.example).flatMap(p => [p.example.a, p.example.b]);
    if (!pairs.length) droppable.forEach(code => conflictCodes.add(code));
    const codeLink = code => (/^[A-Z]{3,4} \d{4}$/.test(code) ? courseLink(code) : el('b', {}, code));
    const dayName = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
    return el('li', { class: 'message conflict-report' },
        el('p', { class: 'conflict-head' }, '⚠ No timetable fits all of these courses.'),
        pairs.length
            ? el('ul', {}, pairs.map(({ codes: [a, b], example }) => el('li', {},
                codeLink(a), ' and ', codeLink(b), ' always clash',
                example ? el('span', { class: 'small' },
                    ` (e.g. ${example.a.code} ${example.a.section} ${example.aTime} and ${example.b.code} ${example.b.section} ${example.bTime} on ${dayName[example.day]})`) : '',
                '.')))
            : el('p', {}, 'No two courses clash on their own; it is the combination that doesn\'t fit.'),
        droppable.length
            ? el('p', {}, 'Drop one of ', ...droppable.flatMap((code, i) => [i ? (i === droppable.length - 1 ? ' or ' : ', ') : '', codeLink(code)]),
                ' and the rest fit.')
            : el('p', {}, 'Removing any single course isn\'t enough; try loosening your time preferences or unlocking sections.'),
        clashPreview.length ? el('p', { class: 'small' }, 'The calendar below shows the clashing sections, outlined in yellow.') : null,
        el('p', { class: 'small muted' }, 'Clashing courses are marked ⏰ in your list. Different professors or sections may help: check "Pick sections manually".'),
    );
}

async function copyCrns() {
    const crns = [...new Set(currentSections().map(s => s.crn))];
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
        box.onchange = () => { state.options[key] = box.checked; persist(); };
    }
}

function renderPrefs() {
    const names = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday' };
    byId('prefsBody').replaceChildren(...DAYS.map(day => {
        const pref = state.timePrefs[day];
        const change = () => { row.classList.toggle('disabled', !pref.enabled); persist(); };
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
    const scratch = !isLinked() && state.courses.length;
    if ((scratch || state.locked.length)
        && !confirm(`Switching terms clears ${scratch ? 'this list' : 'your locked sections'}. Continue?`)) {
        byId('termSelect').value = state.term;
        return;
    }
    shownCode = null;
    setTerm(code);
    absorbScratchList();
}

// ---------- the degree plan (shared with the planner through localStorage) ----------

const planEntry = code => Plan.findCourse(compactCode(code));
const planCoursesExcept = code => Plan.getCourses().filter(c => c.code !== compactCode(code));
const calendarPage = code => `https://calendar.carleton.ca/search/?P=${encodeURIComponent(spacedCode(code))}`;

/** Where a course sits in the plan, under its title in the details panel. */
function planNote(course) {
    const entry = planEntry(course.code);
    const here = linkedSemester();
    if (entry) {
        const term = Plan.termOf(entry.year, entry.semester);
        const elsewhere = here && !(entry.year === here.year && entry.semester === here.semester);
        return el('p', { class: 'plan-note' }, '🎓 In your plan: ', term ? Plan.termName(term) : `Year ${entry.year} ${entry.semester}`,
            entry.completed ? ' (completed)' : elsewhere ? ` · adding it here moves it to ${termName(state.term)}` : '');
    }
    return here ? el('p', { class: 'plan-note muted' }, `Adding it puts it in your plan for ${termName(state.term)}.`) : null;
}

/** Whether this term's list is the plan's, and how to make it so. */
function renderPlanBox() {
    const box = byId('planBox');
    const plan = Plan.getPlan();
    const here = linkedSemester();
    if (here) {
        box.className = 'plan-box linked';
        box.replaceChildren(el('p', { class: 'help' },
            el('b', {}, '🔗 Synced with your degree plan'), ` (${termName(state.term)} is Year ${here.year} ${here.semester}). `,
            'Courses you add or remove here change your plan, and the timetable you pick is saved to it. ',
            el('a', { href: '../planner/' }, 'Open the planner »')));
        return;
    }
    box.className = 'plan-box';
    box.replaceChildren(el('p', { class: 'help' }, ...(plan.startYear
        ? [`${termName(state.term)} is before you started, so this list isn't part of your plan.`]
        : ['Not linked to a degree plan. ', el('a', { href: '../planner/#settings' }, 'Set the year you started'),
            ' and each term\'s courses come straight from your plan.'])));
}

async function loadSaved() {
    const timetable = Plan.getTimetable(state.term);
    if (!timetable) { saved = []; return; }
    const listed = new Set(state.courses.map(c => c.code));
    const sections = await Promise.all(timetable.sections.filter(s => listed.has(spacedCode(s.code)))
        .map(async ({ code, crn }) => (await loadCourse(code))?.sections.find(s => s.crn === crn)));
    saved = sections.filter(Boolean);
}

const currentSections = () => (activeResult >= 0 ? results[activeResult].sections : saved);

/** The timetable on screen is the one in the plan: picking one saves it. */
function keepTimetable() {
    const sections = currentSections();
    if (!sections.length) return;
    saved = sections;
    Plan.saveTimetable(state.term, sections);
}

function renderStatus() {
    const sections = currentSections();
    byId('copyCrnsButton').disabled = !sections.length;
    const covered = new Set(saved.map(s => s.code));
    const missing = state.courses.map(c => c.code).filter(code => !covered.has(code));
    const status = byId('resultStatus');
    status.className = 'small';
    if (!saved.length) {
        status.textContent = state.courses.length ? 'No timetable picked for this term yet.' : '';
    } else if (missing.length) {
        status.textContent = `⚠ Your saved timetable has no section for ${missing.join(', ')}. Press Find Schedules.`;
        status.className = 'small warn-text';
    } else {
        status.textContent = isLinked() ? '✔ This timetable is saved in your plan.' : '✔ Saved.';
    }
}

async function addCodes(codes) {
    const missing = [];
    for (const code of codes) if (!(await addCourse(code, { quiet: true }))) missing.push(spacedCode(code));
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
    if (!terms.some(t => t.code === state.term)) setTerm(pickDefaultTerm());

    // Courses handed over from the planner: ?term=202710&courses=COMP2402,COMP2804
    const params = new URLSearchParams(location.search);
    const handoff = params.get('courses')?.split(',').map(compactCode).filter(Boolean) ?? [];
    const handoffTerm = params.get('term');
    if (handoffTerm && terms.some(t => t.code === handoffTerm) && handoffTerm !== state.term) setTerm(handoffTerm);
    const absorbed = absorbScratchList();
    if (absorbed.length) toast(`Moved ${absorbed.join(', ')} from your old scheduler list into your plan`);

    renderTermSelect();
    renderOptions();
    renderPrefs();
    byId('termSelect').addEventListener('change', event => changeTerm(event.target.value));
    byId('findButton').addEventListener('click', find);
    byId('copyCrnsButton').addEventListener('click', copyCrns);
    Plan.subscribe(onPlanChange);
    byId('exportButton').addEventListener('click', () => { downloadJson(FILE_NAME, Plan.exportFile()); toast('Plan exported'); });
    byId('importButton').addEventListener('click', () => byId('importInput').click());
    byId('importInput').addEventListener('change', async event => {
        const file = event.target.files[0];
        event.target.value = '';
        if (!file) return;
        try {
            const data = await readJsonFile(file);
            const replacing = data?.app !== 'carleton-tools/scheduler' && !Plan.isEmpty();
            if (replacing && !confirm('Importing replaces your whole plan (courses, degree, timetables and these settings). Continue?')) return;
            const kind = Plan.importFile(data);
            if (!terms.some(t => t.code === state.term)) setTerm(pickDefaultTerm());
            absorbScratchList();
            toast(kind === 'plan' ? `Imported your plan (${Plan.getCourses().length} courses)` : 'Imported scheduler settings');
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

    if (handoffTerm) history.replaceState(null, '', location.pathname);
    if (handoff.length) await addCodes(handoff);
    lastSignature = signature();
    settingsChanged();
}

/** The term to open with: the next term with data that has courses planned, else the newest. */
function pickDefaultTerm() {
    const upcoming = terms.map(t => t.code).filter(code => code >= Plan.currentTermCode()).sort();
    return upcoming.find(code => Plan.coursesInTerm(code).some(c => !c.completed)) ?? terms[0].code;
}

/** What results depend on. When a plan change (here or in the planner) touches any of it, start over. */
const signature = () => JSON.stringify([state.term, state.courses, state.locked, state.options, state.timePrefs]);

function onPlanChange() {
    if (!terms.length) return;
    const now = signature();
    if (now === lastSignature) {   // e.g. only the saved timetable changed: nothing to recompute
        renderPlanBox();
        renderStatus();
        return;
    }
    lastSignature = now;
    renderTermSelect();
    renderOptions();
    renderPrefs();
    settingsChanged();
}

init();
