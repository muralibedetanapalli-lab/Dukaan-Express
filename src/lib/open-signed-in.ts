/**
 * Leave a login or signup page once the account is signed in, with a full page load. An in-app page change plus a refresh
 * clashes with the login page's own redirect for people already signed in (skipIfSignedIn) and can leave a blank screen.
 */
export function openSignedIn(path: string) {
  const to = new URL(path, window.location.origin);
  window.location.replace(to.origin === window.location.origin ? to.href : "/"); // only ever our own pages
}
