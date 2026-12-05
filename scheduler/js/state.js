// Scheduler settings, saved between visits. Section data itself is never stored:
// it's re-read from data/ so it stays current after a re-scrape.
import { load, save } from '../../shared/js/storage.js';
import { DAYS } from './solver.js';

const STORAGE_KEY = 'scheduler:v1';

export const defaultTimePrefs = () =>
    Object.fromEntries(DAYS.map(day => [day, { enabled: true, earliest: '08:00', latest: '22:00' }]));

const defaults = () => ({
    term: null,
    courses: [],   // [{code, title, professor}]
    locked: [],    // [{crn, code}]
    options: { preferProfessor: false, manual: false, excludeOnline: false, excludeFull: false },
    timePrefs: defaultTimePrefs(),
});

const saved = load(STORAGE_KEY, {});
export const state = {
    ...defaults(),
    ...saved,
    options: { ...defaults().options, ...saved.options },
    timePrefs: { ...defaultTimePrefs(), ...saved.timePrefs },
};

export const persist = () => save(STORAGE_KEY, state);

export function resetForTerm(term) {
    state.term = term;
    state.courses = [];
    state.locked = [];
    persist();
}

/** The shape written by "Export Settings" (and read back by "Import Settings"). */
export const exportable = () => ({ app: 'carleton-tools/scheduler', version: 2, ...state });

export function importSettings(data) {
    if (data?.app !== 'carleton-tools/scheduler') throw new Error('Not a scheduler settings file.');
    Object.assign(state, defaults(), {
        term: data.term,
        courses: Array.isArray(data.courses) ? data.courses : [],
        locked: Array.isArray(data.locked) ? data.locked : [],
        options: { ...defaults().options, ...data.options },
        timePrefs: { ...defaultTimePrefs(), ...data.timePrefs },
    });
    persist();
}
