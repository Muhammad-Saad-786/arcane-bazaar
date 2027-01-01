// Old tabs can request lazy modules removed by a newer deployment.
const missingAsset = /failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|unable to preload css for/i;

export function recoverRouteAsset(error, browser) {
  if (!missingAsset.test(error?.message) || browser.navigator.onLine === false) return false;
  try {
    const key = "zaza.routeRetry";
    const now = Date.now();
    if (now - Number(browser.sessionStorage.getItem(key)) < 60000) return false;
    browser.sessionStorage.setItem(key, String(now));
    browser.location.reload();
    return true;
  } catch {
    // Skip automatic recovery if the retry guard cannot be persisted.
    return false;
  }
}
