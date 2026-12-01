/**
 * The website's loading screen lives in the page itself (public/index.html), outside the part the
 * app draws, so it's one unbroken animation from the first moment until the app is ready: nothing
 * is swapped, so nothing flashes. When the app is ready this fills its bar to the end from wherever
 * it has got to, then fades it out and removes it.
 */
const FINISH_MS = 300;
const FADE_MS = 220;

export function hasPageLoader() {
  return typeof document !== 'undefined' && !!document.getElementById('md-boot');
}

let finishing = false;

export function finishPageLoader(done: () => void) {
  const boot = typeof document !== 'undefined' ? document.getElementById('md-boot') : null;
  if (!boot) { done(); return; }
  if (finishing) return;
  finishing = true;
  // hold each moving part exactly where it is, then glide it to the end of the bar
  const glide = (selector: string, to: string) => {
    const el = boot.querySelector<HTMLElement>(selector);
    if (!el) return;
    const now = getComputedStyle(el).transform;
    el.style.animation = 'none';
    el.style.transform = now === 'none' ? '' : now;
    void el.offsetWidth; // apply the held position before the transition starts
    el.style.transition = `transform ${FINISH_MS}ms cubic-bezier(0.2, 0.7, 0.3, 1)`;
    el.style.transform = to;
  };
  glide('.fill i', 'translateX(0)');
  glide('.roll', 'translateX(178px)');
  glide('.hop svg', 'rotate(1080deg)');
  setTimeout(() => {
    boot.style.transition = `opacity ${FADE_MS}ms ease-in`;
    boot.style.opacity = '0';
    boot.style.pointerEvents = 'none';
    setTimeout(() => { boot.remove(); done(); }, FADE_MS + 20);
  }, FINISH_MS + 40);
}
