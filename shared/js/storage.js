// Saved state lives in localStorage under one versioned key per tool.

const PREFIX = 'carleton-tools:';

export function load(key, fallback) {
    try {
        const raw = localStorage.getItem(PREFIX + key);
        return raw === null ? fallback : JSON.parse(raw);
    } catch {
        return fallback;
    }
}

export function save(key, value) {
    try {
        localStorage.setItem(PREFIX + key, JSON.stringify(value));
        return true;
    } catch (error) {
        console.warn(`Could not save ${key}:`, error);
        return false;
    }
}

export const storageKey = key => PREFIX + key;

export function remove(key) {
    localStorage.removeItem(PREFIX + key);
}

export function downloadJson(filename, value) {
    const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
}

export async function readJsonFile(file) {
    return JSON.parse(await file.text());
}
