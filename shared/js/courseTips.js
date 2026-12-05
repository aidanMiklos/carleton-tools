// Course codes anywhere on the site: hovering shows the course name in a small
// popup, clicking opens the course in Carleton's undergraduate calendar.
// Mark an element with data-course="COMP 3004" (courseLink() and linkify() do it for you).
import { el } from './dom.js';
import { getCatalogEntry, spacedCode } from './data.js';
import { findCourse } from './plan.js';
import { checkPrereqs } from './prereqs.js';

const CODE = /\b([A-Z]{3,4})\s?(\d{4})\b/g;

export const calendarUrl = code => `https://calendar.carleton.ca/search/?P=${encodeURIComponent(spacedCode(code))}`;

/** <a> to the course's calendar page, opening in a new tab. */
export function courseLink(code, text = spacedCode(code), className = '') {
    return el('a', {
        class: `course-code ${className}`.trim(),
        href: calendarUrl(code),
        target: '_blank',
        rel: 'noopener',
        dataset: { course: spacedCode(code) },
    }, text);
}

/** Text with every course code turned into a link. classFor(code) adds a class per code. */
export function linkify(text, classFor = () => '') {
    const nodes = [];
    let last = 0;
    for (const m of text.matchAll(CODE)) {
        if (m.index > last) nodes.push(text.slice(last, m.index));
        const code = `${m[1]} ${m[2]}`;
        nodes.push(courseLink(code, m[0], classFor(code)));
        last = m.index + m[0].length;
    }
    if (last < text.length) nodes.push(text.slice(last));
    return nodes;
}

// ---------- the popup ----------

let tip = null;
let showTimer = null;
let hideTimer = null;
let current = null;

async function nameOf(code) {
    const entry = await getCatalogEntry(code);
    return entry?.title || findCourse(code.replace(/\s+/g, ''))?.name || null;
}

async function show(target) {
    const code = target.dataset.course;
    current = target;
    const name = await nameOf(code);
    if (current !== target) return;          // the mouse moved on meanwhile
    const isLink = target.tagName === 'A';
    tip.replaceChildren(
        el('b', {}, code), name ? ` · ${name}` : el('span', { class: 'tip-muted' }, ' · not in the timetable data'),
        target.dataset.tipNote ? el('span', { class: 'tip-note' }, target.dataset.tipNote) : null,
        isLink ? el('span', { class: 'tip-muted tip-line' }, 'Click to open it in the calendar ↗')
            : el('a', { class: 'tip-line', href: calendarUrl(code), target: '_blank', rel: 'noopener' }, 'Open in the calendar ↗'),
    );
    tip.hidden = false;
    const box = target.getBoundingClientRect();
    const width = tip.offsetWidth;
    const left = Math.min(Math.max(4, box.left + box.width / 2 - width / 2), document.documentElement.clientWidth - width - 4);
    const below = box.bottom + tip.offsetHeight + 8 < window.innerHeight;
    tip.style.left = `${left + window.scrollX}px`;
    tip.style.top = `${(below ? box.bottom + 5 : box.top - tip.offsetHeight - 5) + window.scrollY}px`;
}

function hide() {
    current = null;
    if (tip) tip.hidden = true;
}

export function initCourseTips() {
    if (tip) return;
    tip = el('div', { id: 'courseTip', role: 'tooltip', hidden: true });
    document.body.append(tip);
    tip.addEventListener('mouseenter', () => clearTimeout(hideTimer));
    tip.addEventListener('mouseleave', () => { hideTimer = setTimeout(hide, 200); });

    document.addEventListener('mouseover', event => {
        const target = event.target.closest?.('[data-course]');
        if (!target || target === current) return;
        clearTimeout(hideTimer);
        clearTimeout(showTimer);
        showTimer = setTimeout(() => show(target), 150);
    });
    document.addEventListener('mouseout', event => {
        const target = event.target.closest?.('[data-course]');
        if (!target || target.contains(event.relatedTarget)) return;
        clearTimeout(showTimer);
        if (!tip.contains(event.relatedTarget)) hideTimer = setTimeout(hide, 250);
    });
    document.addEventListener('scroll', hide, { passive: true });
}

// ---------- prerequisite box ----------

const VERDICT = {
    done: ['✔', 'You have the prerequisites.'],
    progress: ['◐', 'You will have the prerequisites once your in-progress courses are done.'],
    unknown: ['?', 'Some conditions can\'t be checked automatically; see below.'],
    missing: ['✖', 'You are missing prerequisites.'],
};
const STATUS_TEXT = { done: 'completed', progress: 'in your plan before this term', missing: 'not in your plan before this term' };

/**
 * The calendar's prerequisite text with each course marked done / in progress / missing.
 * target: {year, semester} the course would be taken in, or null.
 */
export function prereqBox(text, courses, target = null) {
    if (!text) return el('div', { class: 'prereq-box none' }, 'No prerequisites listed.');
    const result = checkPrereqs(text, courses, target);
    const [icon, sentence] = VERDICT[result.verdict];
    const classFor = code => `pre-${result.statuses.get(code) ?? 'missing'}`;
    const box = el('div', { class: `prereq-box ${result.verdict}` },
        el('p', { class: 'verdict' }, el('span', { class: 'verdict-icon' }, icon), ' ', sentence),
        el('p', { class: 'prereq-text' }, el('b', {}, 'Prerequisites: '), ...linkify(text, classFor)),
        result.grades.length ? el('p', { class: 'prereq-extra' }, `Minimum grades apply (${result.grades.join('; ')}). Check your grades in Carleton Central.`) : null,
        result.verdict !== 'done' && result.conditions.length
            ? el('p', { class: 'prereq-extra' }, `Can't check: ${result.conditions.join('; ')}.`) : null,
    );
    box.querySelectorAll('[data-course]').forEach(a => {
        a.dataset.tipNote = STATUS_TEXT[result.statuses.get(a.dataset.course) ?? 'missing'];
    });
    return box;
}
