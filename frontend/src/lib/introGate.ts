/**
 * Tiny coordination point between the first-visit BrandIntro overlay and anything that should wait until it
 * has lifted (3D canvases: their context creation / shader compile would only compete with the intro animation
 * for the main thread, and nothing behind the overlay is visible anyway).
 */
let active = false;
let waiters: (() => void)[] = [];

export function setIntroActive(on: boolean) {
  active = on;
  if (!on && waiters.length) {
    const w = waiters;
    waiters = [];
    w.forEach((f) => f());
  }
}

export function isIntroActive() {
  return active;
}

/** Resolves immediately when no intro is showing, otherwise once it has been dismissed. */
export function whenIntroDone(): Promise<void> {
  return active ? new Promise((r) => waiters.push(r)) : Promise.resolve();
}
