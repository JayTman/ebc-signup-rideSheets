// ============================================================
//  toast.js  –  Minimal self-contained toast notification, for the
//  standalone Ride Sheet Report. Deliberately NOT imported from
//  ../js/utils.js — this tool is its own standalone project.
// ============================================================

function getToastContainer() {
    const containerId = 'toast-container';
    let container = document.getElementById(containerId);
    if (!container) {
        container = document.createElement('div');
        container.id = containerId;
        container.className = 'fixed top-5 left-1/2 -translate-x-1/2 z-[100] flex flex-col items-center gap-2';
        document.body.appendChild(container);
    }
    return container;
}

export function showToast(msg, isError = true) {
    const toast = document.createElement('div');
    const colorClasses = isError
        ? 'bg-red-600 border-red-700 hover:bg-red-700 text-white'
        : 'bg-gray-700 border-gray-600 hover:bg-gray-600 text-white';
    toast.className =
        `${colorClasses} pl-5 pr-3 py-3 rounded-xl shadow-xl border flex items-center gap-3 text-sm w-[calc(100vw-2rem)] sm:w-auto max-w-md`;
    toast.innerHTML = `
        <span class="flex-grow">${msg}</span>
        <button type="button" aria-label="Dismiss"
            class="toast-dismiss-btn flex-shrink-0 p-1 -mr-1 rounded-lg hover:bg-black/20 transition-colors">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M6 18L18 6M6 6l12 12"></path>
            </svg>
        </button>
    `;
    toast.querySelector('.toast-dismiss-btn').addEventListener('click', () => toast.remove());
    getToastContainer().appendChild(toast);

    if (!isError) {
        setTimeout(() => toast.remove(), 4000);
    }
}
