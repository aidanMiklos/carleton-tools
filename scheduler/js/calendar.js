// Weekly calendar: Mon-Fri, 08:00-22:00.
import { el } from '../../shared/js/dom.js';
import { DAYS, toMinutes, isOnline } from './solver.js';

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
                class: `event${lockedCrns.has(section.crn) ? ' locked' : ''}`,
                style: `top:${top}px;height:${Math.max(height - 1, 20)}px;background:${colorOf(section.code)}`,
                title: `${section.code} ${section.section} · CRN ${section.crn} · ${section.instructor}`,
            },
                el('span', { class: 'time' }, `${meeting.start}-${meeting.end}`),
                el('span', { class: 'title' }, `${section.code} ${section.section}`),
                section.instructor,
            ));
        }
    }

    const unique = [...new Set(unscheduled)];
    unscheduledBox.replaceChildren(...(unique.length ? unique.map(section => el('div', {
        class: `event${lockedCrns.has(section.crn) ? ' locked' : ''}`, style: `background:${colorOf(section.code)}`,
    },
        el('span', { class: 'title' }, `${section.code} ${section.section}${isOnline(section) ? ' · Online' : ''}`),
        `${section.instructor} · ${section.meetings.length ? meetingText(section) : 'No set meeting time'}`,
    )) : [el('p', { class: 'muted small' }, 'Nothing here.')]));
}
