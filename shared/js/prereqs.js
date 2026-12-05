// Read Carleton's prerequisite text ("COMP 2402 and one of (COMP 2804 or COMP 3805)")
// into an and/or tree, and check it against the plan.
//
// Precedence follows the calendar's habits: ", and" / ", or" / ";" split first, then
// "and", then "or", with parentheses grouping. Phrases that aren't course codes
// ("permission of the Department", "fourth-year standing") become notes that can't be
// checked automatically.

const CODE = /\b([A-Z]{3,4})\s?(\d{4})\b/g;
const SEMESTER_ORDER = { Fall: 0, Winter: 1, Summer: 2 };

/** Strip the parts that don't change which courses are needed, keeping them as notes. */
function normalize(text) {
    const notes = [];
    let s = ` ${text} `
        .replace(/\(no longer offered\)/gi, '')
        .replace(/\b[ivx]+\)\s*/gi, '')                               // "i) ... ii) ..."
        .replace(/\b(with )?(a |the )?(minimum )?grade of ([A-D][+-]?|\d+)( or (higher|better))?( in)?(?=[\s,;.)]|$)/gi, (m) => {
            notes.push(m.trim().replace(/\s+in$/i, ''));
            return ' ';
        })
        .replace(/\bone of\b/gi, ' ')
        .replace(/\s+/g, ' ');
    return { s: s.trim(), notes };
}

// ---------- parsing ----------

function splitTop(s, separators) {
    // Split on separators that are outside parentheses; returns [parts, joiner words].
    const parts = [], joins = [];
    let depth = 0, start = 0;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === '(') depth++;
        else if (s[i] === ')') depth = Math.max(0, depth - 1);
        else if (depth === 0) {
            for (const sep of separators) {
                if (s.slice(i, i + sep.text.length).toLowerCase() === sep.text) {
                    parts.push(s.slice(start, i));
                    joins.push(sep.op);
                    i += sep.text.length - 1;
                    start = i + 1;
                    break;
                }
            }
        }
    }
    parts.push(s.slice(start));
    return [parts.map(p => p.trim()).filter((p, i, all) => p || i < all.length - 1), joins];
}

function stripParens(s) {
    s = s.trim();
    while (s.startsWith('(') && s.endsWith(')')) {
        let depth = 0, wraps = true;
        for (let i = 0; i < s.length - 1; i++) {
            if (s[i] === '(') depth++;
            else if (s[i] === ')') depth--;
            if (depth === 0) { wraps = false; break; }
        }
        if (!wraps) break;
        s = s.slice(1, -1).trim();
    }
    return s;
}

/** Combine parts joined by possibly different ops, left to right ("A, and B, or C"). */
function chain(parts, joins, parse) {
    let node = parse(parts[0]);
    for (let i = 1; i < parts.length; i++) {
        const next = parse(parts[i]);
        const op = joins[i - 1];
        node = node.op === op ? { op, items: [...node.items, next] } : { op, items: [node, next] };
    }
    return node;
}

function parseClause(s) {
    s = stripParens(s.replace(/^[,;\s]+|[,;\s]+$/g, ''));
    let [parts, joins] = splitTop(s, [{ text: ' and ', op: 'and' }]);
    if (parts.length > 1) return chain(parts, joins, parseClause);
    [parts, joins] = splitTop(s, [{ text: ' or ', op: 'or' }]);
    if (parts.length > 1) return chain(parts, joins, parseClause);
    [parts, joins] = splitTop(s, [{ text: ',', op: 'or' }]);      // "ASLA 1020, ASLA 1110"
    if (parts.length > 1 && parts.every(p => /^[A-Z]{3,4}\s?\d{4}$/.test(p))) return chain(parts, joins, parseClause);
    const codes = [...s.matchAll(CODE)].map(m => `${m[1]} ${m[2]}`);
    if (codes.length === 1 && s.replace(CODE, '').replace(/[^a-z]/gi, '').length < 3) return { course: codes[0] };
    if (codes.length) return { op: 'or', items: codes.map(course => ({ course })), text: s };
    return s ? { note: s } : null;
}

export function parsePrereqs(text) {
    if (!text) return null;
    const { s, notes } = normalize(text);
    const [parts, joins] = splitTop(s, [
        { text: '; and ', op: 'and' }, { text: '; or ', op: 'or' }, { text: ';', op: 'and' },
        { text: ', and ', op: 'and' }, { text: ', or ', op: 'or' },
    ]);
    const tree = chain(parts, joins, parseClause);
    return { tree, notes };
}

// ---------- checking against the plan ----------

const SCORE = { done: 3, progress: 2, unknown: 1, missing: 0 };
const BY_SCORE = ['missing', 'unknown', 'progress', 'done'];

/**
 * status of each course: 'done' (completed), 'progress' (in the plan before the target
 * term, not finished yet), 'missing' (not in the plan, or not before the target term).
 * target: {year, semester} to check against, or null to accept anything in the plan.
 */
export function courseStatus(code, courses, target) {
    const compact = code.replace(/\s+/g, '');
    const course = courses.find(c => c.code === compact);
    if (!course) return 'missing';
    if (course.completed) return 'done';
    if (!target) return 'progress';
    const index = c => parseInt(c.year, 10) * 3 + SEMESTER_ORDER[c.semester];
    return index(course) < index(target) ? 'progress' : 'missing';
}

function evalNode(node, status) {
    if (!node) return 'unknown';
    if (node.course) return status(node.course);
    if (node.note) return 'unknown';
    const scores = node.items.map(item => SCORE[evalNode(item, status)]);
    return BY_SCORE[node.op === 'and' ? Math.min(...scores) : Math.max(...scores)];
}

const collectNotes = node => (!node ? [] : node.note ? [node.note] : node.items ? node.items.flatMap(collectNotes) : []);

/**
 * Check a course's prerequisite text against the plan.
 * Returns {verdict: 'done'|'progress'|'unknown'|'missing', statuses: Map(code -> status),
 *          grades: minimum-grade notes, conditions: things that can't be checked} or null.
 */
export function checkPrereqs(text, courses, target = null) {
    const parsed = parsePrereqs(text);
    if (!parsed) return null;
    const statuses = new Map();
    const status = code => {
        if (!statuses.has(code)) statuses.set(code, courseStatus(code, courses, target));
        return statuses.get(code);
    };
    const verdict = evalNode(parsed.tree, status);
    for (const m of text.matchAll(CODE)) status(`${m[1]} ${m[2]}`);
    return { verdict, statuses, grades: [...new Set(parsed.notes)], conditions: [...new Set(collectNotes(parsed.tree))] };
}
