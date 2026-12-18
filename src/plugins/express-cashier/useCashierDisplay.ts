import {useEffect, useRef} from 'react';

async function lockLandscape() {
  try {
    const orientation = screen.orientation as ScreenOrientation & {lock?: (mode: string) => Promise<void>};
    await orientation?.lock?.('landscape');
  } catch { /* The portrait guard remains available without orientation lock. */ }
}

// Mounted only inside the verified register. Never intercept or replay a sale action.
export function useCashierDisplay(cashier: boolean) {
  const manualExit = useRef(false);
  const pending = useRef(false);
  const active = useRef(false);
  const ownsFullscreen = useRef(false);

  async function enter() {
    if (pending.current || document.fullscreenElement || document.fullscreenEnabled === false ||
        !document.documentElement.requestFullscreen) return;
    pending.current = true;
    try {
      await document.documentElement.requestFullscreen();
      if (!active.current) {
        if (document.fullscreenElement === document.documentElement) await document.exitFullscreen();
        return;
      }
      ownsFullscreen.current = true;
      await lockLandscape();
    } catch { /* A browser may require another gesture or deny fullscreen. */ }
    finally { pending.current = false; }
  }

  useEffect(() => {
    active.current = true;
    if (cashier) {
      void lockLandscape();
      // Login can finish after transient activation expires. In that case wait for a tap.
      if (!navigator.userActivation || navigator.userActivation.isActive) void enter();
    }
    let armed = cashier;
    const resume = () => { if (!document.hidden) armed = cashier; };
    const gesture = (event: Event) => {
      if (!armed || manualExit.current || document.hidden || !event.isTrusted ||
          (event.target instanceof Element && event.target.closest('[data-fullscreen-toggle],[role="dialog"],input,textarea,select,a'))) return;
      if (event instanceof KeyboardEvent && !['Enter', ' '].includes(event.key)) return;
      if (pending.current || (navigator.userActivation && !navigator.userActivation.isActive)) return;
      armed = false;
      if (document.fullscreenElement) void lockLandscape();
      else void enter();
    };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('pageshow', resume);
    document.addEventListener('click', gesture, true);
    document.addEventListener('keydown', gesture, true);
    return () => {
      active.current = false;
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('click', gesture, true);
      document.removeEventListener('keydown', gesture, true);
      if (cashier || ownsFullscreen.current) {
        try { screen.orientation?.unlock?.(); } catch { /* Platform has no lock support. */ }
      }
      if (ownsFullscreen.current && document.fullscreenElement === document.documentElement)
        void document.exitFullscreen().catch(() => {});
      ownsFullscreen.current = false;
    };
  }, [cashier]);

  return () => {
    manualExit.current = Boolean(document.fullscreenElement);
    if (manualExit.current) void document.exitFullscreen().catch(() => {});
    else void enter();
  };
}
