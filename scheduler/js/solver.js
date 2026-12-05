// Finds conflict-free timetables. Pure functions over the scraper's section data,
// so it can run (and be tested) without a browser.

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

export const toMinutes = time => {
    const [h, m] = String(time).split(':').map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
};

export const isOnline = section => /online/i.test(section.mode);
export const isFull = section => /^full/i.test(section.status);

/** Lectures/seminars have letter-only section ids (A, B, W); tutorials and labs have digits (A1, B03, L2). */
const isPrimaryId = id => /^[A-Z]+$/.test(id);

// "Also register in" entries are usually bare ids ("A1"), sometimes prefixed with the course code.
const sectionIdOf = ref => String(ref).trim().split(/\s+/).at(-1).toUpperCase();

/**
 * Every valid way to take one course: a primary section plus one section from each
 * of its "also register in" groups.
 * @param {object} course  {code, sections: [...]}
 * @param {(section) => boolean} allowed  filter (time windows, online, full, professor...)
 * @param {{professor?: string, lockedCrns?: Set<string>}} options
 * @returns {object[][]}  list of options, each a list of sections
 */
export function courseOptions(course, allowed, { professor = null, lockedCrns = new Set() } = {}) {
    const byId = new Map(course.sections.map(s => [s.section, s]));
    let primaries = course.sections.filter(s => isPrimaryId(s.section));
    if (primaries.length === 0) primaries = course.sections; // tutorial-only offerings

    const options = [];
    for (const primary of primaries) {
        if (!allowed(primary)) continue;
        if (professor && primary.instructor !== professor) continue;

        let groups = (primary.alsoRegister ?? [])
            .map(group => group.map(sectionIdOf).map(id => byId.get(id)).filter(Boolean))
            .filter(group => group.length > 0);
        if (groups.length === 0) {
            // Some listings only record the link on the tutorial side.
            const linked = course.sections.filter(s => s !== primary && !isPrimaryId(s.section)
                && (s.alsoRegister ?? []).flat().map(sectionIdOf).includes(primary.section));
            if (linked.length) groups = [linked];
        }
        groups = groups.map(group => group.filter(allowed));
        if (groups.some(group => group.length === 0)) continue; // a required component has no usable section

        for (const combo of cartesian(groups)) {
            const option = [primary, ...combo];
            if (!internallyConsistent(option)) continue;
            options.push(option);
        }
    }
    // If the user locked sections of this course, keep only options that include all of them.
    const locked = course.sections.filter(s => lockedCrns.has(s.crn)).map(s => s.crn);
    return locked.length ? options.filter(o => locked.every(crn => o.some(s => s.crn === crn))) : options;
}

function* cartesian(groups, i = 0, picked = []) {
    if (i === groups.length) { yield picked; return; }
    for (const item of groups[i]) yield* cartesian(groups, i + 1, [...picked, item]);
}

const internallyConsistent = sections => !sections.some((a, i) => sections.slice(i + 1).some(b => sectionsConflict(a, b)));

function datesOverlap(a, b) {
    if (!a.start || !a.end || !b.start || !b.end) return true; // unknown dates: assume they overlap
    return a.start <= b.end && b.start <= a.end;
}

export function sectionsConflict(a, b) {
    if (!datesOverlap(a, b)) return false; // e.g. early- and late-summer halves
    for (const m of a.meetings) {
        for (const n of b.meetings) {
            if (m.day !== n.day) continue;
            if (toMinutes(m.start) < toMinutes(n.end) && toMinutes(n.start) < toMinutes(m.end)) return true;
        }
    }
    return false;
}

/** Filter built from the user's settings. timePrefs: {Mon: {enabled, earliest: "08:00", latest: "20:00"}, ...} */
export function makeFilter({ timePrefs = {}, excludeOnline = false, excludeFull = false } = {}) {
    return section => {
        if (excludeOnline && isOnline(section)) return false;
        if (excludeFull && isFull(section)) return false;
        return section.meetings.every(m => {
            const pref = timePrefs[m.day];
            if (!pref) return true; // weekends / days without settings
            if (!pref.enabled) return false;
            const earliest = toMinutes(pref.earliest) ?? 0;
            const latest = toMinutes(pref.latest) ?? 24 * 60;
            return toMinutes(m.start) >= earliest && toMinutes(m.end) <= latest;
        });
    };
}

/** Lower is better: fewer days on campus, then less idle time between classes, then later starts. */
export function scoreSchedule(sections) {
    const byDay = new Map();
    for (const s of sections) {
        for (const m of s.meetings) {
            if (!byDay.has(m.day)) byDay.set(m.day, []);
            byDay.get(m.day).push([toMinutes(m.start), toMinutes(m.end)]);
        }
    }
    let gaps = 0, earlyStarts = 0;
    for (const blocks of byDay.values()) {
        blocks.sort((a, b) => a[0] - b[0]);
        for (let i = 1; i < blocks.length; i++) gaps += Math.max(0, blocks[i][0] - blocks[i - 1][1]);
        earlyStarts += Math.max(0, 10 * 60 - blocks[0][0]);
    }
    return { days: byDay.size, gaps, earlyStarts };
}

/** The first overlapping meeting of two sections, as {day, a: meeting, b: meeting}, or null. */
export function firstOverlap(a, b) {
    if (!datesOverlap(a, b)) return null;
    for (const m of a.meetings) {
        for (const n of b.meetings) {
            if (m.day === n.day && toMinutes(m.start) < toMinutes(n.end) && toMinutes(n.start) < toMinutes(m.end)) return { day: m.day, a: m, b: n };
        }
    }
    return null;
}

const optionsClash = (x, y) => x.some(s => y.some(t => sectionsConflict(s, t)));

/** Depth-first search over courses' options; calls visit(chosen) per timetable, stops when it returns true. */
function searchOptions(perCourse, fixed, visit) {
    const chosen = [...fixed];
    let stop = false;
    (function search(i) {
        if (i === perCourse.length) { stop = visit([...chosen]) === true; return; }
        for (const option of perCourse[i].options) {
            if (option.some(s => chosen.some(c => sectionsConflict(s, c)))) continue;
            chosen.push(...option);
            search(i + 1);
            chosen.length -= option.length;
            if (stop) return;
        }
    })(0);
}

const feasible = (perCourse, fixed) => {
    let ok = false;
    searchOptions([...perCourse].sort((a, b) => a.options.length - b.options.length), fixed, () => (ok = true));
    return ok;
};

/**
 * Why no timetable exists, when every course has usable sections on its own.
 * Returns {
 *   pairs: [{codes: [a, b], example: {a: section, b: section, day, start, end}|null}]  courses (or locked
 *          sections) that can never be taken together,
 *   droppable: [code]  courses that, if removed, let everything else fit,
 * }
 */
export function explainConflicts(courses, settings = {}) {
    const { lockedSections = [], professors = {} } = settings;
    const allowed = makeFilter(settings);
    const lockedCrns = new Set(lockedSections.map(s => s.crn));
    const scheduledCodes = new Set(courses.map(c => c.code));
    const perCourse = courses.map(course => ({
        code: course.code,
        options: courseOptions(course, allowed, { professor: professors[course.code], lockedCrns }),
    }));
    // Locked sections of courses that aren't being scheduled act like single-option courses.
    for (const section of lockedSections.filter(s => !scheduledCodes.has(s.code))) {
        perCourse.push({ code: `${section.code} ${section.section} (locked)`, options: [[section]] });
    }

    const pairs = [];
    for (let i = 0; i < perCourse.length; i++) {
        for (let j = i + 1; j < perCourse.length; j++) {
            const A = perCourse[i], B = perCourse[j];
            if (A.options.some(x => B.options.some(y => !optionsClash(x, y)))) continue;
            // Every combination clashes: show one overlap, from the first options of each.
            let example = null;
            outer: for (const x of A.options) for (const y of B.options) for (const s of x) for (const t of y) {
                const hit = firstOverlap(s, t);
                if (hit) { example = { a: s, b: t, day: hit.day, aTime: `${hit.a.start}–${hit.a.end}`, bTime: `${hit.b.start}–${hit.b.end}` }; break outer; }
            }
            pairs.push({ codes: [A.code, B.code], example });
        }
    }
    const droppable = perCourse
        .filter(c => !c.code.endsWith('(locked)'))
        .filter(c => feasible(perCourse.filter(other => other !== c), []))
        .map(c => c.code);
    return { pairs, droppable };
}

const compareScores = (a, b) => a.days - b.days || a.gaps - b.gaps || a.earlyStarts - b.earlyStarts;

/**
 * @param {object[]} courses  course objects from the data
 * @param {{lockedSections?: object[], professors?: Record<string,string>, limit?: number,
 *          searchCap?: number} & Parameters<typeof makeFilter>[0]} settings
 * @returns {{schedules: {sections: object[], score: object}[], unschedulable: string[], truncated: boolean}}
 */
export function findSchedules(courses, settings = {}) {
    const { lockedSections = [], professors = {}, limit = 10, searchCap = 5000 } = settings;
    const allowed = makeFilter(settings);
    const lockedCrns = new Set(lockedSections.map(s => s.crn));
    const scheduledCodes = new Set(courses.map(c => c.code));
    // Locked sections of courses that aren't being auto-scheduled are fixed in place.
    const fixed = lockedSections.filter(s => !scheduledCodes.has(s.code));

    const perCourse = courses.map(course => ({
        code: course.code,
        options: courseOptions(course, allowed, { professor: professors[course.code], lockedCrns }),
    }));
    const unschedulable = perCourse.filter(c => c.options.length === 0).map(c => c.code);
    if (unschedulable.length || !internallyConsistent(fixed)) {
        return { schedules: [], unschedulable, truncated: false };
    }

    // Most constrained course first keeps the search small.
    perCourse.sort((a, b) => a.options.length - b.options.length);
    const found = [];
    let truncated = false;
    const chosen = [...fixed];

    (function search(i) {
        if (found.length >= searchCap) { truncated = true; return; }
        if (i === perCourse.length) {
            found.push([...chosen]);
            return;
        }
        for (const option of perCourse[i].options) {
            if (option.some(s => chosen.some(c => sectionsConflict(s, c)))) continue;
            chosen.push(...option);
            search(i + 1);
            chosen.length -= option.length;
            if (truncated) return;
        }
    })(0);

    const schedules = found
        .map(sections => ({ sections, score: scoreSchedule(sections) }))
        .sort((a, b) => compareScores(a.score, b.score))
        .slice(0, limit);
    return { schedules, unschedulable: [], truncated };
}
