import { byId, el } from '../../shared/js/dom.js';

export function openModal(id) {
    byId(id).hidden = false;
    byId(id).querySelector('input:not([disabled]), button')?.focus();
}

export function closeModal(id) {
    const modal = byId(id);
    modal.hidden = true;
    modal.querySelectorAll('.error').forEach(error => { error.hidden = true; });
}

/** lines: strings, or arrays of strings/nodes for one line. */
export function showMessage(...lines) {
    byId('messageContent').replaceChildren(...lines.map(line => el('p', {}, line)));
    openModal('messageModal');
}

export function showError(id, message) {
    const box = byId(id);
    box.textContent = message;
    box.hidden = false;
}

export function initModals() {
    document.querySelectorAll('.modal').forEach(modal => {
        modal.addEventListener('click', event => {
            if (event.target === modal || event.target.closest('[data-close]')) closeModal(modal.id);
        });
    });
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        document.querySelectorAll('.modal:not([hidden])').forEach(modal => closeModal(modal.id));
    });
}
