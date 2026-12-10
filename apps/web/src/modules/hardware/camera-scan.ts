import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

/**
 * Reading barcodes with a phone, tablet or computer camera, for shops without a scanner. The browser's own
 * reader where it has one (Chrome on Android, macOS); elsewhere (iPhone, Windows) ZXing, loaded on first use
 * from this app's own files.
 */
const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'];

export interface Detector { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> }
interface DetectorClass { new (o: { formats: string[] }): Detector; getSupportedFormats(): Promise<string[]> }

/** A camera the page may use (it needs HTTPS, or localhost). */
export const cameraSupported = () => typeof window !== 'undefined' && window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;

let detector: Promise<Detector> | null = null;
export function getDetector(): Promise<Detector> {
  detector ??= (async () => {
    const Native = (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
    if (Native) {
      try {
        const have = await Native.getSupportedFormats();
        if (have.includes('ean_13')) return new Native({ formats: FORMATS.filter((f) => have.includes(f)) });
      } catch {
        /* fall back to ZXing */
      }
    }
    const { BarcodeDetector, prepareZXingModule } = await import('barcode-detector/ponyfill');
    prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) } });
    return new BarcodeDetector({ formats: FORMATS as never });
  })();
  detector.catch(() => (detector = null));
  return detector;
}

/** Why the camera did not start, in words for the cashier. */
export function cameraError(e: unknown): string {
  const name = (e as Error)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'The camera is blocked for this site. Allow the camera in the browser\'s site settings, then try again.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found on this device.';
  if (name === 'NotReadableError') return 'The camera is in use by another app. Close it, then try again.';
  return (e as Error)?.message || 'The camera did not start.';
}

/** A short beep and buzz when a code is read. */
export function scanFeedback() {
  try {
    navigator.vibrate?.(40);
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 1800;
    gain.gain.value = 0.08;
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.08);
    osc.onended = () => void ctx.close();
  } catch {
    /* no sound: fine */
  }
}
