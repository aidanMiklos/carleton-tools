// Page chrome shared by every tool: masthead, tab bar and footer.
// Pages call renderNav('home' | 'planner' | 'scheduler'); the page's own content is
// moved into the centred .page area. Modals stay outside so they can overlay everything.
import { el } from './dom.js';
import { initCourseTips } from './courseTips.js';

const ROOT = new URL('../../', import.meta.url);
const TABS = [
    { id: 'home', label: 'Home', path: '' },
    { id: 'planner', label: 'Degree Planner', path: 'planner/' },
    { id: 'scheduler', label: 'Timetable Scheduler', path: 'scheduler/' },
    { id: 'tips', label: 'Carleton Tips', path: 'tips/' },
];

const badge = (icon, text, red) => el('span', { class: `badge88${red ? ' red' : ''}` }, el('b', {}, icon), el('span', {}, text));

export function renderNav(active) {
    const today = new Date().toLocaleDateString('en-CA', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    const content = [...document.body.children].filter(node => !node.classList.contains('modal') && node.tagName !== 'SCRIPT');

    const site = el('div', { class: 'site' },
        el('header', {},
            el('div', { class: 'masthead' },
                el('img', { class: 'logo', src: new URL('shared/images/icon.svg', ROOT).href, alt: '', width: 40, height: 40 }),
                el('div', {},
                    el('a', { class: 'brand', href: ROOT.href }, 'Carleton Tools'),
                    el('span', { class: 'tagline' }, 'Planning tools for Carleton University students'),
                ),
                el('div', { class: 'today' }, today),
            ),
            el('nav', { class: 'tabs', 'aria-label': 'Tools' },
                TABS.map(tab => el('a', {
                    href: new URL(tab.path, ROOT).href,
                    class: tab.id === active ? 'active' : null,
                    'aria-current': tab.id === active ? 'page' : null,
                }, tab.label)),
                el('span', { class: 'spacer' }),
                el('a', { class: 'ext', href: 'https://github.com/aidanMiklos/carleton-tools' }, 'Source'),
                el('a', { class: 'ext', href: 'https://aidanmiklos.ca' }, 'aidanmiklos.ca'),
            ),
        ),
        el('div', { class: 'page' }, content),
        el('footer', { class: 'site-footer' },
            el('p', {}, 'Not affiliated with Carleton University. Timetables come from Carleton Central and degree requirements from the undergraduate calendar; both can be out of date, so always confirm with Carleton before registering.'),
            el('p', {}, el('a', { href: 'https://github.com/aidanMiklos/carleton-tools' }, 'Source code'), ' · ', el('a', { href: 'https://aidanmiklos.ca' }, 'aidanmiklos.ca')),
            el('div', { class: 'badges' },
                badge('✓', 'No account needed', true),
                badge('⌂', 'Saved in your browser'),
                badge('Ø', 'No ads, no tracking', true),
                badge('{}', 'Open source'),
            ),
        ),
    );
    document.body.prepend(site);
    initCourseTips();
}
