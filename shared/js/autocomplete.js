// One dropdown per input, attached once. getOptions(query) returns (or resolves to)
// [{value, label, hint?}] and is called on every keystroke, so it always sees current data.
import { el, debounce } from './dom.js';

/**
 * @param {HTMLInputElement} input
 * @param {(query: string) => Array|Promise<Array>} getOptions
 * @param {{multi?: boolean, onPick?: (value: string) => void, delay?: number}} options
 *   multi: the input holds a comma-separated list and only the last item is completed.
 */
export function attachAutocomplete(input, getOptions, { multi = false, onPick, delay = 0 } = {}) {
    const wrapper = input.parentElement;
    wrapper.classList.add('autocomplete');
    const list = el('ul', { class: 'autocomplete-list', role: 'listbox', hidden: true });
    wrapper.append(list);
    input.setAttribute('autocomplete', 'off');

    let items = [];
    let active = -1;
    let requestId = 0;

    const parts = () => input.value.split(',');
    const currentQuery = () => (multi ? parts().at(-1) : input.value).trim();

    function close() {
        list.hidden = true;
        list.replaceChildren();
        items = [];
        active = -1;
    }

    function pick(value) {
        if (multi) {
            const kept = parts().slice(0, -1).map(p => p.trim()).filter(Boolean);
            input.value = [...kept, value].join(', ');
        } else {
            input.value = value;
        }
        close();
        onPick?.(value);
    }

    function highlight(index) {
        active = (index + items.length) % items.length;
        [...list.children].forEach((li, i) => li.classList.toggle('active', i === active));
        list.children[active]?.scrollIntoView({ block: 'nearest' });
    }

    async function refresh() {
        const query = currentQuery();
        const id = ++requestId;
        const options = query ? await getOptions(query) : [];
        if (id !== requestId) return; // a newer keystroke won
        items = options;
        active = -1;
        list.replaceChildren(...options.map(option => el('li', {
            role: 'option',
            // mousedown fires before the input's blur, so the click isn't lost
            onmousedown: event => { event.preventDefault(); pick(option.value); },
        }, option.label ?? option.value, option.hint ? el('small', {}, option.hint) : null)));
        list.hidden = options.length === 0;
    }

    input.addEventListener('input', delay ? debounce(refresh, delay) : refresh);
    input.addEventListener('blur', close);
    input.addEventListener('keydown', event => {
        if (list.hidden || items.length === 0) return;
        if (event.key === 'ArrowDown') { event.preventDefault(); highlight(active + 1); }
        else if (event.key === 'ArrowUp') { event.preventDefault(); highlight(active - 1); }
        else if (event.key === 'Enter' && active >= 0) { event.preventDefault(); pick(items[active].value); }
        else if (event.key === 'Escape') close();
    });
}
