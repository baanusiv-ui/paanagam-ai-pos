import React, { useEffect, useState } from 'react';
import { Download, WifiOff } from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handlePrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handlePrompt);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handlePrompt);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return { isInstallable: !!deferredPrompt, isInstalled, isIOS, install };
}

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        onClick={install}
        className="flex items-center gap-1.5 rounded-lg bg-[#1E4D3B] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 transition whitespace-nowrap shrink-0"
      >
        <Download className="w-3.5 h-3.5" />
        Install App
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          onClick={() => setShowIOSGuide(true)}
          className="flex items-center gap-1.5 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] px-3 py-1.5 text-xs font-medium hover:bg-[#F3ECE1] dark:hover:bg-[#261E1D] whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          Install iOS
        </button>
        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="w-full max-w-sm rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] p-6 space-y-3">
              <h3 className="text-base font-semibold">Install Paanagam Business OS</h3>
              <p className="text-sm text-[#6B5D57] dark:text-[#B6A9A2]">
                1. Tap Share in Safari. 2. Select Add to Home Screen for offline POS support.
              </p>
              <button
                onClick={() => setShowIOSGuide(false)}
                className="w-full py-2 rounded-lg bg-[#6B1D2F] text-white text-sm font-medium"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineOutboxBanner: React.FC = () => {
  const { isOnline, offlineOutbox, syncOfflineOutboxNow } = useBusinessOS();
  const queuedCount = offlineOutbox.filter((e) => e.status === 'QUEUED').length;

  if (isOnline && queuedCount === 0) return null;

  return (
    <div className="fixed bottom-4 left-4 z-40 flex items-center gap-3 rounded-lg bg-[#6B1D2F] px-3.5 py-2 text-xs font-medium text-white shadow-lg">
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>
        {!isOnline
          ? `Offline Mode · ${queuedCount} queued in encrypted local outbox`
          : `${queuedCount} offline record(s) ready to sync`}
      </span>
      {isOnline && queuedCount > 0 && (
        <button
          onClick={() => syncOfflineOutboxNow()}
          className="rounded bg-[#D99B26] px-2 py-0.5 text-[#231917] font-semibold"
        >
          Sync Now
        </button>
      )}
    </div>
  );
};
