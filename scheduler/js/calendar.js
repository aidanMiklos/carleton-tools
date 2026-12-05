// Weekly calendar: Mon-Fri, 08:00-22:00.
import { el } from '../../shared/js/dom.js';
import { DAYS, toMinutes, isOnline, sectionsConflict } from './solver.js';

const START_HOUR = 8;
const END_HOUR = 22;
const HOUR_HEIGHT = 40; // px, matches .time-labels / .day-column in scheduler.css

export const PALETTE = ['#e91c24', '#1a1a1a', '#1f5fbf', '#2e7d32', '#c77700', '#6a3d9a', '#00838f', '#8d6e63', '#5c6b7a', '#ad1457'];

export function initCalendar(head, timeLabels, grid) {
    head.append(...DAYS.map(day => el('div', {}, day.toUpperCase())));
    timeLabels.replaceChildren(...Array.from({ length: END_HOUR - START_HOUR }, (_, i) => el('div', {}, `${START_HOUR + i}:00`)));
    grid.replaceChildren(...DAYS.map(day => el('div', {
        class: 'day-column', dataset: { day }, style: `height:${(END_HOUR - START_HOUR) * HOUR_HEIGHT}px`,
    })));
}

const meetingText = section => section.meetings.map(m => `${m.day} ${m.start}-${m.end}`).join(', ');

/**
 * @param {object[]} sections  sections to draw (each has .code)
 * @param {Set<string>} lockedCrns
 * @param {(code) => string} colorOf
 */
export function renderCalendar(grid, unscheduledBox, sections, lockedCrns, colorOf) {
    const clashing = new Set(sections.filter(a => sections.some(b => b.code !== a.code && sectionsConflict(a, b))).map(s => s.crn));
    grid.querySelectorAll('.event').forEach(event => event.remove());
    const unscheduled = [];

    for (const section of sections) {
        const onGrid = section.meetings.filter(m => DAYS.includes(m.day));
        if (onGrid.length === 0 || onGrid.length < section.meetings.length) unscheduled.push(section);
        for (const meeting of onGrid) {
            const top = (toMinutes(meeting.start) - START_HOUR * 60) / 60 * HOUR_HEIGHT;
            const height = (toMinutes(meeting.end) - toMinutes(meeting.start)) / 60 * HOUR_HEIGHT;
            if (top < 0 || height <= 0) { unscheduled.push(section); continue; }
            grid.querySelector(`.day-column[data-day="${meeting.day}"]`).append(el('div', {
                class: `event${lockedCrns.has(section.crn) ? ' locked' : ''}${clashing.has(section.crn) ? ' clash' : ''}`,
                style: `top:${top}px;height:${Math.max(height - 1, 20)}px;background:${colorOf(section.code)}`,
                'data-start': toMinutes(meeting.start), 'data-end': toMinutes(meeting.end),
                dataset: { course: section.code, tipNote: `Section ${section.section} · CRN ${section.crn} · ${section.instructor}` },
            },
                el('span', { class: 'time' }, `${meeting.start}-${meeting.end}`),
                el('span', { class: 'title' }, `${section.code} ${section.section}`),
                section.instructor,
            ));
        }
    }

    grid.querySelectorAll('.day-column').forEach(sideBySide);

    const unique = [...new Set(unscheduled)];
    unscheduledBox.replaceChildren(...(unique.length ? unique.map(section => el('div', {
        class: `event${lockedCrns.has(section.crn) ? ' locked' : ''}`, style: `background:${colorOf(section.code)}`,
        dataset: { course: section.code, tipNote: `Section ${section.section} · CRN ${section.crn}` },
    },
        el('span', { class: 'title' }, `${section.code} ${section.section}${isOnline(section) ? ' · Online' : ''}`),
        `${section.instructor} · ${section.meetings.length ? meetingText(section) : 'No set meeting time'}`,
    )) : [el('p', { class: 'muted small' }, 'Nothing here.')]));
}

/** Overlapping blocks in a day share its width instead of hiding each other. */
function sideBySide(column) {
    const events = [...column.querySelectorAll('.event')]
        .map(node => ({ node, start: Number(node.dataset.start), end: Number(node.dataset.end) }))
        .sort((a, b) => a.start - b.start);
    let cluster = [], clusterEnd = -1;
    const place = () => {
        const lanes = [];
        for (const event of cluster) {
            let lane = lanes.findIndex(end => end <= event.start);
            if (lane < 0) { lane = lanes.length; lanes.push(0); }
            lanes[lane] = event.end;
            event.lane = lane;
        }
        if (lanes.length < 2) return;
        for (const event of cluster) {
            const width = 100 / lanes.length;
            event.node.style.left = `calc(${event.lane * width}% + 2px)`;
            event.node.style.right = 'auto';
            event.node.style.width = `calc(${width}% - 4px)`;
        }
    };
    for (const event of events) {
        if (event.start >= clusterEnd && cluster.length) { place(); cluster = []; }
        cluster.push(event);
        clusterEnd = Math.max(clusterEnd, event.end);
    }
    if (cluster.length) place();
}
