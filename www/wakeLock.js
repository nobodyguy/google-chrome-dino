// Keeps the screen from dimming or locking while the game is open, so it stays on between
// attempts on the hangboard. The browser drops the lock whenever the page is hidden, so it is
// requested again each time the page becomes visible.
let wake_lock = null;
let requesting = false;

async function request_wake_lock() {
    if (wake_lock || requesting || document.visibilityState !== 'visible') {
        return;
    }

    requesting = true;
    try {
        wake_lock = await navigator.wakeLock.request('screen');
        wake_lock.addEventListener('release', () => {
            wake_lock = null;
        });
    } catch (error) {
        // Refused, e.g. in battery saver mode or before the first tap: tried again on the next one
        console.warn('Screen wake lock unavailable:', error.message);
    } finally {
        requesting = false;
    }
}

export function keepScreenAwake() {
    if (!('wakeLock' in navigator)) {
        return;
    }

    request_wake_lock();
    document.addEventListener('visibilitychange', request_wake_lock);
    // Some browsers only grant the lock after a user gesture
    document.addEventListener('click', request_wake_lock);
    document.addEventListener('touchstart', request_wake_lock, { passive: true });
}
