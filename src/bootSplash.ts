/** id of the boot splash in index.html. */
export const BOOT_SPLASH_ID = 'dhg-splash';

/**
 * Fades out and removes the boot splash once React has painted its first frame.
 * Idempotent and safe when the splash is missing (dev server HMR, tests, a page
 * whose CSS timeout already hid it).
 */
export const hideBootSplash = (doc: Document = document): void => {
  const splash = doc.getElementById(BOOT_SPLASH_ID);
  if (!splash || splash.classList.contains('dhg-splash-done')) return;
  const remove = () => splash.remove();
  // Two frames: the first lets React commit, the second lets the browser paint it.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    splash.classList.add('dhg-splash-done');
    splash.addEventListener('transitionend', remove, { once: true });
    // transitionend never fires if the CSS timeout already made it invisible.
    window.setTimeout(remove, 400);
  }));
};
