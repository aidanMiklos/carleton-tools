export const MAX_YEARS = 6;
export const YEARS = Array.from({ length: MAX_YEARS }, (_, i) => String(i + 1));
export const SEMESTERS = ['Fall', 'Winter', 'Summer'];

// Order of semesters within an academic year, and their row offset in the graph.
export const SEMESTER_ORDER = { Fall: 1, Winter: 2, Summer: 3 };
export const SEMESTER_LEVEL_OFFSET = { Fall: 0, Winter: 0.3, Summer: 0.6 };

export const CATEGORIES = {
    program: { label: 'Program', longLabel: 'Program (COMP, MATH, STAT)', color: '#e91c24' },
    breadth: { label: 'Breadth', longLabel: 'Breadth Elective', color: '#1a1a1a' },
    free: { label: 'Free', longLabel: 'Free Elective', color: '#6b6b6b' },
};
export const DEFAULT_COLOR = '#9a9a9a';

// Carleton's 12-point scale.
export const GRADE_POINTS = {
    'A+': 12, 'A': 11, 'A-': 10,
    'B+': 9, 'B': 8, 'B-': 7,
    'C+': 6, 'C': 5, 'C-': 4,
    'D+': 3, 'D': 2, 'D-': 1,
    'F': 0,
};
export const GRADES = [...Object.keys(GRADE_POINTS), 'N/A'];

export const DEFAULT_REQUIREMENTS = {
    totalCreditsRequired: 20,
    programCreditsRequired: 13,
    breadthCreditsRequired: 3,
    freeCreditsRequired: 4,
};
