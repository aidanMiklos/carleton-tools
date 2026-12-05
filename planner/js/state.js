// The plan: courses + degree settings. Every change is saved to localStorage
// and announced to subscribers, which re-render the views.
import { load, save, remove } from '../../shared/js/storage.js';
import { DEFAULT_REQUIREMENTS } from './constants.js';

const STORAGE_KEY = 'planner:v1';

const emptyPlan = () => ({ courses: [], requirements: { ...DEFAULT_REQUIREMENTS }, startYear: null });

let plan = { ...emptyPlan(), ...load(STORAGE_KEY, {}) };
const listeners = new Set();

export const getPlan = () => plan;
export const getCourses = () => plan.courses;
export const getRequirements = () => plan.requirements;
export const findCourse = code => plan.courses.find(course => course.code === code);

export function subscribe(listener) {
    listeners.add(listener);
}

/** Apply a change, save it, and re-render. */
export function update(mutate) {
    mutate(plan);
    save(STORAGE_KEY, plan);
    listeners.forEach(listener => listener(plan));
}

export function replacePlan(next) {
    update(() => { plan = { ...emptyPlan(), ...next }; });
}

export function clearPlan() {
    remove(STORAGE_KEY);
    replacePlan(emptyPlan());
}
