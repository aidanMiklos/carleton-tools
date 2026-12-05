// Shared top bar. Pages call renderNav('planner' | 'scheduler' | 'home').
import { el } from './dom.js';

const ROOT = new URL('../../', import.meta.url);
const TOOLS = [
    { id: 'planner', label: 'Degree Planner', path: 'planner/' },
    { id: 'scheduler', label: 'Timetable Scheduler', path: 'scheduler/' },
];

export function renderNav(active) {
    const nav = el('nav', { class: 'site-nav' },
        el('a', { class: 'brand', href: ROOT.href }, 'Carleton Tools'),
        el('div', { class: 'links' },
            TOOLS.map(tool => el('a', {
                href: new URL(tool.path, ROOT).href,
                class: tool.id === active ? 'active' : null,
                'aria-current': tool.id === active ? 'page' : null,
            }, tool.label)),
            el('a', { href: 'https://github.com/aidanMiklos/carleton-tools', target: '_blank', rel: 'noopener' }, 'Source'),
            el('a', { href: 'https://aidanmiklos.ca', target: '_blank', rel: 'noopener' }, 'aidanmiklos.ca'),
        ),
    );
    document.body.prepend(nav);
}
