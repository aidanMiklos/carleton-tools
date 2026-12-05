import { renderNav } from '../../shared/js/nav.js';
import { byId, el, toast } from '../../shared/js/dom.js';
import { attachAutocomplete } from '../../shared/js/autocomplete.js';
import { downloadJson, readJsonFile } from '../../shared/js/storage.js';
import { getCatalogEntry, getTerms, searchCourses, spacedCode, termCodeFor } from '../../shared/js/data.js';
import * as State from './state.js';
import { CATEGORIES } from './constants.js';
import { placementProblems } from './validation.js';
import { initGraph, renderGraph, fitGraph, toggleFullscreen } from './graph.js';
import { renderSemesters } from './semesterView.js';
import { renderSummary } from './summary.js';
import { initModals, openModal, closeModal, showMessage, showError } from './modals.js';
import {
    populateSelects, readCourseForm, writeCourseForm, resetAddForm, missingFields, planFromFile,
} from './courses.js';

let view = 'graph';
let selectedCode = null;
let offeredTerms = new Set(); // term codes that have scraped timetable data

// ---------- rendering ----------

function render() {
    const { courses, requirements } = State.getPlan();
    renderSummary(courses, requirements);
    if (view === 'graph') renderGraph(courses);
    else renderSemesters(byId('semesterContainer'), courses, semesterHandlers);
}

const semesterHandlers = {
    onOpen: openCourse,
    onMove(code, year, semester) {
        State.update(() => Object.assign(State.findCourse(code), { year, semester }));
    },
    onInvalidMove(code, year, semester, problems) {
        showMessage(`Can't move ${code} to ${semester} Year ${year}:`, ...problems);
    },
    scheduleLink(year, semester, courses) {
        const term = termCodeFor(State.getPlan().startYear, year, semester);
        const todo = courses.filter(c => !c.completed).map(c => c.code);
        if (!term || !offeredTerms.has(term) || todo.length === 0) return null;
        return `../scheduler/?term=${term}&courses=${todo.join(',')}`;
    },
};

function showView(next) {
    view = next;
    const graph = view === 'graph';
    byId('flowchart').hidden = !graph;
    byId('semesterView').hidden = graph;
    byId('recenterButton').hidden = !graph;
    byId('fullscreenButton').hidden = !graph;
    byId('toFlowchartView').setAttribute('aria-pressed', String(graph));
    byId('toSemesterView').setAttribute('aria-pressed', String(!graph));
    byId('viewTitle').textContent = graph ? 'Prerequisite map' : 'Semester view (drag courses between terms)';
    render();
}

// ---------- adding and editing courses ----------

function addCourse(event) {
    event.preventDefault();
    const course = readCourseForm();
    byId('addError').hidden = true;
    const missing = missingFields(course);
    if (missing.length) return showError('addError', `Please fill in: ${missing.join(', ')}.`);
    if (State.findCourse(course.code)) return showError('addError', `${course.code} is already in your plan.`);
    const problems = placementProblems(State.getCourses(), course);
    if (problems.length) return showError('addError', problems.join(' '));

    State.update(plan => plan.courses.push(course));
    resetAddForm();
    byId('catalogHint').hidden = true;
    toast(`Added ${course.code}`);
}

function openCourse(code) {
    const course = State.findCourse(code);
    if (!course) return;
    selectedCode = code;
    writeCourseForm('modal', course);
    openModal('courseModal');
}

function updateCourse(event) {
    event.preventDefault();
    const edited = { ...readCourseForm('modal'), code: selectedCode };
    const missing = missingFields(edited);
    if (missing.length) return showError('modalError', `Please fill in: ${missing.join(', ')}.`);
    const problems = placementProblems(State.getCourses(), edited);
    if (problems.length) return showError('modalError', problems.join(' '));

    State.update(() => Object.assign(State.findCourse(selectedCode), edited));
    closeModal('courseModal');
}

function deleteCourse() {
    const code = selectedCode;
    State.update(plan => {
        plan.courses = plan.courses.filter(c => c.code !== code);
        plan.courses.forEach(c => { c.prereqs = c.prereqs.filter(p => p !== code); });
    });
    closeModal('courseModal');
    toast(`Deleted ${code}`);
}

/** Fill name/credits from the scraped calendar data when a known code is entered. */
async function fillFromCatalog(code) {
    const hint = byId('catalogHint');
    const entry = await getCatalogEntry(code);
    if (!entry) { hint.hidden = true; return; }
    byId('courseName').value = entry.title;
    if (entry.credits > 0) byId('credits').value = entry.credits;
    hint.textContent = entry.prereqs ? `Calendar prerequisites for ${spacedCode(code)}: ${entry.prereqs}` : '';
    hint.hidden = !entry.prereqs;
}

// ---------- plan files ----------

function confirmReplace(what) {
    return State.getCourses().length === 0 || confirm(`${what} will replace your current plan. Export it first if you want to keep it. Continue?`);
}

function exportPlan() {
    const { courses, requirements, startYear } = State.getPlan();
    downloadJson('course-plan.json', { courses, requirements, startYear });
    toast('Plan exported');
}

async function importPlan(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    try {
        const plan = planFromFile(await readJsonFile(file));
        if (!confirmReplace('Importing')) return;
        State.replacePlan(plan);
        toast(`Imported ${plan.courses.length} courses`);
    } catch (error) {
        showMessage(`Couldn't import ${file.name}:`, error.message);
    }
}

async function loadSample() {
    if (!confirmReplace('The sample plan')) return;
    try {
        const response = await fetch('sample-plan.json');
        State.replacePlan(planFromFile(await response.json()));
        toast('Sample plan loaded');
    } catch (error) {
        showMessage("Couldn't load the sample plan:", error.message);
    }
}

function clearPlan() {
    if (State.getCourses().length && !confirm('Delete every course in your plan? This cannot be undone.')) return;
    State.clearPlan();
    toast('Plan cleared');
}

// ---------- degree settings ----------

const REQUIREMENT_FIELDS = {
    reqTotal: 'totalCreditsRequired', reqProgram: 'programCreditsRequired',
    reqBreadth: 'breadthCreditsRequired', reqFree: 'freeCreditsRequired',
};

function openRequirements() {
    const { requirements, startYear } = State.getPlan();
    for (const [id, key] of Object.entries(REQUIREMENT_FIELDS)) byId(id).value = requirements[key];
    byId('startYear').value = startYear ?? '';
    openModal('requirementsModal');
}

function saveRequirements(event) {
    event.preventDefault();
    const values = Object.fromEntries(Object.entries(REQUIREMENT_FIELDS).map(([id, key]) => [key, parseFloat(byId(id).value)]));
    if (Object.values(values).some(v => !(v >= 0))) return showError('requirementsError', 'Enter a number of 0 or more for every requirement.');
    const { totalCreditsRequired: total, ...parts } = values;
    if (Object.values(parts).reduce((a, b) => a + b, 0) > total) {
        return showError('requirementsError', 'The categories add up to more than the total.');
    }
    const startYear = byId('startYear').value ? parseInt(byId('startYear').value, 10) : null;
    State.update(plan => { plan.requirements = values; plan.startYear = startYear; });
    closeModal('requirementsModal');
}

// ---------- setup ----------

function renderLegend() {
    byId('legend').replaceChildren(
        ...Object.values(CATEGORIES).map(c => el('p', {}, el('span', { class: 'swatch', style: `background:${c.color}` }), c.label)),
        el('p', {}, el('span', { class: 'check' }, '✔'), '= Completed'),
    );
}

function init() {
    renderNav('planner');
    initModals();
    populateSelects();
    resetAddForm();
    renderLegend();
    initGraph(byId('flowchartCanvas'), openCourse);

    byId('addCourseForm').addEventListener('submit', addCourse);
    byId('courseModalForm').addEventListener('submit', updateCourse);
    byId('deleteCourseButton').addEventListener('click', deleteCourse);
    byId('requirementsForm').addEventListener('submit', saveRequirements);
    byId('requirementsButton').addEventListener('click', openRequirements);
    byId('exportButton').addEventListener('click', exportPlan);
    byId('importButton').addEventListener('click', () => byId('importInput').click());
    byId('importInput').addEventListener('change', importPlan);
    byId('sampleButton').addEventListener('click', loadSample);
    byId('clearButton').addEventListener('click', clearPlan);
    byId('toSemesterView').addEventListener('click', () => showView('semesters'));
    byId('toFlowchartView').addEventListener('click', () => showView('graph'));
    byId('recenterButton').addEventListener('click', () => fitGraph());
    byId('fullscreenButton').addEventListener('click', () => toggleFullscreen(byId('flowchart')));

    const toggleTable = () => {
        const table = byId('creditsTable');
        table.hidden = !table.hidden;
        byId('creditsToggle').setAttribute('aria-expanded', String(!table.hidden));
        byId('creditsToggle').textContent = table.hidden ? 'Breakdown ▾' : 'Hide ▴';
    };
    byId('creditsToggle').addEventListener('click', toggleTable);
    byId('creditsProgress').addEventListener('click', toggleTable);

    // Course codes complete from the scraped calendar; prerequisites from the plan.
    attachAutocomplete(byId('courseCode'), async query =>
        (await searchCourses(query)).map(([code, title]) => ({ value: code, hint: title })),
    { delay: 150, onPick: fillFromCatalog });
    byId('courseCode').addEventListener('change', event => {
        if (event.target.value.trim() && !byId('courseName').value) fillFromCatalog(event.target.value);
    });
    const planCodes = query => State.getCourses()
        .map(c => c.code)
        .filter(code => code.includes(query.toUpperCase().replace(/\s+/g, '')))
        .map(code => ({ value: code }));
    attachAutocomplete(byId('prerequisites'), planCodes, { multi: true });
    attachAutocomplete(byId('modalPrerequisites'), planCodes, { multi: true });

    State.subscribe(render);
    render();
    getTerms().then(terms => {
        offeredTerms = new Set(terms.map(t => t.code));
        if (view === 'semesters') render();
    });
}

init();
