// Degree requirements view: the calendar's requirement lines as blocks, each
// course a chip coloured by whether it's done, planned or still missing.
import { el } from '../../shared/js/dom.js';
import { compactCode, spacedCode } from '../../shared/js/data.js';

const fmt = n => (Math.round(n * 10) / 10).toFixed(1);
const ICON = { done: '✔', planned: '◐', partial: '◔', missing: '○', note: 'ℹ' };
const STATUS_TEXT = { done: 'Done', planned: 'Planned', partial: 'Partly covered', missing: 'Not started', note: 'Note' };

/**
 * handlers: {onChoose(), onOpen(code), onAdd(code, title, credits)}
 */
export function renderRequirements(container, degree, evaluation, handlers, { loading = false, degreesAvailable = true } = {}) {
    if (loading) {
        container.replaceChildren(el('p', { class: 'muted' }, 'Loading degree requirements…'));
        return;
    }
    if (!degree) {
        container.replaceChildren(el('div', { class: 'empty-state' },
            el('p', {}, el('b', {}, 'Pick your degree to see its requirements.')),
            el('p', {}, degreesAvailable
                ? 'Every program in Carleton\'s undergraduate calendar is here. Your plan is checked against it as you go.'
                : 'Degree requirements haven\'t been downloaded from the calendar yet.'),
            degreesAvailable && el('p', {}, el('button', { class: 'btn btn-primary', onclick: handlers.onChoose }, 'Choose my degree…')),
        ));
        return;
    }

    const pct = evaluation.required ? Math.round((evaluation.done / evaluation.required) * 100) : 0;
    const pctPlanned = evaluation.required ? Math.round(((evaluation.done + evaluation.planned) / evaluation.required) * 100) : 0;
    container.replaceChildren(...[
        el('div', { class: 'req-head' },
            el('div', {},
                el('h3', {}, degree.name),
                el('p', { class: 'small muted' }, `${pct}% complete, ${pctPlanned}% covered once your planned courses are done. `,
                    el('a', { href: degree.url, target: '_blank', rel: 'noopener' }, 'Official calendar page ↗')),
            ),
            el('div', { class: 'req-legend small' },
                chipSample('done', 'Completed'), chipSample('planned', 'Planned'), chipSample('missing', 'Not in plan'), chipSample('auto', 'Counted automatically')),
        ),
        ...evaluation.sections.map(section => sectionBlock(section, handlers)),
        evaluation.unused.length ? el('div', { class: 'req-section' },
            el('h4', { class: 'req-section-title muted-title' }, 'Not counted toward any requirement above'),
            el('div', { class: 'req-group' }, el('div', { class: 'chips' }, evaluation.unused.map(c => planChip(c, 'auto', handlers)))),
        ) : null,
        el('p', { class: 'small muted req-note' },
            'Matching is automatic and approximate: lines like "credits in COMP at the 4000 level" are filled with courses no other line used. ',
            'Always confirm with an academic audit in Carleton Central.'),
    ].filter(Boolean));
}

function chipSample(kind, text) {
    return el('span', { class: 'legend-item' }, el('span', { class: `chip-swatch ${kind}` }), text);
}

function sectionBlock(section, handlers) {
    const required = section.credits ?? section.groups.filter(g => !g.heading).reduce((n, g) => n + g.required, 0);
    const donePct = required ? Math.min(100, (section.done / required) * 100) : 0;
    const plannedPct = required ? Math.min(100 - donePct, (section.planned / required) * 100) : 0;
    return el('div', { class: 'req-section' },
        el('h4', { class: 'req-section-title' },
            el('span', {}, section.title || 'Requirements'),
            el('span', { class: 'req-count' }, `${fmt(section.done)} done · ${fmt(section.planned)} planned / ${fmt(required)}`)),
        el('div', { class: 'progress thin' },
            el('div', { class: 'progress-bar completed', style: `width:${donePct}%` }),
            el('div', { class: 'progress-bar planned', style: `width:${plannedPct}%` })),
        section.groups.map(group => groupRow(group, handlers)),
    );
}

function groupRow(group, handlers) {
    const courseOptions = group.options.filter(o => o.type === 'course');
    const texts = group.options.filter(o => o.type === 'text' && !o.connector);
    const label = group.label ?? (courseOptions.length === 1 && !texts.length ? 'Required course' : '');
    const classes = ['req-group', group.status, group.sub && 'sub', group.heading && 'heading'].filter(Boolean).join(' ');
    return el('div', { class: classes },
        el('div', { class: 'req-label' },
            el('span', { class: `status-icon ${group.status}`, title: STATUS_TEXT[group.status] }, ICON[group.status]),
            el('span', {}, label.replace(/^\d+\.\s*/, '') || texts.map(t => t.text).join(' ')),
            group.status === 'note' ? el('span') : el('span', { class: 'req-credits' }, `${fmt(group.done + group.planned)} / ${fmt(group.required)}`),
        ),
        el('div', { class: 'chips' },
            courseOptions.map(option => optionChip(option, handlers)),
            label && texts.map(t => el('span', { class: 'req-text' }, t.text)),
            group.auto.map(course => planChip(course, 'auto', handlers)),
        ),
    );
}

function optionChip(option, handlers) {
    const alternatives = [option, ...(option.or ?? [])];
    const status = option.status;
    const matched = option.match;
    const shown = matched ? alternatives.find(a => compactCode(a.code) === matched.code) ?? option : option;
    const note = [
        option.or?.length ? `or ${option.or.map(a => a.code).join(' / ')}` : '',
        option.and?.length ? `with ${option.and.map(a => a.code).join(', ')}` : '',
        matched ? 'Click to edit it in your plan' : 'Click to add it to your plan',
    ].filter(Boolean).join(' · ');
    return el('button', {
        class: `chip ${status}`,
        type: 'button',
        dataset: { course: shown.code, tipNote: note },
        onclick: () => (matched ? handlers.onOpen(matched.code) : handlers.onAdd(option.code, option.title, option.credits)),
    },
        status === 'done' ? '✔ ' : status === 'missing' ? '+ ' : '',
        shown.code,
        !matched && option.or?.length ? el('span', { class: 'alt' }, ` / ${option.or.map(a => a.code).join(' / ')}`) : null,
        option.and?.length ? el('span', { class: 'alt' }, ` & ${option.and.map(a => a.code).join(' & ')}`) : null,
    );
}

function planChip(course, kind, handlers) {
    return el('button', {
        class: `chip ${kind} ${course.completed ? 'done' : 'planned'}`,
        type: 'button',
        dataset: { course: spacedCode(course.code), tipNote: 'Counted automatically · click to edit' },
        onclick: () => handlers.onOpen(course.code),
    }, course.completed ? '✔ ' : '', course.code);
}
