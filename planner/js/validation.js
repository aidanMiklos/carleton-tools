// Prerequisite rules shared by adding, editing and drag-and-drop.
import { SEMESTER_ORDER } from '../../shared/js/constants.js';

export const semesterIndex = (year, semester) => parseInt(year, 10) * 10 + (SEMESTER_ORDER[semester] ?? 0);

/** True if some prerequisite chain starting from `prereqs` leads back to `code`. */
function createsCycle(courses, code, prereqs) {
    const byCode = new Map(courses.map(course => [course.code, course]));
    const seen = new Set();
    const stack = [...prereqs];
    while (stack.length) {
        const current = stack.pop();
        if (current === code) return true;
        if (seen.has(current)) continue;
        seen.add(current);
        stack.push(...(byCode.get(current)?.prereqs ?? []));
    }
    return false;
}

/**
 * Problems with placing `candidate` (a course object, new or edited) in the plan.
 * Prerequisites not in the plan are allowed: they may have been taken elsewhere.
 */
export function placementProblems(courses, candidate) {
    const problems = [];
    const others = courses.filter(course => course.code !== candidate.code);
    const target = semesterIndex(candidate.year, candidate.semester);

    if (candidate.prereqs.includes(candidate.code)) {
        problems.push(`${candidate.code} can't be its own prerequisite.`);
    } else if (createsCycle(others, candidate.code, candidate.prereqs)) {
        problems.push('These prerequisites would create a loop.');
    }
    for (const prereq of others.filter(course => candidate.prereqs.includes(course.code))) {
        if (semesterIndex(prereq.year, prereq.semester) >= target) {
            problems.push(`Prerequisite ${prereq.code} is in ${prereq.semester} Year ${prereq.year}, which isn't earlier.`);
        }
    }
    for (const dependent of others.filter(course => course.prereqs.includes(candidate.code))) {
        if (semesterIndex(dependent.year, dependent.semester) <= target) {
            problems.push(`${dependent.code} needs ${candidate.code} first but is in ${dependent.semester} Year ${dependent.year}.`);
        }
    }
    return problems;
}
