import { renderNav } from '../../shared/js/nav.js';
import { byId, el, toast } from '../../shared/js/dom.js';
import { attachAutocomplete } from '../../shared/js/autocomplete.js';
import { downloadJson, readJsonFile, load, save } from '../../shared/js/storage.js';
import { compactCode, getCatalogEntry, getTerms, searchCourses, spacedCode } from '../../shared/js/data.js';
import { getDegree, getDegreeIndex, searchDegrees, evaluate } from '../../shared/js/degrees.js';
import * as Plan from '../../shared/js/plan.js';
import { FILE_NAME } from '../../shared/js/planFile.js';
import { prereqBox } from '../../shared/js/courseTips.js';
import { CATEGORIES } from '../../shared/js/constants.js';
import { placementProblems } from './validation.js';
import { initGraph, renderGraph, fitGraph, toggleFullscreen } from './graph.js';
import { renderSemesters } from './semesterView.js';
import { renderRequirements } from './requirementsView.js';
import { renderSummary } from './summary.js';
import { initModals, openModal, closeModal, showMessage, showError } from './modals.js';
import { populateSelects, labelSemesters, readCourseForm, writeCourseForm, blankCourse, missingFields, planFromFile } from './courses.js';

const VIEWS = { semesters: 'Drag courses between semesters. Click one to edit it.', requirements: 'Click a course to add it to your plan.', graph: 'Arrows point from a prerequisite to the course that needs it.' };
let view = VIEWS[load('planner:view')] ? load('planner:view') : 'semesters';
let editingCode = null;                 // null while adding
let dialogPrereqs = null;               // calendar prerequisite text for the course in the dialog
let offeredTerms = new Set();           // term codes with scraped timetables
let degree = null;
let degreeLoading = false;
let degreesAvailable = true;
let graphReady = false;

// ---------- rendering ----------

function render() {
    const plan = Plan.getPlan();
    const evaluation = degree ? evaluate(degree, plan.courses) : null;
    renderSummary(plan, degree, evaluation);
    document.querySelectorAll('.view-tabs [role=tab]').forEach(tab => tab.setAttribute('aria-selected', String(tab.dataset.view === view)));
    document.querySelectorAll('[data-panel]').forEach(panel => { panel.hidden = panel.dataset.panel !== view; });
    byId('viewHint').textContent = VIEWS[view];

    if (view === 'semesters') renderSemesters(byId('semesterContainer'), plan.courses, semesterHandlers);
    else if (view === 'requirements') renderRequirements(byId('requirementsView'), degree, evaluation, requirementHandlers, { loading: degreeLoading, degreesAvailable });
    else {
        if (!graphReady) { initGraph(byId('flowchartCanvas'), openEdit); graphReady = true; }
        renderGraph(plan.courses);
    }
}

function showView(next) {
    view = next;
    save('planner:view', view);
    render();
}

const semesterHandlers = {
    onOpen: openEdit,
    onAdd: (year, semester) => openAdd({ year, semester }),
    onSample: loadSample,
    onMove(code, year, semester) {
        Plan.update(() => Object.assign(Plan.findCourse(code), { year, semester }));
    },
    onInvalidMove(code, year, semester, problems) {
        showMessage(`Can't move ${code} to ${semester} Year ${year}:`, ...problems);
    },
    termInfo(year, semester, here) {
        const term = Plan.termOf(year, semester);
        if (!term) return null;
        const todo = here.filter(c => !c.completed);
        let action = null;
        if (offeredTerms.has(term) && todo.length) {
            action = Plan.getTimetable(term)
                ? { href: `../scheduler/?term=${term}`, text: '📅 View timetable', title: 'Open your saved timetable for this term' }
                : { href: `../scheduler/?term=${term}`, text: '📅 Build timetable →', title: 'Find conflict-free sections for these courses' };
        }
        return { label: Plan.termName(term), now: term === Plan.currentTermCode(), action };
    },
    sectionOf(course) {
        const timetable = Plan.getTimetable(Plan.termOf(course.year, course.semester));
        const sections = timetable?.sections.filter(s => compactCode(s.code) === course.code).map(s => s.section);
        return sections?.length ? sections.join(' + ') : null;
    },
};

const requirementHandlers = {
    onChoose: openSettings,
    onOpen: openEdit,
    onAdd: (code, title, credits) => {
        openAdd({ code: compactCode(code), name: title ?? '', credits: credits || 0.5 });
        fillFromCatalog(code, { keepName: Boolean(title) });
    },
};

// ---------- the course dialog (add and edit) ----------

function openAdd(prefill = {}) {
    editingCode = null;
    writeCourseForm(blankCourse(prefill));
    byId('courseModalTitle').textContent = 'Add a course';
    byId('courseSubmit').textContent = 'Add Course';
    byId('courseCode').disabled = false;
    byId('deleteCourseButton').hidden = true;
    dialogPrereqs = null;
    renderDialogPrereqs();
    openModal('courseModal');
    byId(prefill.code ? (prefill.year ? 'courseSubmit' : 'year') : 'courseCode').focus();
}

function openEdit(code) {
    const course = Plan.findCourse(code);
    if (!course) return;
    editingCode = code;
    writeCourseForm(course);
    byId('courseModalTitle').textContent = `${spacedCode(code)}: course properties`;
    byId('courseSubmit').textContent = 'Save';
    byId('courseCode').disabled = true;
    byId('deleteCourseButton').hidden = false;
    dialogPrereqs = null;
    renderDialogPrereqs();
    getCatalogEntry(code).then(entry => {
        if (editingCode !== code || !entry) return;
        dialogPrereqs = entry.prereqs || '';
        renderDialogPrereqs();
    });
    openModal('courseModal');
}

function submitCourse(event) {
    event.preventDefault();
    const course = { ...readCourseForm(), ...(editingCode ? { code: editingCode } : {}) };
    const missing = missingFields(course);
    if (missing.length) return showError('courseError', `Please fill in the ${missing.join(', ')}.`);
    if (!editingCode && Plan.findCourse(course.code)) return showError('courseError', `${course.code} is already in your plan.`);
    const problems = placementProblems(Plan.getCourses(), course);
    if (problems.length) return showError('courseError', problems.join(' '));

    if (editingCode) Plan.update(() => Object.assign(Plan.findCourse(editingCode), course));
    else Plan.update(plan => plan.courses.push(course));
    closeModal('courseModal');
    toast(editingCode ? `Saved ${course.code}` : `Added ${course.code} to ${course.semester} Year ${course.year}`);
}

function deleteCourse() {
    const code = editingCode;
    if (!confirm(`Remove ${code} from your plan?`)) return;
    Plan.update(plan => {
        plan.courses = plan.courses.filter(c => c.code !== code);
        plan.courses.forEach(c => { c.prereqs = c.prereqs.filter(p => p !== code); });
    });
    closeModal('courseModal');
    toast(`Removed ${code}`);
}

/** Fill the name and credits from the scraped data, and prerequisites that are already in the plan. */
async function fillFromCatalog(code, { keepName = false } = {}) {
    const entry = await getCatalogEntry(code);
    dialogPrereqs = entry ? entry.prereqs || '' : null;
    renderDialogPrereqs();
    if (!entry) return;
    if (!keepName || !byId('courseName').value) byId('courseName').value = entry.title;
    if (entry.credits > 0) byId('credits').value = entry.credits;
    if (entry.prereqs && !byId('prerequisites').value) {
        const mentioned = [...entry.prereqs.matchAll(/\b([A-Z]{3,4})\s?(\d{4})\b/g)].map(m => m[1] + m[2]);
        const inPlan = [...new Set(mentioned)].filter(c => Plan.findCourse(c));
        byId('prerequisites').value = inPlan.join(', ');
    }
}

/** The calendar's prerequisites, checked against the plan for the semester picked in the dialog. */
function renderDialogPrereqs() {
    const box = byId('prereqHint');
    if (dialogPrereqs === null) { box.replaceChildren(); return; }
    const year = byId('year').value, semester = byId('semester').value;
    const code = editingCode ?? compactCode(byId('courseCode').value);
    const others = Plan.getCourses().filter(c => c.code !== code);
    box.replaceChildren(prereqBox(dialogPrereqs, others, year && semester ? { year, semester } : null));
}

// ---------- settings dialog ----------

const REQUIREMENT_FIELDS = {
    reqTotal: 'totalCreditsRequired', reqProgram: 'programCreditsRequired',
    reqBreadth: 'breadthCreditsRequired', reqFree: 'freeCreditsRequired',
};
let pendingDegree = null;

function showChosenDegree(entry) {
    byId('degreeChosen').replaceChildren(entry
        ? el('span', {}, '✔ ', el('b', {}, entry.name), ` (${entry.program})`)
        : (degreesAvailable ? 'None chosen. The requirements view checks your plan against it.' : 'Degree requirements haven\'t been downloaded yet.'));
    byId('degreeClear').hidden = !entry;
}

async function openSettings() {
    const plan = Plan.getPlan();
    for (const [id, key] of Object.entries(REQUIREMENT_FIELDS)) byId(id).value = plan.requirements[key];
    byId('startYear').value = plan.startYear ?? '';
    byId('degreeSearch').value = '';
    const index = await getDegreeIndex();
    pendingDegree = index.find(d => d.id === plan.degreeId) ?? null;
    showChosenDegree(pendingDegree);
    openModal('settingsModal');
}

function saveSettings(event) {
    event.preventDefault();
    const values = Object.fromEntries(Object.entries(REQUIREMENT_FIELDS).map(([id, key]) => [key, parseFloat(byId(id).value)]));
    if (Object.values(values).some(v => !(v >= 0))) return showError('settingsError', 'Enter a number of 0 or more for every credit category.');
    const { totalCreditsRequired: total, ...parts } = values;
    if (Object.values(parts).reduce((a, b) => a + b, 0) > total) return showError('settingsError', 'The credit categories add up to more than the total.');
    const startYear = byId('startYear').value ? parseInt(byId('startYear').value, 10) : null;
    const degreeId = pendingDegree?.id ?? null;
    const changedDegree = degreeId !== Plan.getPlan().degreeId;
    if (pendingDegree?.credits) values.totalCreditsRequired = pendingDegree.credits;
    Plan.update(plan => { plan.requirements = values; plan.startYear = startYear; plan.degreeId = degreeId; });
    closeModal('settingsModal');
    labelSemesters();
    if (changedDegree && degreeId) showView('requirements');
}

async function loadDegree() {
    const id = Plan.getPlan().degreeId;
    if (degree?.id === id) return;
    degree = null;
    degreeLoading = Boolean(id);
    render();
    degree = await getDegree(id);
    degreeLoading = false;
    render();
}

// ---------- plan files ----------

function confirmReplace(what) {
    return Plan.getCourses().length === 0 || confirm(`${what} will replace your current plan. Export it first if you want to keep it. Continue?`);
}

function exportPlan() {
    downloadJson(FILE_NAME, Plan.exportFile());
    toast('Plan exported (courses, degree, timetables and scheduler settings)');
}

async function importPlan(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    try {
        const data = await readJsonFile(file);
        planFromFile(data);   // throws on a file that isn't ours, before asking anything
        if (data?.app !== 'carleton-tools/scheduler' && !confirmReplace('Importing')) return;
        const kind = Plan.importFile(data);
        toast(kind === 'plan' ? `Imported ${Plan.getCourses().length} courses` : 'Imported scheduler settings into your plan');
    } catch (error) {
        showMessage(`Couldn't import ${file.name}:`, error.message);
    }
}

async function loadSample() {
    if (!confirmReplace('The sample plan')) return;
    try {
        const response = await fetch('sample-plan.json');
        const plan = planFromFile(await response.json());
        const index = await getDegreeIndex();
        if (!index.some(d => d.id === plan.degreeId)) plan.degreeId = null;
        Plan.replacePlan(plan);
        toast('Sample plan loaded');
    } catch (error) {
        showMessage("Couldn't load the sample plan:", error.message);
    }
}

function clearPlan() {
    if (!Plan.isEmpty() && !confirm('Delete every course, your degree choice and saved timetables? This cannot be undone.')) return;
    Plan.clearPlan();
    toast('Plan cleared');
}

// ---------- setup ----------

function renderLegend() {
    byId('legend').replaceChildren(
        ...Object.values(CATEGORIES).map(c => el('p', {}, el('span', { class: 'swatch', style: `background:${c.color}` }), c.label)),
        el('p', {}, el('span', { class: 'check' }, '✔'), '= Completed'),
    );
}

function fillStartYears() {
    const now = new Date().getFullYear();
    byId('startYear').replaceChildren(new Option('Not set', ''),
        ...Array.from({ length: 12 }, (_, i) => now + 1 - i).map(y => new Option(`Fall ${y}`, String(y))));
}

function init() {
    renderNav('planner');
    initModals();
    populateSelects();
    fillStartYears();
    renderLegend();

    byId('courseForm').addEventListener('submit', submitCourse);
    byId('year').addEventListener('change', () => { labelSemesters(); renderDialogPrereqs(); });
    byId('semester').addEventListener('change', renderDialogPrereqs);
    byId('deleteCourseButton').addEventListener('click', deleteCourse);
    byId('addButton').addEventListener('click', () => openAdd());
    byId('settingsForm').addEventListener('submit', saveSettings);
    byId('settingsButton').addEventListener('click', openSettings);
    byId('settingsLink').addEventListener('click', event => { event.preventDefault(); openSettings(); });
    byId('degreeClear').addEventListener('click', () => { pendingDegree = null; showChosenDegree(null); });
    byId('exportButton').addEventListener('click', exportPlan);
    byId('importButton').addEventListener('click', () => byId('importInput').click());
    byId('importInput').addEventListener('change', importPlan);
    byId('sampleButton').addEventListener('click', loadSample);
    byId('clearButton').addEventListener('click', clearPlan);
    document.querySelectorAll('.view-tabs [role=tab]').forEach(tab => tab.addEventListener('click', () => showView(tab.dataset.view)));
    byId('recenterButton').addEventListener('click', () => fitGraph());
    byId('fullscreenButton').addEventListener('click', () => toggleFullscreen(byId('flowchart')));
    byId('creditsToggle').addEventListener('click', () => {
        const table = byId('creditsTable');
        table.hidden = !table.hidden;
        byId('creditsToggle').setAttribute('aria-expanded', String(!table.hidden));
        byId('creditsToggle').textContent = table.hidden ? 'Breakdown ▾' : 'Hide ▴';
    });

    // Course codes complete from the scraped timetables; prerequisites from the plan.
    attachAutocomplete(byId('courseCode'), async query =>
        (await searchCourses(query)).map(([code, title]) => ({ value: code, hint: title })),
    { delay: 150, onPick: code => fillFromCatalog(code) });
    byId('courseCode').addEventListener('change', event => {
        if (event.target.value.trim() && !byId('courseName').value) fillFromCatalog(event.target.value);
    });
    attachAutocomplete(byId('prerequisites'), query => Plan.getCourses()
        .map(c => c.code)
        .filter(code => code.includes(query.toUpperCase().replace(/\s+/g, '')))
        .map(code => ({ value: code })), { multi: true });
    attachAutocomplete(byId('degreeSearch'), async query =>
        (await searchDegrees(query)).map(d => ({ value: d.id, label: d.name, hint: d.program })),
    { delay: 120, onPick: async id => {
        pendingDegree = (await getDegreeIndex()).find(d => d.id === id) ?? null;
        byId('degreeSearch').value = '';
        showChosenDegree(pendingDegree);
    } });

    Plan.subscribe(() => { render(); if (degree?.id !== Plan.getPlan().degreeId) loadDegree(); });
    render();
    loadDegree();
    getDegreeIndex().then(index => { degreesAvailable = index.length > 0; if (view === 'requirements') render(); });
    getTerms().then(terms => {
        offeredTerms = new Set(terms.map(t => t.code));
        if (view === 'semesters') render();
    });

    handleHash();
    window.addEventListener('hashchange', handleHash);
}

/** Deep links from the home page: #add, #settings, #sample, or a view name. */
function handleHash() {
    const hash = location.hash.slice(1);
    if (hash === 'settings') openSettings();
    else if (hash === 'add') openAdd();
    else if (hash === 'sample') loadSample();
    else if (hash in VIEWS) showView(hash);
    if (hash) history.replaceState(null, '', location.pathname);
}

init();
