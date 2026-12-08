import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, QrCode, Search, X } from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';
import { Product } from '../types/domain';
import { formatINR } from '../utils/formatters';

interface BarcodeScannerModalProps {
  onScanProduct: (product: Product) => void;
  onClose: () => void;
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  onScanProduct,
  onClose,
}) => {
  const { products } = useBusinessOS();
  const [manualCode, setManualCode] = useState('');
  const [scanMode, setScanMode] = useState<'CAMERA' | 'MANUAL'>('CAMERA');
  const [cameraActive, setCameraActive] = useState(true);
  const [lastScanned, setLastScanned] = useState<{ code: string; productName?: string } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (scanMode === 'CAMERA' && cameraActive) {
      navigator.mediaDevices
        ?.getUserMedia({ video: { facingMode: 'environment' } })
        .then((stream) => {
          streamRef.current = stream;
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            videoRef.current.play().catch(() => {});
          }
        })
        .catch(() => {
          setErrorMsg('Camera access unavailable or denied. Please use manual barcode entry or sample simulation below.');
          setScanMode('MANUAL');
        });
    }
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [scanMode, cameraActive]);

  const handleMatchCode = (codeStr: string) => {
    const cleaned = codeStr.trim().toLowerCase();
    if (!cleaned) return;
    const found = products.find(
      (p) =>
        p.barcode.toLowerCase() === cleaned ||
        p.sku.toLowerCase() === cleaned ||
        p.id.toLowerCase() === cleaned
    );
    if (found) {
      setLastScanned({ code: cleaned, productName: found.name });
      onScanProduct(found);
      onClose();
    } else {
      setErrorMsg(`No active POS menu item matches code "${codeStr}". Add or update barcode in Menu Management.`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm animate-fade-in">
      <div className="max-w-md w-full rounded-2xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] p-6 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-[#6B1D2F] text-white flex items-center justify-center">
              <QrCode className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold">POS Barcode & Item Scanner</h3>
              <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                Scan product barcode or enter SKU to add to cart
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-[#FAF6F0] dark:bg-[#261E1D] flex items-center justify-center text-[#6B5D57] hover:text-red-600"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] text-xs font-semibold">
          <button
            type="button"
            onClick={() => setScanMode('CAMERA')}
            className={`flex-1 py-2 rounded-md flex items-center justify-center gap-1.5 transition ${
              scanMode === 'CAMERA'
                ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm'
                : 'text-[#6B5D57]'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            Live Camera Scan
          </button>
          <button
            type="button"
            onClick={() => setScanMode('MANUAL')}
            className={`flex-1 py-2 rounded-md flex items-center justify-center gap-1.5 transition ${
              scanMode === 'MANUAL'
                ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm'
                : 'text-[#6B5D57]'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
            Manual / Quick Test
          </button>
        </div>

        {scanMode === 'CAMERA' ? (
          <div className="space-y-3">
            <div className="relative w-full h-56 rounded-xl bg-black overflow-hidden flex items-center justify-center border border-[#E6DDD0] dark:border-[#2E2422]">
              <video
                ref={videoRef}
                playsInline
                muted
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 border-2 border-dashed border-[#EAB344]/70 m-8 rounded-lg pointer-events-none flex items-center justify-center">
                <div className="w-full h-0.5 bg-red-500 animate-pulse" />
              </div>
              <span className="absolute bottom-2 px-2.5 py-1 rounded-md bg-black/60 text-[11px] text-white backdrop-blur-sm">
                Align item barcode within frame
              </span>
            </div>

            <div className="p-3 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] space-y-2">
              <p className="text-xs font-semibold">Quick Test / Simulate Barcode Scan:</p>
              <div className="grid grid-cols-2 gap-2">
                {products.slice(0, 4).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleMatchCode(p.barcode || p.sku)}
                    className="p-2 rounded-lg bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] text-left text-xs hover:border-[#6B1D2F]"
                  >
                    <p className="font-semibold truncate">{p.name}</p>
                    <p className="text-[10px] text-[#6B5D57] font-mono-tabular">{p.barcode || p.sku}</p>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleMatchCode(manualCode);
            }}
            className="space-y-3 text-xs"
          >
            <div>
              <label className="block text-[#6B5D57] font-semibold mb-1">Enter Barcode, SKU or Item ID</label>
              <div className="flex gap-2">
                <input
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder="e.g. 890102030401 or SKU-KAAPI"
                  autoFocus
                  className="flex-1 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#6B1D2F] text-white font-semibold"
                >
                  Lookup
                </button>
              </div>
            </div>

            <div className="space-y-1.5 pt-2">
              <p className="text-[11px] text-[#6B5D57]">Or tap any active menu item below:</p>
              <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                {products.map((p) => (
                  <div
                    key={p.id}
                    onClick={() => handleMatchCode(p.barcode || p.sku)}
                    role="button"
                    tabIndex={0}
                    className="p-2.5 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] flex items-center justify-between cursor-pointer hover:border-[#6B1D2F]"
                  >
                    <div>
                      <p className="font-semibold">{p.name}</p>
                      <p className="text-[10px] text-[#6B5D57] font-mono-tabular">Barcode: {p.barcode} · SKU: {p.sku}</p>
                    </div>
                    <span className="font-mono-tabular font-bold text-[#1E4D3B]">{formatINR(p.pricePaise)}</span>
                  </div>
                ))}
              </div>
            </div>
          </form>
        )}

        {errorMsg && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
            {errorMsg}
          </div>
        )}

        {lastScanned && (
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Added <strong>{lastScanned.productName}</strong> (Code: {lastScanned.code}) to POS cart.</span>
          </div>
        )}

        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-[#1E4D3B] text-white font-semibold text-xs"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
