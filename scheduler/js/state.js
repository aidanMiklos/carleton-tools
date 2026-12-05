// The scheduler's state is part of the shared plan (shared/js/plan.js), so the
// planner, the scheduler and the exported file all see the same thing.
//
// The course list is the plan itself: for a term the plan covers (start year set),
// it is the unfinished courses planned for that semester, and adding or removing
// a course here changes the plan. For any other term it is a scratch list kept
// with the scheduler's settings.
import * as Plan from '../../shared/js/plan.js';
import { compactCode, spacedCode } from '../../shared/js/data.js';
import { placementProblems } from '../../planner/js/validation.js';

const sched = () => Plan.getPlan().scheduler;

/** Live view of the settings. Mutate options/timePrefs/locked in place, then persist(). */
export const state = {
    get term() { return sched().term; },
    get options() { return sched().options; },
    get timePrefs() { return sched().timePrefs; },
    get locked() { return sched().locked; },
    /** [{code: "COMP 3004", title, professor}] */
    get courses() {
        const s = sched();
        const list = isLinked()
            ? Plan.coursesInTerm(s.term).filter(c => !c.completed).map(c => ({ code: spacedCode(c.code), title: c.name }))
            : s.courses;
        return list.map(c => ({ ...c, professor: s.professors[c.code] ?? null }));
    },
};

export const persist = () => Plan.update(() => {});

/** True when this term is a semester of the plan, so the course list is the plan's. */
export const isLinked = () => Boolean(Plan.semesterOf(sched().term));
export const linkedSemester = () => Plan.semesterOf(sched().term);

export function setTerm(term) {
    Plan.update(p => {
        if (p.scheduler.term !== term) p.scheduler.locked = [];
        p.scheduler.term = term;
    });
}

export function setProfessor(code, professor) {
    Plan.update(p => {
        if (professor) p.scheduler.professors[code] = professor;
        else delete p.scheduler.professors[code];
    });
}

/**
 * Where a course stands before adding it to this term:
 * 'new' | 'listed' | 'completed' | {moveFrom: planCourse}
 */
export function addStatus(code) {
    if (!isLinked()) return state.courses.some(c => c.code === spacedCode(code)) ? 'listed' : 'new';
    const where = linkedSemester();
    const entry = Plan.findCourse(compactCode(code));
    if (!entry) return 'new';
    if (entry.completed) return 'completed';
    if (entry.year === where.year && entry.semester === where.semester) return 'listed';
    return { moveFrom: entry };
}

/**
 * Add a course (data course {code, title, credits}) to this term. Returns problems
 * (strings) when the plan's prerequisite order would break; nothing is changed then.
 */
export function addCourse(course) {
    const code = spacedCode(course.code);
    if (!isLinked()) {
        Plan.update(p => { if (!p.scheduler.courses.some(c => c.code === code)) p.scheduler.courses.push({ code, title: course.title }); });
        return [];
    }
    const where = linkedSemester();
    const status = addStatus(code);
    if (status === 'listed' || status === 'completed') return [];
    const entry = status.moveFrom ?? {
        code: compactCode(code), name: course.title || '', prereqs: [], credits: course.credits || 0.5,
        category: 'program', grade: 'N/A', majorCGPA: /^COMP/.test(code), completed: false,
    };
    const problems = placementProblems(Plan.getCourses(), { ...entry, ...where });
    if (problems.length) return problems;
    Plan.update(p => {
        if (status.moveFrom) Object.assign(Plan.findCourse(entry.code), where);
        else p.courses.push({ ...entry, ...where });
    });
    return [];
}

/** Remove a course from this term (from the plan, when linked). */
export function removeCourse(code) {
    const compact = compactCode(code);
    Plan.update(p => {
        p.scheduler.locked = p.scheduler.locked.filter(l => l.code !== spacedCode(code));
        if (!isLinked()) {
            p.scheduler.courses = p.scheduler.courses.filter(c => c.code !== spacedCode(code));
            return;
        }
        p.courses = p.courses.filter(c => c.code !== compact);
        p.courses.forEach(c => { c.prereqs = c.prereqs.filter(x => x !== compact); });
    });
}

/**
 * Courses saved in the scheduler's own list before the plan covered this term (an old
 * scheduler, or the start year set later) join the plan's semester.
 */
export function absorbScratchList() {
    if (!isLinked() || !sched().courses.length) return [];
    const moved = [];
    for (const course of sched().courses) {
        if (addStatus(course.code) === 'new' && !addCourse(course).length) moved.push(course.code);
    }
    Plan.update(p => { p.scheduler.courses = []; });
    return moved;
}
