const KEY = "lab-toolbox.staleReload";

/**
 * A tab left open across an update asks for screen files that no longer exist.
 * Reload to pick up the new version, at most once a minute so a lost connection
 * shows the error message instead of reloading forever.
 */
export function reloadOnStaleScreen(event: Event, reload: () => void = () => window.location.reload(), now = Date.now()): void {
  try {
    if (now - Number(sessionStorage.getItem(KEY) ?? 0) < 60_000) return;
    sessionStorage.setItem(KEY, String(now));
  } catch {
    return; // Without storage there is no way to stop a loop, so show the error.
  }
  event.preventDefault();
  reload();
}
