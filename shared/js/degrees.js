// Degree requirements scraped from Carleton's undergraduate calendar (scraper/programs.py),
// and a best-effort check of a plan against them.
import { compactCode } from './data.js';

const ROOT = new URL('../../data/programs/', import.meta.url);
const cache = new Map();

function getJson(path) {
    if (!cache.has(path)) {
        cache.set(path, fetch(new URL(path, ROOT)).then(r => {
            if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
            return r.json();
        }).catch(error => { cache.delete(path); throw error; }));
    }
    return cache.get(path);
}

/** [{id, name, credits, program, slug, url}] or [] if none have been scraped. */
export const getDegreeIndex = () => getJson('index.json').catch(() => []);
export const getDegree = id => (id ? getJson(`${encodeURIComponent(id)}.json`).catch(() => null) : Promise.resolve(null));

export async function searchDegrees(query, limit = 12) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const index = await getDegreeIndex();
    return index.filter(d => {
        const text = `${d.name} ${d.program}`.toLowerCase();
        return words.every(w => text.includes(w));
    }).slice(0, limit);
}

// ---------------------------------------------------------------- evaluation

const NOT_SUBJECTS = new Set(['CGPA', 'AND', 'OR', 'THE', 'FROM', 'WITH', 'NOT', 'ONE', 'TWO', 'BIT', 'OSAP', 'ESL']);
const LEVEL_RE = /\b(\d)000([- ]level| level)?\b/g;

/** What a text requirement like "1.0 credit in COMP at the 3000 level or above" accepts. */
export function textRule(text) {
    const lower = text.toLowerCase();
    if (/free elective/.test(lower)) return { any: true };
    if (/breadth/.test(lower)) return { category: 'breadth' };
    const subjects = [...text.matchAll(/\b([A-Z]{3,4})\b/g)].map(m => m[1]).filter(s => !NOT_SUBJECTS.has(s));
    const levels = [...text.matchAll(LEVEL_RE)].map(m => Number(m[1]));
    if (!subjects.length && !levels.length) return null;
    const orAbove = /or (above|higher)/.test(lower);
    const negated = /\b(not in|other than|excluding|outside)\b/.test(lower);
    return {
        subjects: subjects.length && !negated ? new Set(subjects) : null,
        excluded: subjects.length && negated ? new Set(subjects) : null,
        minLevel: levels.length ? Math.min(...levels) : null,
        exactLevels: levels.length && !orAbove ? new Set(levels) : null,
    };
}

function ruleAccepts(rule, course) {
    if (rule.any) return true;
    if (rule.category) return course.category === rule.category;
    const match = course.code.match(/^([A-Z]{3,4})(\d)/);
    if (!match) return false;
    const [, subject, level] = match;
    if (rule.subjects && !rule.subjects.has(subject)) return false;
    if (rule.excluded && rule.excluded.has(subject)) return false;
    if (rule.exactLevels && !rule.exactLevels.has(Number(level))) return false;
    if (rule.minLevel && Number(level) < rule.minLevel) return false;
    return true;
}

const statusOf = course => (course ? (course.completed ? 'done' : 'planned') : 'missing');

/**
 * Match a plan's courses to a degree's requirements.
 * Named courses are matched first; text rules ("credits in COMP at the 4000 level",
 * "free electives") then take courses no other line used, in calendar order.
 */
export function evaluate(degree, courses) {
    const byCode = new Map(courses.map(c => [c.code, c]));
    const used = new Set();
    const take = code => {
        const course = byCode.get(compactCode(code));
        if (course && !used.has(course.code)) { used.add(course.code); return course; }
        return null;
    };

    const sections = degree.sections.map(section => ({
        ...section,
        groups: section.groups.map(group => ({ ...group, options: group.options.map(o => ({ ...o })), auto: [] })),
    }));

    // Pass 1: named courses (and their "or" alternatives; "and" partners must all be there).
    for (const group of sections.flatMap(s => s.groups)) {
        for (const option of group.options) {
            if (option.type !== 'course') continue;
            const alternatives = [option, ...(option.or ?? [])];
            const pick = alternatives.find(a => byCode.get(compactCode(a.code))?.completed && !used.has(compactCode(a.code)))
                ?? alternatives.find(a => byCode.has(compactCode(a.code)) && !used.has(compactCode(a.code)));
            option.match = pick ? take(pick.code) : null;
            option.partners = (option.and ?? []).map(p => ({ ...p, match: take(p.code) }));
            option.status = statusOf(option.match);
            if (option.match && option.partners.some(p => !p.match)) option.status = 'partial';
        }
    }

    // "Sufficient credits in free electives to make 20.0 credits": whatever the other lines leave.
    const allGroups = sections.flatMap(s => s.groups);
    const counted = allGroups.filter(g => !g.heading && !g.remainder);
    for (const group of allGroups.filter(g => g.remainder)) {
        group.credits = Math.max(0, (degree.credits ?? 0) - counted.reduce((n, g) => n + (g.credits ?? 0), 0));
    }

    // Pass 2: text rules soak up remaining courses, completed ones first.
    const leftovers = () => courses.filter(c => !used.has(c.code)).sort((a, b) => Number(b.completed) - Number(a.completed));
    for (const group of allGroups.filter(g => !g.heading)) {
        const texts = group.options.filter(o => o.type === 'text');
        const courseOptions = group.options.filter(o => o.type === 'course');
        const label = group.label ?? '';
        // The label only describes the line when it lists no courses ("1.5 credits in COMP at the 4000 level").
        const rules = [...(courseOptions.length ? [] : [label]), ...texts.filter(t => !t.connector).map(t => t.text)].map(textRule).filter(Boolean);
        if (!rules.length) continue;
        const named = courseOptions.filter(o => o.match).reduce((n, o) => n + o.match.credits, 0);
        let need = (group.credits ?? 0) - named;
        for (const course of leftovers()) {
            if (need <= 0) break;
            if (rules.some(rule => ruleAccepts(rule, course))) {
                used.add(course.code);
                group.auto.push(course);
                need -= course.credits;
            }
        }
    }

    // Totals per group and section.
    let done = 0, planned = 0;
    for (const section of sections) {
        section.done = 0;
        section.planned = 0;
        for (const group of section.groups) {
            const isNote = group.credits == null && !group.options.some(o => o.type === 'course') && !group.auto.length;
            if (isNote) {
                Object.assign(group, { required: 0, done: 0, planned: 0, status: 'note' });
                continue;
            }
            const matched = [
                ...group.options.filter(o => o.match).flatMap(o => [o.match, ...o.partners.map(p => p.match).filter(Boolean)]),
                ...group.auto,
            ];
            const doneCredits = matched.filter(c => c.completed).reduce((n, c) => n + c.credits, 0);
            const plannedCredits = matched.filter(c => !c.completed).reduce((n, c) => n + c.credits, 0);
            const required = group.credits ?? matched.reduce((n, c) => n + c.credits, 0);
            group.required = required;
            group.done = Math.min(doneCredits, required);
            group.planned = Math.min(plannedCredits, Math.max(0, required - group.done));
            group.status = group.done >= required && required > 0 ? 'done'
                : group.done + group.planned >= required && required > 0 ? 'planned'
                : group.done + group.planned > 0 ? 'partial' : 'missing';
            if (group.heading) continue;   // its sub-lines carry the credits
            section.done += group.done;
            section.planned += group.planned;
        }
        // A heading line ("7.5 credits in: the Specialization") sums its sub-lines.
        section.groups.forEach((group, i) => {
            if (!group.heading) return;
            const subs = [];
            for (const next of section.groups.slice(i + 1)) { if (!next.sub) break; subs.push(next); }
            group.done = subs.reduce((n, g) => n + g.done, 0);
            group.planned = subs.reduce((n, g) => n + g.planned, 0);
            group.status = subs.every(g => g.status === 'done') ? 'done'
                : subs.every(g => g.status === 'done' || g.status === 'planned') ? 'planned'
                : group.done + group.planned > 0 ? 'partial' : 'missing';
        });
        done += section.done;
        planned += section.planned;
    }
    const required = degree.credits ?? sections.reduce((n, s) => n + s.groups.filter(g => !g.heading).reduce((m, g) => m + g.required, 0), 0);
    const unused = courses.filter(c => !used.has(c.code));
    return { sections, required, done: Math.min(done, required), planned: Math.min(planned, required - Math.min(done, required)), unused };
}
