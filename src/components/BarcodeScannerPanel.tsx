import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import { BarcodeDetector, type BarcodeFormat } from 'barcode-detector/ponyfill';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Keyboard,
  Loader2,
  RefreshCcw,
  ScanLine,
  Sparkles,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import {
  isSoundEnabled,
  playScanErrorBeep,
  setSoundEnabled,
} from '../services/soundFeedback';
import {
  isScanInCooldown,
  SCAN_COOLDOWN_MS,
  type ScanRecord,
} from '../services/posScannerLogic';
import {
  compressImageFile,
  readBarcodeFromFrameImage,
} from '../services/imageUtils';
import { useToast } from './ToastProvider';

interface CameraDeviceInfo {
  id: string;
  label: string;
}

interface BarcodeScannerPanelProps {
  onBarcodeDetected: (barcode: string) => void;
  scanFlashTimestamp: number;
  hardwareReady: boolean;
  paused?: boolean;
}

const SUPPORTED_WASM_FORMATS: BarcodeFormat[] = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'code_93',
  'itf',
  'qr_code',
];

const DETECT_INTERVAL_MS = 150;

type CameraStatus = 'idle' | 'starting' | 'active' | 'denied' | 'unavailable' | 'error';

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode selected barcode photo.'));
    };
    img.src = url;
  });
}

function encodeCanvasAsJpeg(
  sourceCanvas: HTMLCanvasElement,
  maxWidth = 1280,
  quality = 0.85
): { base64: string; mimeType: string } | null {
  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;
  if (srcW <= 0 || srcH <= 0) return null;

  let targetCanvas = sourceCanvas;
  if (srcW > maxWidth) {
    const scale = maxWidth / srcW;
    const resized = document.createElement('canvas');
    resized.width = Math.max(1, Math.round(srcW * scale));
    resized.height = Math.max(1, Math.round(srcH * scale));
    const ctx = resized.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(sourceCanvas, 0, 0, resized.width, resized.height);
    targetCanvas = resized;
  }

  const dataUrl = targetCanvas.toDataURL('image/jpeg', quality);
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  return {
    base64: dataUrl.slice(commaIdx + 1),
    mimeType: 'image/jpeg',
  };
}

export function BarcodeScannerPanel({
  onBarcodeDetected,
  scanFlashTimestamp,
  hardwareReady,
  paused = false,
}: BarcodeScannerPanelProps) {
  const { showToast } = useToast();

  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [cameras, setCameras] = useState<CameraDeviceInfo[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [activeCameraLabel, setActiveCameraLabel] = useState<string>('');
  const [videoSize, setVideoSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [lastDetectedCode, setLastDetectedCode] = useState<string | null>(null);
  const [snappingFrame, setSnappingFrame] = useState<boolean>(false);
  const [scanningPhoto, setScanningPhoto] = useState<boolean>(false);
  const [soundOn, setSoundOn] = useState<boolean>(() => isSoundEnabled());
  const [showFlash, setShowFlash] = useState<boolean>(false);
  const [devHelperOpen, setDevHelperOpen] = useState<boolean>(true);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const detectorRef = useRef<BarcodeDetector | null>(null);
  const detectTimerRef = useRef<number | null>(null);
  const isDetectingRef = useRef<boolean>(false);
  const tickCountRef = useRef<number>(0);
  const lastLocalScanRef = useRef<ScanRecord | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const pausedRef = useRef<boolean>(paused);
  pausedRef.current = paused;
  const onBarcodeRef = useRef(onBarcodeDetected);
  onBarcodeRef.current = onBarcodeDetected;

  const getDetector = useCallback((): BarcodeDetector => {
    if (!detectorRef.current) {
      detectorRef.current = new BarcodeDetector({
        formats: SUPPORTED_WASM_FORMATS,
      });
    }
    return detectorRef.current;
  }, []);

  const getOffscreenCanvas = useCallback((): HTMLCanvasElement => {
    if (!canvasRef.current) {
      canvasRef.current = document.createElement('canvas');
    }
    return canvasRef.current;
  }, []);

  const triggerLocalFlash = useCallback(() => {
    setShowFlash(true);
    window.setTimeout(() => {
      if (isMountedRef.current) {
        setShowFlash(false);
      }
    }, 300);
  }, []);

  useEffect(() => {
    if (scanFlashTimestamp <= 0) return;
    setShowFlash(true);
    const timer = window.setTimeout(() => {
      setShowFlash(false);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [scanFlashTimestamp]);

  const emitDecodedBarcode = useCallback(
    (rawValue: string, bypassCooldown = false) => {
      const cleaned = rawValue.trim();
      if (!cleaned) return;

      const now = Date.now();
      if (
        !bypassCooldown &&
        isScanInCooldown(lastLocalScanRef.current, cleaned, now, SCAN_COOLDOWN_MS)
      ) {
        return;
      }
      lastLocalScanRef.current = { barcode: cleaned, timestamp: now };
      setLastDetectedCode(cleaned);
      triggerLocalFlash();
      onBarcodeRef.current(cleaned);
    },
    [triggerLocalFlash]
  );

  const enumerateVideoCameras = useCallback(async (): Promise<CameraDeviceInfo[]> => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.enumerateDevices !== 'function'
    ) {
      return [];
    }

    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices
        .filter((d) => d.kind === 'videoinput')
        .map((d, idx) => ({
          id: d.deviceId,
          label: d.label.trim() || `Camera ${idx + 1}`,
        }))
        .filter((d) => d.id.length > 0);

      if (isMountedRef.current) {
        setCameras(videoInputs);
      }
      return videoInputs;
    } catch {
      return [];
    }
  }, []);

  const stopDetectLoop = useCallback(() => {
    if (detectTimerRef.current !== null) {
      window.clearInterval(detectTimerRef.current);
      detectTimerRef.current = null;
    }
    isDetectingRef.current = false;
  }, []);

  const stopCameraStream = useCallback(() => {
    stopDetectLoop();

    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
      streamRef.current = null;
    }

    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
    }

    if (isMountedRef.current) {
      setVideoSize({ width: 0, height: 0 });
      setActiveCameraLabel('');
      setCameraStatus('idle');
    }
  }, [stopDetectLoop]);

  const detectFromCanvasWithContrastPass = useCallback(
    async (
      source: HTMLVideoElement | HTMLImageElement,
      sourceW: number,
      sourceH: number,
      runContrastFallback: boolean
    ): Promise<string | null> => {
      const canvas = getOffscreenCanvas();
      if (canvas.width !== sourceW || canvas.height !== sourceH) {
        canvas.width = sourceW;
        canvas.height = sourceH;
      }

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;

      const detector = getDetector();

      // Pass 1: Full uncropped native resolution frame (raw)
      ctx.filter = 'none';
      ctx.drawImage(source, 0, 0, sourceW, sourceH);

      try {
        const detections = await detector.detect(canvas);
        const match = detections.find((d) => d.rawValue && d.rawValue.trim().length > 0);
        if (match) {
          return match.rawValue.trim();
        }
      } catch {
        // Continue to contrast pass if eligible
      }

      if (!runContrastFallback) {
        return null;
      }

      // Pass 2: High-contrast grayscale boost for curved bottles & glossy packaging
      try {
        ctx.filter = 'contrast(1.45) grayscale(1)';
        ctx.drawImage(source, 0, 0, sourceW, sourceH);
        ctx.filter = 'none';
        const boostedDetections = await detector.detect(canvas);
        const boostedMatch = boostedDetections.find(
          (d) => d.rawValue && d.rawValue.trim().length > 0
        );
        if (boostedMatch) {
          return boostedMatch.rawValue.trim();
        }
      } catch {
        ctx.filter = 'none';
      }

      return null;
    },
    [getDetector, getOffscreenCanvas]
  );

  const startDetectLoop = useCallback(() => {
    stopDetectLoop();
    tickCountRef.current = 0;

    detectTimerRef.current = window.setInterval(() => {
      if (!isMountedRef.current || pausedRef.current || isDetectingRef.current) {
        return;
      }

      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
        return;
      }

      const w = video.videoWidth;
      const h = video.videoHeight;
      setVideoSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));

      isDetectingRef.current = true;
      tickCountRef.current += 1;
      const shouldBoostContrast = tickCountRef.current % 2 === 0;

      void detectFromCanvasWithContrastPass(video, w, h, shouldBoostContrast)
        .then((decoded) => {
          if (decoded && isMountedRef.current && !pausedRef.current) {
            emitDecodedBarcode(decoded, false);
          }
        })
        .catch(() => {
          // Swallow transient WASM frame decode errors cleanly
        })
        .finally(() => {
          isDetectingRef.current = false;
        });
    }, DETECT_INTERVAL_MS);
  }, [detectFromCanvasWithContrastPass, emitDecodedBarcode, stopDetectLoop]);

  const startCamera = useCallback(
    async (requestedDeviceId?: string) => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraStatus('unavailable');
        setErrorMessage(
          'Live camera is not supported in this browser context. Use Scan Barcode Photo, a USB/Bluetooth scanner, or manual entry below.'
        );
        return;
      }

      stopCameraStream();
      setCameraStatus('starting');
      setErrorMessage(null);

      try {
        const chosenDeviceId = requestedDeviceId ?? selectedCameraId;
        const videoConstraints: MediaTrackConstraints = {
          deviceId: chosenDeviceId ? { exact: chosenDeviceId } : undefined,
          width: { ideal: 1280 },
          height: { ideal: 720 },
        };

        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: videoConstraints,
            audio: false,
          });
        } catch (primaryErr) {
          // Fallback if saved deviceId was unplugged or rejected by virtual camera driver
          if (chosenDeviceId) {
            stream = await navigator.mediaDevices.getUserMedia({
              video: { width: { ideal: 1280 }, height: { ideal: 720 } },
              audio: false,
            });
          } else {
            throw primaryErr;
          }
        }

        if (!isMountedRef.current) {
          for (const track of stream.getTracks()) {
            track.stop();
          }
          return;
        }

        streamRef.current = stream;
        const activeTrack = stream.getVideoTracks()[0];
        const trackSettings = activeTrack?.getSettings?.();
        const activeId = trackSettings?.deviceId || chosenDeviceId || '';
        const activeLabel = activeTrack?.label || '';

        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          videoEl.muted = true;
          videoEl.playsInline = true;
          try {
            await videoEl.play();
          } catch {
            // Autoplay retry handled on metadata
          }
          if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
            setVideoSize({ width: videoEl.videoWidth, height: videoEl.videoHeight });
          }
        }

        // Refresh camera list now that permission has been granted so real device labels appear
        const updatedList = await enumerateVideoCameras();
        if (!isMountedRef.current) return;

        if (activeId) {
          setSelectedCameraId(activeId);
        } else if (updatedList.length > 0 && !selectedCameraId) {
          setSelectedCameraId(updatedList[0].id);
        }

        const matchedCam = activeId
          ? updatedList.find((c) => c.id === activeId)
          : undefined;
        setActiveCameraLabel(matchedCam?.label || activeLabel || 'Default Camera');
        setCameraStatus('active');

        // Pre-warm ZXing-WASM detector and begin 150ms detection loop
        getDetector();
        startDetectLoop();
      } catch (error) {
        stopCameraStream();
        if (!isMountedRef.current) return;

        const errName = error instanceof Error ? error.name : '';
        const errText = error instanceof Error ? error.message : String(error);
        const denied =
          errName === 'NotAllowedError' ||
          errName === 'PermissionDeniedError' ||
          /permission|denied|notallowed/i.test(errText);
        const notFound =
          errName === 'NotFoundError' ||
          errName === 'DevicesNotFoundError' ||
          /notfound|no camera|requested device not found/i.test(errText);

        if (denied) {
          setCameraStatus('denied');
          setErrorMessage(
            'Camera permission was denied. Allow camera access in browser settings, or use Scan Barcode Photo / manual search below.'
          );
          showToast(
            'warning',
            'Camera permission blocked',
            'You can still use Scan Barcode Photo, USB scanners, or manual search.'
          );
        } else if (notFound) {
          setCameraStatus('unavailable');
          setErrorMessage(
            'No camera detected on this device. Use Scan Barcode Photo, a USB/Bluetooth scanner, or manual search below.'
          );
        } else {
          setCameraStatus('error');
          setErrorMessage(
            'Unable to start the selected camera. Try picking another camera from the dropdown, or use Scan Barcode Photo.'
          );
        }
      }
    },
    [
      enumerateVideoCameras,
      getDetector,
      selectedCameraId,
      showToast,
      startDetectLoop,
      stopCameraStream,
    ]
  );

  // Enumerate cameras on mount & clean up stream on unmount
  useEffect(() => {
    isMountedRef.current = true;
    void enumerateVideoCameras().then((list) => {
      if (isMountedRef.current && list.length > 0) {
        const backCamera = list.find((c) => /back|rear|environment/i.test(c.label));
        setSelectedCameraId((prev) => prev || backCamera?.id || list[0].id);
      }
    });

    return () => {
      isMountedRef.current = false;
      stopCameraStream();
    };
  }, [enumerateVideoCameras, stopCameraStream]);

  // Snap Frame backup: runs WASM raw + contrast first, then falls back to server-side POST /api/read-barcode
  const handleSnapFrame = useCallback(async () => {
    const video = videoRef.current;
    if (
      !video ||
      cameraStatus !== 'active' ||
      video.readyState < 2 ||
      video.videoWidth === 0 ||
      video.videoHeight === 0
    ) {
      showToast('warning', 'Camera frame not ready', 'Wait for live video before snapping a frame.');
      return;
    }

    setSnappingFrame(true);
    try {
      const w = video.videoWidth;
      const h = video.videoHeight;

      // 1. Try instant local WASM detection (raw + contrast-boosted)
      const localMatch = await detectFromCanvasWithContrastPass(video, w, h, true);
      if (localMatch) {
        emitDecodedBarcode(localMatch, true);
        return;
      }

      // 2. Grab crisp full frame as JPEG (0.85) and send to server POST /api/read-barcode
      const canvas = getOffscreenCanvas();
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.filter = 'none';
        ctx.drawImage(video, 0, 0, w, h);
      }
      const encoded = encodeCanvasAsJpeg(canvas, 1280, 0.85);
      if (!encoded) {
        throw new Error('Could not capture JPEG frame from camera.');
      }

      const aiResult = await readBarcodeFromFrameImage(encoded);
      if (!aiResult.ok) {
        playScanErrorBeep();
        showToast('warning', 'Snap Frame could not read barcode', aiResult.error);
        return;
      }

      if (aiResult.barcode) {
        emitDecodedBarcode(aiResult.barcode, true);
        return;
      }

      playScanErrorBeep();
      showToast(
        'warning',
        'No barcode readable in frame',
        'Hold the barcode digits steady under light and tap Snap Frame again, or type the barcode below.'
      );
    } catch {
      playScanErrorBeep();
      showToast(
        'error',
        'Snap Frame failed',
        'Could not capture camera frame. Try again or enter the barcode manually.'
      );
    } finally {
      if (isMountedRef.current) {
        setSnappingFrame(false);
      }
    }
  }, [
    cameraStatus,
    detectFromCanvasWithContrastPass,
    emitDecodedBarcode,
    getOffscreenCanvas,
    showToast,
  ]);

  // Scan Barcode Photo: WASM detector.detect() (raw + contrast) + POST /api/read-barcode fallback
  const handleBarcodePhotoChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;

      setScanningPhoto(true);
      try {
        // 1. Decode via local ZXing-WASM on full image resolution (raw + contrast)
        const img = await loadImageFromFile(file);
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (w > 0 && h > 0) {
          const localMatch = await detectFromCanvasWithContrastPass(img, w, h, true);
          if (localMatch) {
            emitDecodedBarcode(localMatch, true);
            return;
          }
        }

        // 2. Fallback to server-side POST /api/read-barcode for glossy/curved/blurry photos
        const compressed = await compressImageFile(file, 1280, 0.85);
        const aiResult = await readBarcodeFromFrameImage(compressed);
        if (aiResult.ok && aiResult.barcode) {
          emitDecodedBarcode(aiResult.barcode, true);
          return;
        }

        playScanErrorBeep();
        showToast(
          'warning',
          'No barcode detected in photo',
          aiResult.ok
            ? 'Make sure the barcode lines or digits are sharp and well-lit, or type the barcode manually.'
            : aiResult.error
        );
      } catch (err) {
        playScanErrorBeep();
        showToast(
          'warning',
          'Barcode photo failed',
          err instanceof Error ? err.message : 'Could not inspect the selected image.'
        );
      } finally {
        if (isMountedRef.current) {
          setScanningPhoto(false);
        }
      }
    },
    [detectFromCanvasWithContrastPass, emitDecodedBarcode, showToast]
  );

  const handleToggleCamera = () => {
    if (cameraStatus === 'active' || cameraStatus === 'starting') {
      stopCameraStream();
    } else {
      void startCamera(selectedCameraId || undefined);
    }
  };

  const handleSelectCameraChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const nextId = event.target.value;
    setSelectedCameraId(nextId);
    if (cameraStatus === 'active') {
      void startCamera(nextId);
    }
  };

  const handleSwitchCamera = () => {
    if (cameras.length < 2) {
      void startCamera();
      return;
    }
    const currentIndex = cameras.findIndex((c) => c.id === selectedCameraId);
    const nextCamera = cameras[(currentIndex + 1) % cameras.length];
    setSelectedCameraId(nextCamera.id);
    if (cameraStatus === 'active') {
      void startCamera(nextCamera.id);
    }
  };

  const handleToggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    setSoundEnabled(next);
  };

  const isRunning = cameraStatus === 'active';
  const isStarting = cameraStatus === 'starting';
  const hasVideoFrames = videoSize.width > 0 && videoSize.height > 0;

  return (
    <section
      aria-label="Barcode scanner"
      className="overflow-hidden rounded-xl border border-slate-200 bg-white"
    >
      {/* Hidden file input for Scan Barcode Photo fallback */}
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleBarcodePhotoChange}
        className="sr-only"
        aria-label="Scan barcode from photo"
      />

      {/* Scanner Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <ScanLine aria-hidden="true" className="h-4 w-4 shrink-0 text-indigo-600" />
          <h2 className="text-sm font-semibold text-slate-900">Barcode Scanner</h2>
          {hardwareReady && (
            <span className="hidden items-center gap-1 text-xs font-medium text-slate-500 sm:inline-flex">
              <Keyboard aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
              <span>USB/BT HID Ready</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Explicit Camera Picker */}
          {cameras.length > 0 && (
            <select
              aria-label="Select camera"
              data-testid="camera-device-select"
              value={selectedCameraId}
              onChange={handleSelectCameraChange}
              disabled={isStarting}
              className="h-10 max-w-[180px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none disabled:opacity-60"
            >
              {cameras.map((cam) => (
                <option key={cam.id} value={cam.id}>
                  {cam.label}
                </option>
              ))}
            </select>
          )}

          {isRunning && cameras.length > 1 && (
            <button
              type="button"
              onClick={handleSwitchCamera}
              aria-label="Switch camera"
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
            >
              <RefreshCcw aria-hidden="true" className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Switch</span>
            </button>
          )}

          {/* Scan Barcode Photo Fallback */}
          <button
            type="button"
            onClick={() => photoInputRef.current?.click()}
            disabled={scanningPhoto || paused}
            data-testid="scan-barcode-photo-btn"
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap disabled:opacity-60"
          >
            {scanningPhoto ? (
              <>
                <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin text-indigo-600" />
                <span>Scanning...</span>
              </>
            ) : (
              <>
                <ImagePlus aria-hidden="true" className="h-3.5 w-3.5 text-indigo-600" />
                <span>Scan Barcode Photo</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleToggleSound}
            aria-label={soundOn ? 'Mute scanner beep' : 'Unmute scanner beep'}
            aria-pressed={soundOn}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
          >
            {soundOn ? (
              <>
                <Volume2 aria-hidden="true" className="h-3.5 w-3.5 text-emerald-600" />
                <span className="hidden sm:inline">Sound On</span>
              </>
            ) : (
              <>
                <VolumeX aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
                <span className="hidden sm:inline">Muted</span>
              </>
            )}
          </button>

          {/* Snap Frame AI/WASM Backup right next to Stop Camera when active */}
          {isRunning && (
            <button
              type="button"
              onClick={() => void handleSnapFrame()}
              disabled={snappingFrame || paused || !hasVideoFrames}
              data-testid="snap-frame-btn"
              className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 whitespace-nowrap disabled:opacity-60"
            >
              {snappingFrame ? (
                <>
                  <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                  <span>Reading...</span>
                </>
              ) : (
                <>
                  <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
                  <span>Snap Frame</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={handleToggleCamera}
            disabled={isStarting || paused}
            data-testid="toggle-camera-btn"
            className={`inline-flex h-10 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-60 ${
              isRunning
                ? 'border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                : 'bg-indigo-600 text-white hover:bg-indigo-700'
            }`}
          >
            {isRunning ? (
              <>
                <CameraOff aria-hidden="true" className="h-3.5 w-3.5" />
                <span>Stop Camera</span>
              </>
            ) : (
              <>
                <Camera aria-hidden="true" className="h-3.5 w-3.5" />
                <span>{isStarting ? 'Starting...' : 'Start Camera'}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Camera Viewport / Fallback Area */}
      <div
        className={`relative overflow-hidden transition-colors duration-200 ${
          showFlash
            ? 'bg-emerald-50 ring-2 ring-inset ring-emerald-500'
            : isRunning || isStarting
              ? 'bg-slate-950'
              : 'bg-slate-50'
        }`}
      >
        {/* Native getUserMedia uncropped video viewport (always mounted so videoRef attaches synchronously) */}
        <div
          className={`relative w-full ${
            isRunning || isStarting ? 'block h-[260px]' : 'hidden'
          }`}
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              if (v.videoWidth > 0 && v.videoHeight > 0) {
                setVideoSize({ width: v.videoWidth, height: v.videoHeight });
              }
              void v.play().catch(() => {});
            }}
            className="h-[260px] w-full bg-slate-950 object-contain"
          />

          {/* Pure CSS Non-Cropping Wide Laser Reticle Overlay */}
          {isRunning && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center p-4"
            >
              <div className="relative h-32 w-full max-w-[360px]">
                {/* Wide corner brackets */}
                <span className="absolute top-0 left-0 h-6 w-6 rounded-tl-md border-t-2 border-l-2 border-emerald-400/90" />
                <span className="absolute top-0 right-0 h-6 w-6 rounded-tr-md border-t-2 border-r-2 border-emerald-400/90" />
                <span className="absolute bottom-0 left-0 h-6 w-6 rounded-bl-md border-b-2 border-l-2 border-emerald-400/90" />
                <span className="absolute right-0 bottom-0 h-6 w-6 rounded-br-md border-r-2 border-b-2 border-emerald-400/90" />

                {/* Subtle horizontal laser line */}
                {!paused && (
                  <div className="mallscan-laser-line absolute inset-x-3 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)]" />
                )}
              </div>
            </div>
          )}

          {/* Paused indicator when popup/modal is open */}
          {isRunning && paused && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/45">
              <span className="rounded-lg bg-slate-900/90 px-3 py-1.5 text-xs font-semibold text-white">
                Scanner Paused
              </span>
            </div>
          )}
        </div>

        {/* Emerald Flash Overlay on Decode */}
        {showFlash && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-10 border-4 border-emerald-500 bg-emerald-500/20"
          />
        )}

        {/* Idle or Error Card */}
        {!isRunning && !isStarting && (
          <div className="flex flex-col items-center justify-center px-5 py-6 text-center">
            {cameraStatus === 'denied' ||
            cameraStatus === 'unavailable' ||
            cameraStatus === 'error' ? (
              <div className="max-w-md rounded-xl border border-amber-200 bg-amber-50 p-4 text-left">
                <div className="flex items-start gap-3">
                  <CameraOff
                    aria-hidden="true"
                    className="mt-0.5 h-5 w-5 shrink-0 text-amber-600"
                  />
                  <div>
                    <p className="text-sm font-semibold text-amber-950">
                      {cameraStatus === 'denied'
                        ? 'Camera Permission Denied'
                        : 'Camera Not Available'}
                    </p>
                    <p className="mt-1 text-xs leading-5 text-amber-800">
                      {errorMessage}
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-indigo-600">
                  <Camera aria-hidden="true" className="h-5 w-5" />
                </div>
                <p className="mt-3 text-sm font-semibold text-slate-900">
                  Ready to scan EAN-13, UPC-A &amp; Code-128 barcodes
                </p>
                <p className="mt-1 max-w-sm text-xs leading-5 text-slate-500">
                  Click <strong>Start Camera</strong> for live WASM 1D/2D scanning, capture a{' '}
                  <strong>Barcode Photo</strong>, use a USB/Bluetooth scanner, or search below.
                </p>
              </>
            )}
          </div>
        )}
      </div>

      {/* Live Engine Status Bar Beneath Video */}
      <div
        data-testid="scanner-engine-status"
        className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2 font-mono text-[11px] text-slate-600 tabular-nums"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-indigo-700">Engine: WASM 1D/2D</span>
          <span aria-hidden="true" className="text-slate-300">|</span>
          <span>
            {hasVideoFrames
              ? `${videoSize.width}x${videoSize.height}`
              : isRunning
                ? 'Waiting for frames...'
                : 'Standby'}
          </span>
          {isRunning && activeCameraLabel && (
            <>
              <span aria-hidden="true" className="hidden text-slate-300 sm:inline">|</span>
              <span className="hidden max-w-[180px] truncate font-sans text-slate-500 sm:inline">
                {activeCameraLabel}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {lastDetectedCode ? (
            <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
              <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-emerald-600" />
              <span>Last Detected: {lastDetectedCode}</span>
            </span>
          ) : isRunning ? (
            hasVideoFrames ? (
              <span className="font-semibold text-emerald-700">
                {paused ? 'Paused' : 'Scanning...'}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 font-sans font-semibold text-amber-700">
                <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 text-amber-600" />
                <span>No frames — try Switch Camera</span>
              </span>
            )
          ) : (
            <span className="font-sans text-slate-400">Ready</span>
          )}
        </div>
      </div>

      {/* Collapsible Test Scan (Dev Helper) Strip */}
      <div className="border-t border-slate-200 bg-slate-50/70">
        <button
          type="button"
          onClick={() => setDevHelperOpen((prev) => !prev)}
          aria-expanded={devHelperOpen}
          className="flex h-10 w-full items-center justify-between px-4 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100/80 hover:text-slate-900"
        >
          <span className="flex items-center gap-1.5">
            <Wrench aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
            <span>Test Scan (Dev Helper)</span>
          </span>
          {devHelperOpen ? (
            <ChevronUp aria-hidden="true" className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronDown aria-hidden="true" className="h-4 w-4 text-slate-400" />
          )}
        </button>

        {devHelperOpen && (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-200/80 px-4 py-3">
            <button
              type="button"
              onClick={() => emitDecodedBarcode('8901719110016', true)}
              className="inline-flex h-10 items-center rounded-lg border border-emerald-200 bg-white px-3 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-50"
            >
              Scan Parle-G (Valid)
            </button>
            <button
              type="button"
              onClick={() => emitDecodedBarcode('8901030865213', true)}
              className="inline-flex h-10 items-center rounded-lg border border-amber-200 bg-white px-3 text-xs font-medium text-amber-800 transition-colors hover:bg-amber-50"
            >
              Scan Lifebuoy (Out of Stock)
            </button>
            <button
              type="button"
              onClick={() => emitDecodedBarcode('8909999999995', true)}
              className="inline-flex h-10 items-center rounded-lg border border-rose-200 bg-white px-3 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-50"
            >
              Scan Unknown (8909999999995)
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
