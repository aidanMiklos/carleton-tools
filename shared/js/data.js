// Read-only access to the course data the scraper writes into data/.

const DATA_ROOT = new URL('../../data/', import.meta.url);
const cache = new Map();

async function getJson(path) {
    if (!cache.has(path)) {
        cache.set(path, fetch(new URL(path, DATA_ROOT)).then(response => {
            if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
            return response.json();
        }));
    }
    try {
        return await cache.get(path);
    } catch (error) {
        cache.delete(path); // let a later call retry
        throw error;
    }
}

/** "comp2402", "COMP 2402" -> "COMP 2402" (the data's format). */
export function spacedCode(code) {
    const match = String(code).toUpperCase().replace(/\s+/g, '').match(/^([A-Z]{3,4})(\d{4}[A-Z]?)$/);
    return match ? `${match[1]} ${match[2]}` : String(code).toUpperCase().trim();
}

/** "COMP 2402" -> "COMP2402" (the planner's format). */
export function compactCode(code) {
    return String(code).toUpperCase().replace(/\s+/g, '');
}

/** [{code: "202710", name: "Winter 2027", subjects: [...]}, ...], newest first. */
export const getTerms = () => getJson('terms.json').catch(() => []);

/** [[code, title], ...] for every course offered in a term. */
export const getTermIndex = term => getJson(`${term}/index.json`);

export const getSubject = (term, subject) => getJson(`${term}/${subject}.json`);

export async function getCourse(term, code) {
    const spaced = spacedCode(code);
    try {
        const subject = await getSubject(term, spaced.split(' ')[0]);
        return subject.courses.find(course => course.code === spaced) ?? null;
    } catch {
        return null;
    }
}

/** Newest known title/credits/prereqs for a course, from any scraped term. */
export async function getCatalogEntry(code) {
    const spaced = spacedCode(code);
    try {
        const subject = await getJson(`catalog/${spaced.split(' ')[0]}.json`);
        return subject[spaced] ?? null;
    } catch {
        return null;
    }
}

/** Search every scraped term's index; returns unique [code, title] pairs. */
export async function searchCourses(query, limit = 10) {
    const needle = query.toUpperCase().replace(/\s+/g, '');
    if (needle.length < 2) return [];
    const terms = await getTerms();
    const indexes = await Promise.all(terms.map(term => getTermIndex(term.code).catch(() => [])));
    const seen = new Map();
    for (const index of indexes) {
        for (const [code, title] of index) {
            if (seen.has(code)) continue;
            if (compactCode(code).includes(needle) || title.toUpperCase().replace(/\s+/g, '').includes(needle)) {
                seen.set(code, title);
            }
        }
    }
    return [...seen].sort(([a], [b]) => {
        const aPrefix = compactCode(a).startsWith(needle), bPrefix = compactCode(b).startsWith(needle);
        return aPrefix === bPrefix ? a.localeCompare(b) : aPrefix ? -1 : 1;
    }).slice(0, limit);
}

const TERM_SUFFIX = { Winter: '10', Summer: '20', Fall: '30' };

/** Planner semester -> Carleton term code. Year 2 Winter of a degree started fall 2024 -> "202610". */
export function termCodeFor(startYear, year, semester) {
    if (!startYear || !(semester in TERM_SUFFIX)) return null;
    const calendarYear = Number(startYear) + parseInt(year, 10) - (semester === 'Fall' ? 1 : 0);
    return `${calendarYear}${TERM_SUFFIX[semester]}`;
}
