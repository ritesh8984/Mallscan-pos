import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { BarcodeDetector, type BarcodeFormat } from 'barcode-detector/ponyfill';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  CameraOff,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileScan,
  ImagePlus,
  Keyboard,
  Loader2,
  PackageCheck,
  Pencil,
  RefreshCcw,
  RotateCcw,
  ScanBarcode,
  ScanLine,
  Sparkles,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import {
  GST_SLABS,
  PRODUCT_CATEGORIES,
  type GstSlab,
  type Product,
  type ProductCategory,
} from '../types/pos';
import { useHardwareScanner } from '../hooks/useHardwareScanner';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { isScanInCooldown, SCAN_COOLDOWN_MS } from '../services/posScannerLogic';
import { playScanErrorBeep, playScanSuccessBeep } from '../services/soundFeedback';
import { formatINR, generateInternalEan13 } from '../services/barcodeUtils';
import {
  compressImageFile,
  extractProductFromLabelImage,
  readBarcodeFromFrameImage,
} from '../services/imageUtils';
import {
  applyAiExtractionToDraft,
  applyBackLabelMrpToDraft,
  buildProductFromWizardDraft,
  createDraftFromProduct,
  createEmptyWizardDraft,
  validateWizardDraft,
  type StockInwardWizardDraft,
  type WizardDraftValidationErrors,
  type WizardStep,
} from '../services/stockInwardWizardLogic';
import { useToast } from './ToastProvider';

interface StockInwardModalProps {
  open: boolean;
  getProductByBarcode: (barcode: string) => Product | undefined;
  onSaveProduct: (product: Product) => void;
  onOpenSupplierBillModal?: () => void;
  onClose: () => void;
}

interface CameraDeviceInfo {
  id: string;
  label: string;
}

type CameraStatus = 'idle' | 'starting' | 'active' | 'denied' | 'unavailable' | 'error';

const CAMERA_STORAGE_KEY = 'mallscan_inward_camera_id_v1';
const DETECT_INTERVAL_MS = 150;
const RESTOCK_QTY_CHIPS = [1, 6, 12, 24] as const;
const STEP3_STOCK_CHIPS = [5, 10, 24] as const;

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

const STEPPER_ITEMS: ReadonlyArray<{ step: WizardStep; label: string; shortLabel: string }> = [
  { step: 1, label: '1. Scan Barcode', shortLabel: '1. Barcode' },
  { step: 2, label: '2. Scan Front of Product', shortLabel: '2. Front Photo' },
  { step: 3, label: '3. Check & Add', shortLabel: '3. Check & Add' },
];

function getSavedCameraId(): string {
  try {
    return window.localStorage.getItem(CAMERA_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function persistSavedCameraId(deviceId: string): void {
  try {
    if (deviceId) {
      window.localStorage.setItem(CAMERA_STORAGE_KEY, deviceId);
    }
  } catch {
    // Ignore storage quota errors
  }
}

function captureVideoFrameAsJpeg(
  video: HTMLVideoElement,
  maxWidth = 1024,
  quality = 0.82
): { base64: string; mimeType: string; previewUrl: string } | null {
  const srcW = video.videoWidth;
  const srcH = video.videoHeight;
  if (srcW <= 0 || srcH <= 0) {
    return null;
  }

  const scale = srcW > maxWidth ? maxWidth / srcW : 1;
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }

  ctx.drawImage(video, 0, 0, targetW, targetH);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    return null;
  }

  return {
    base64: dataUrl.slice(commaIdx + 1),
    mimeType: 'image/jpeg',
    previewUrl: dataUrl,
  };
}

export function StockInwardModal({
  open,
  getProductByBarcode,
  onSaveProduct,
  onOpenSupplierBillModal,
  onClose,
}: StockInwardModalProps) {
  const { showToast } = useToast();
  const isOnline = useOnlineStatus();

  // Wizard Step & Session Counters
  const [step, setStep] = useState<WizardStep>(1);
  const [addedCount, setAddedCount] = useState<number>(0);
  const [restockedCount, setRestockedCount] = useState<number>(0);

  // Shared Continuous Camera State
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('idle');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameras, setCameras] = useState<CameraDeviceInfo[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>(() => getSavedCameraId());
  const [videoReady, setVideoReady] = useState<boolean>(false);
  const [scanFlash, setScanFlash] = useState<boolean>(false);

  // Step 1 State
  const [manualOpen, setManualOpen] = useState<boolean>(false);
  const [manualBarcodeInput, setManualBarcodeInput] = useState<string>('');
  const [manualError, setManualError] = useState<string | null>(null);
  const [snappingBarcodeFrame, setSnappingBarcodeFrame] = useState<boolean>(false);
  const [existingMatch, setExistingMatch] = useState<Product | null>(null);
  const [restockQtyInput, setRestockQtyInput] = useState<string>('1');

  // Step 2 State (Front Product Photo AI Auto-Extract)
  const [lockedBarcode, setLockedBarcode] = useState<string>('');
  const [capturedPreviewUrl, setCapturedPreviewUrl] = useState<string | null>(null);
  const [extractingFront, setExtractingFront] = useState<boolean>(false);

  // Step 3 State (Review, Edit & Add)
  const [draft, setDraft] = useState<StockInwardWizardDraft | null>(null);
  const [formErrors, setFormErrors] = useState<WizardDraftValidationErrors>({});
  const [aiNotice, setAiNotice] = useState<{ tone: 'info' | 'warning'; text: string } | null>(
    null
  );
  const [backLabelSnapOpen, setBackLabelSnapOpen] = useState<boolean>(false);
  const [snappingBackLabel, setSnappingBackLabel] = useState<boolean>(false);
  const [savingProduct, setSavingProduct] = useState<boolean>(false);

  // Persistent refs for shared stream & WASM detector
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const detectorRef = useRef<BarcodeDetector | null>(null);
  const detectTimerRef = useRef<number | null>(null);
  const isDetectingRef = useRef<boolean>(false);
  const tickCountRef = useRef<number>(0);
  const lastScanRef = useRef<{ barcode: string; timestamp: number } | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const frontUploadInputRef = useRef<HTMLInputElement | null>(null);
  const backUploadInputRef = useRef<HTMLInputElement | null>(null);

  // Live refs used inside 150ms detector loop to avoid stale closures
  const openRef = useRef<boolean>(open);
  openRef.current = open;
  const stepRef = useRef<WizardStep>(step);
  stepRef.current = step;
  const existingMatchRef = useRef<Product | null>(existingMatch);
  existingMatchRef.current = existingMatch;
  const snappingBarcodeRef = useRef<boolean>(snappingBarcodeFrame);
  snappingBarcodeRef.current = snappingBarcodeFrame;
  const selectedCameraIdRef = useRef<string>(selectedCameraId);
  selectedCameraIdRef.current = selectedCameraId;

  const getDetector = useCallback((): BarcodeDetector => {
    if (!detectorRef.current) {
      detectorRef.current = new BarcodeDetector({ formats: SUPPORTED_WASM_FORMATS });
    }
    return detectorRef.current;
  }, []);

  const getOffscreenCanvas = useCallback((): HTMLCanvasElement => {
    if (!offscreenCanvasRef.current) {
      offscreenCanvasRef.current = document.createElement('canvas');
    }
    return offscreenCanvasRef.current;
  }, []);

  const triggerScanFlash = useCallback(() => {
    setScanFlash(true);
    window.setTimeout(() => {
      if (isMountedRef.current) {
        setScanFlash(false);
      }
    }, 280);
  }, []);

  const resetForNextProduct = useCallback(() => {
    setStep(1);
    setExistingMatch(null);
    setRestockQtyInput('1');
    setManualBarcodeInput('');
    setManualError(null);
    setLockedBarcode('');
    setCapturedPreviewUrl(null);
    setExtractingFront(false);
    setDraft(null);
    setFormErrors({});
    setAiNotice(null);
    setBackLabelSnapOpen(false);
    setSnappingBackLabel(false);
    lastScanRef.current = null;
  }, []);

  const handleBarcodeLocked = useCallback(
    (rawCode: string, bypassCooldown = false) => {
      const code = rawCode.trim();
      if (!code) return;

      const now = Date.now();
      if (
        !bypassCooldown &&
        isScanInCooldown(lastScanRef.current, code, now, SCAN_COOLDOWN_MS)
      ) {
        return;
      }
      lastScanRef.current = { barcode: code, timestamp: now };
      playScanSuccessBeep();
      triggerScanFlash();

      const existing = getProductByBarcode(code);
      if (existing) {
        setExistingMatch(existing);
        setRestockQtyInput('1');
        setManualError(null);
        return;
      }

      // Brand-new barcode: lock barcode and auto-advance immediately to Step 2
      setScanFlash(false);
      setExistingMatch(null);
      setLockedBarcode(code);
      setDraft(createEmptyWizardDraft(code));
      setCapturedPreviewUrl(null);
      setAiNotice(null);
      setFormErrors({});
      setBackLabelSnapOpen(false);
      setManualBarcodeInput('');
      setManualError(null);
      setStep(2);
    },
    [getProductByBarcode, triggerScanFlash]
  );

  const handleBarcodeLockedRef = useRef(handleBarcodeLocked);
  handleBarcodeLockedRef.current = handleBarcodeLocked;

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
      setVideoReady(false);
      setCameraStatus('idle');
    }
  }, [stopDetectLoop]);

  const detectBarcodeFromVideo = useCallback(
    async (video: HTMLVideoElement, runContrastPass: boolean): Promise<string | null> => {
      const w = video.videoWidth;
      const h = video.videoHeight;
      if (w <= 0 || h <= 0) return null;

      const canvas = getOffscreenCanvas();
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;

      const detector = getDetector();

      // Pass 1: Full uncropped raw frame
      ctx.filter = 'none';
      ctx.drawImage(video, 0, 0, w, h);
      try {
        const detections = await detector.detect(canvas);
        const found = detections.find((d) => d.rawValue && d.rawValue.trim().length > 0);
        if (found) {
          return found.rawValue.trim();
        }
      } catch {
        // Continue to contrast pass
      }

      if (!runContrastPass) {
        return null;
      }

      // Pass 2: Contrast-boost grayscale pass for curved bottles & glossy packaging
      try {
        ctx.filter = 'contrast(1.45) grayscale(1)';
        ctx.drawImage(video, 0, 0, w, h);
        ctx.filter = 'none';
        const boosted = await detector.detect(canvas);
        const foundBoosted = boosted.find((d) => d.rawValue && d.rawValue.trim().length > 0);
        if (foundBoosted) {
          return foundBoosted.rawValue.trim();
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
      // Only decode barcodes while Step 1 is active and no inline existing-product card is showing
      if (
        !isMountedRef.current ||
        !openRef.current ||
        stepRef.current !== 1 ||
        existingMatchRef.current !== null ||
        snappingBarcodeRef.current ||
        isDetectingRef.current
      ) {
        return;
      }

      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
        return;
      }

      setVideoReady(true);
      isDetectingRef.current = true;
      tickCountRef.current += 1;
      const runContrast = tickCountRef.current % 2 === 0;

      void detectBarcodeFromVideo(video, runContrast)
        .then((decoded) => {
          if (
            decoded &&
            isMountedRef.current &&
            openRef.current &&
            stepRef.current === 1 &&
            existingMatchRef.current === null
          ) {
            handleBarcodeLockedRef.current(decoded, false);
          }
        })
        .catch(() => {
          // Swallow transient decode failures cleanly
        })
        .finally(() => {
          isDetectingRef.current = false;
        });
    }, DETECT_INTERVAL_MS);
  }, [detectBarcodeFromVideo, stopDetectLoop]);

  const startSharedCamera = useCallback(
    async (requestedDeviceId?: string) => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraStatus('unavailable');
        setCameraError(
          'Live camera is not available in this browser. You can still type/generate barcodes or upload product photos.'
        );
        return;
      }

      stopCameraStream();
      setCameraStatus('starting');
      setCameraError(null);

      try {
        const chosenId = requestedDeviceId ?? selectedCameraIdRef.current;
        const primaryConstraints: MediaTrackConstraints = chosenId
          ? {
              deviceId: { exact: chosenId },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            }
          : {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            };

        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: primaryConstraints,
            audio: false,
          });
        } catch {
          // Fallback to default camera if saved deviceId or facingMode constraint fails
          stream = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false,
          });
        }

        if (!isMountedRef.current || !openRef.current) {
          for (const track of stream.getTracks()) {
            track.stop();
          }
          return;
        }

        streamRef.current = stream;
        const activeTrack = stream.getVideoTracks()[0];
        const activeId = activeTrack?.getSettings?.().deviceId || chosenId || '';

        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          videoEl.muted = true;
          videoEl.playsInline = true;
          try {
            await videoEl.play();
          } catch {
            // Autoplay retry handled on loadedmetadata
          }
          if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
            setVideoReady(true);
          }
        }

        const list = await enumerateVideoCameras();
        if (!isMountedRef.current || !openRef.current) return;

        if (activeId) {
          setSelectedCameraId(activeId);
          persistSavedCameraId(activeId);
        } else if (list.length > 0 && !selectedCameraIdRef.current) {
          const rear = list.find((c) => /back|rear|environment/i.test(c.label));
          const picked = rear?.id || list[0].id;
          setSelectedCameraId(picked);
          persistSavedCameraId(picked);
        }

        setCameraStatus('active');
        getDetector();
        startDetectLoop();
      } catch (err) {
        stopCameraStream();
        if (!isMountedRef.current) return;

        const errName = err instanceof Error ? err.name : '';
        const errMsg = err instanceof Error ? err.message : String(err);
        const denied =
          errName === 'NotAllowedError' ||
          errName === 'PermissionDeniedError' ||
          /permission|denied|notallowed/i.test(errMsg);
        const notFound =
          errName === 'NotFoundError' ||
          errName === 'DevicesNotFoundError' ||
          /notfound|no camera|requested device not found/i.test(errMsg);

        if (denied) {
          setCameraStatus('denied');
          setCameraError(
            'Camera permission was blocked. Allow camera access or use manual barcode entry & photo upload below.'
          );
        } else if (notFound) {
          setCameraStatus('unavailable');
          setCameraError(
            'No camera detected on this device. Use manual barcode entry or a USB/Bluetooth scanner below.'
          );
        } else {
          setCameraStatus('error');
          setCameraError(
            'Could not open camera preview. Pick another camera below or use manual barcode entry.'
          );
        }
      }
    },
    [enumerateVideoCameras, getDetector, startDetectLoop, stopCameraStream]
  );

  // Auto-start shared camera when modal opens; stop cleanly ONLY when modal closes or unmounts
  useEffect(() => {
    isMountedRef.current = true;
    if (open) {
      resetForNextProduct();
      setAddedCount(0);
      setRestockedCount(0);
      setManualOpen(false);

      void enumerateVideoCameras().then((list) => {
        if (!isMountedRef.current || !openRef.current) return;
        const savedId = selectedCameraIdRef.current;
        const validSaved = savedId && list.some((c) => c.id === savedId) ? savedId : '';
        const rear = list.find((c) => /back|rear|environment/i.test(c.label));
        const initialId = validSaved || rear?.id || '';
        if (initialId) {
          setSelectedCameraId(initialId);
        }
        void startSharedCamera(initialId || undefined);
      });
    } else {
      stopCameraStream();
    }

    return () => {
      if (!open) {
        stopCameraStream();
      }
    };
  }, [open, enumerateVideoCameras, resetForNextProduct, startSharedCamera, stopCameraStream]);

  // Ensure tracks always stop on unmount
  useEffect(() => {
    return () => {
      isMountedRef.current = false;
      stopCameraStream();
    };
  }, [stopCameraStream]);

  // USB / Bluetooth HID scanner active on Step 1 when no existing-product card is showing
  useHardwareScanner({
    enabled: open && step === 1 && existingMatch === null,
    onScan: (code) => handleBarcodeLocked(code, false),
  });

  if (!open) {
    return null;
  }

  // Camera Picker & Switch Handlers
  const handleCameraSelectChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const nextId = event.target.value;
    setSelectedCameraId(nextId);
    persistSavedCameraId(nextId);
    void startSharedCamera(nextId);
  };

  const handleSwitchCamera = () => {
    if (cameras.length < 2) {
      void startSharedCamera();
      return;
    }
    const idx = cameras.findIndex((c) => c.id === selectedCameraId);
    const nextCam = cameras[(idx + 1) % cameras.length];
    setSelectedCameraId(nextCam.id);
    persistSavedCameraId(nextCam.id);
    void startSharedCamera(nextCam.id);
  };

  // Step 1: Snap Frame backup (/api/read-barcode)
  const handleSnapBarcodeFrame = async () => {
    const video = videoRef.current;
    if (!video || cameraStatus !== 'active' || video.readyState < 2 || video.videoWidth === 0) {
      showToast('warning', 'Camera not ready', 'Wait for live preview or enter barcode manually.');
      return;
    }

    setSnappingBarcodeFrame(true);
    try {
      const localDecoded = await detectBarcodeFromVideo(video, true);
      if (localDecoded) {
        handleBarcodeLocked(localDecoded, true);
        return;
      }

      const frame = captureVideoFrameAsJpeg(video, 1280, 0.85);
      if (!frame) {
        throw new Error('Could not capture frame from camera.');
      }

      const aiResult = await readBarcodeFromFrameImage(frame);
      if (aiResult.ok && aiResult.barcode) {
        handleBarcodeLocked(aiResult.barcode, true);
        return;
      }

      playScanErrorBeep();
      showToast(
        'warning',
        'No barcode found in frame',
        aiResult.ok
          ? 'Hold barcode bars steady under good light or expand manual entry below.'
          : aiResult.error
      );
    } catch {
      playScanErrorBeep();
      showToast('error', 'Snap Frame failed', 'Try again or type the barcode manually.');
    } finally {
      if (isMountedRef.current) {
        setSnappingBarcodeFrame(false);
      }
    }
  };

  // Step 1: Manual / Generate Store Barcode
  const handleGenerateStoreBarcode = () => {
    let candidate = generateInternalEan13();
    let attempts = 0;
    while (getProductByBarcode(candidate) && attempts < 12) {
      candidate = generateInternalEan13();
      attempts += 1;
    }
    setManualBarcodeInput(candidate);
    setManualError(null);
  };

  const handleManualBarcodeNext = (event: FormEvent) => {
    event.preventDefault();
    const cleaned = manualBarcodeInput.trim();
    if (cleaned.length < 4) {
      setManualError('Enter a valid barcode (at least 4 characters) or generate one.');
      return;
    }
    setManualError(null);
    handleBarcodeLocked(cleaned, true);
  };

  // Step 1: Existing Product Quick Restock & Edit
  const handleConfirmExistingRestock = () => {
    if (!existingMatch) return;
    const qty = Number(restockQtyInput);
    if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty < 1) {
      showToast('warning', 'Invalid quantity', 'Enter a whole number of 1 or more units.');
      return;
    }

    const updated: Product = {
      ...existingMatch,
      stockQty: existingMatch.stockQty + qty,
      updatedAt: new Date().toISOString(),
    };

    try {
      onSaveProduct(updated);
      playScanSuccessBeep();
      setRestockedCount((prev) => prev + 1);
      showToast(
        'success',
        `Restocked ${updated.name}`,
        `+${qty} units added (Stock: ${existingMatch.stockQty} → ${updated.stockQty})`
      );
      resetForNextProduct();
    } catch {
      playScanErrorBeep();
      showToast('error', 'Restock failed', 'Could not update stock in browser storage.');
    }
  };

  const handleEditExistingProduct = () => {
    if (!existingMatch) return;
    setLockedBarcode(existingMatch.barcode);
    setDraft(createDraftFromProduct(existingMatch));
    setCapturedPreviewUrl(null);
    setAiNotice(null);
    setFormErrors({});
    setBackLabelSnapOpen(false);
    setExistingMatch(null);
    setStep(3);
  };

  // Step 2: Shared Front-Photo AI Extraction Pipeline
  const runFrontPhotoExtraction = async (captured: {
    base64: string;
    mimeType: string;
    previewUrl: string;
  }) => {
    const activeBarcode = lockedBarcode.trim();
    const baseDraft = draft ?? createEmptyWizardDraft(activeBarcode);

    setCapturedPreviewUrl(captured.previewUrl);
    setExtractingFront(true);
    setAiNotice(null);

    try {
      const result = await extractProductFromLabelImage(activeBarcode, captured);
      if (!isMountedRef.current || !openRef.current) return;

      if (!result.ok) {
        setDraft({ ...baseDraft, origin: 'manual' });
        setAiNotice({
          tone: 'warning',
          text: `${result.error} Fill in the details below and save.`,
        });
        setStep(3);
        return;
      }

      const nextDraft = applyAiExtractionToDraft(baseDraft, result.data);
      setDraft(nextDraft);
      setAiNotice({
        tone: result.data.mrp > 0 ? 'info' : 'warning',
        text:
          result.data.notes ||
          (result.data.mrp > 0
            ? 'AI auto-filled product details and MRP from front photo.'
            : 'Extracted from front pack. Enter selling price below or tap "Snap Back Label for MRP".'),
      });
      setStep(3);
    } catch {
      if (!isMountedRef.current) return;
      setDraft({ ...baseDraft, origin: 'manual' });
      setAiNotice({
        tone: 'warning',
        text: 'Could not read product photo with AI. You can still type details manually below.',
      });
      setStep(3);
    } finally {
      if (isMountedRef.current) {
        setExtractingFront(false);
      }
    }
  };

  const handleCaptureFrontFromCamera = async () => {
    const video = videoRef.current;
    if (!video || cameraStatus !== 'active' || video.readyState < 2 || video.videoWidth === 0) {
      showToast(
        'warning',
        'Camera preview not ready',
        'Use "Upload Photo Instead" or "Skip Photo — Enter Manually" below.'
      );
      return;
    }

    const frame = captureVideoFrameAsJpeg(video, 1024, 0.82);
    if (!frame) {
      showToast('error', 'Capture failed', 'Could not capture video frame. Try again.');
      return;
    }

    await runFrontPhotoExtraction(frame);
  };

  const handleFrontPhotoFileUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      const compressed = await compressImageFile(file, 1024, 0.82);
      await runFrontPhotoExtraction(compressed);
    } catch (err) {
      showToast(
        'error',
        'Photo upload failed',
        err instanceof Error ? err.message : 'Choose a valid JPEG, PNG, or WebP photo.'
      );
    }
  };

  const handleSkipFrontPhoto = () => {
    const activeBarcode = lockedBarcode.trim();
    setDraft((prev) => prev ?? createEmptyWizardDraft(activeBarcode));
    setCapturedPreviewUrl(null);
    setAiNotice(null);
    setFormErrors({});
    setStep(3);
  };

  // Step 3: Quick "Snap Back Label for MRP" (fills ONLY MRP & Selling Price)
  const runBackLabelMrpExtraction = async (captured: { base64: string; mimeType: string }) => {
    if (!draft) return;
    setSnappingBackLabel(true);
    try {
      const result = await extractProductFromLabelImage(draft.barcode, captured);
      if (!isMountedRef.current) return;

      if (!result.ok) {
        showToast('warning', 'Back label scan unavailable', result.error);
        return;
      }

      const merged = applyBackLabelMrpToDraft(draft, result.data);
      if (merged.foundMrp) {
        setDraft(merged.draft);
        setFormErrors((prev) => ({ ...prev, mrp: undefined, price: undefined }));
        setAiNotice({
          tone: 'info',
          text: `MRP ${formatINR(result.data.mrp)} read from back label and filled automatically.`,
        });
        setBackLabelSnapOpen(false);
        playScanSuccessBeep();
        showToast(
          'success',
          'MRP filled from back label',
          `MRP & Selling Price set to ${formatINR(result.data.mrp)}.`
        );
      } else {
        playScanErrorBeep();
        showToast(
          'warning',
          'MRP not clearly readable',
          'Hold the printed "MRP ₹" text closer to the camera or type the selling price directly.'
        );
      }
    } catch {
      showToast('error', 'Back label capture failed', 'Enter MRP and Selling Price manually.');
    } finally {
      if (isMountedRef.current) {
        setSnappingBackLabel(false);
      }
    }
  };

  const handleSnapBackLabelFromCamera = async () => {
    const video = videoRef.current;
    if (!video || cameraStatus !== 'active' || video.readyState < 2 || video.videoWidth === 0) {
      showToast('warning', 'Camera not active', 'Use Upload Back Photo or enter MRP manually.');
      return;
    }

    const frame = captureVideoFrameAsJpeg(video, 1024, 0.82);
    if (!frame) {
      showToast('error', 'Capture failed', 'Could not capture camera frame.');
      return;
    }
    await runBackLabelMrpExtraction(frame);
  };

  const handleBackPhotoFileUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 1024, 0.82);
      await runBackLabelMrpExtraction(compressed);
    } catch (err) {
      showToast(
        'error',
        'Image error',
        err instanceof Error ? err.message : 'Please select a valid image.'
      );
    }
  };

  // Step 3: Save Product ("Add to Inventory & Scan Next →" or "Save & Finish")
  const handlePersistDraft = (loopToNext: boolean) => {
    if (!draft || savingProduct) return;

    const validationErrors = validateWizardDraft(draft);
    if (Object.keys(validationErrors).length > 0) {
      setFormErrors(validationErrors);
      playScanErrorBeep();
      return;
    }

    setSavingProduct(true);
    try {
      const productToSave = buildProductFromWizardDraft(draft);
      const existedBefore = Boolean(getProductByBarcode(productToSave.barcode));
      onSaveProduct(productToSave);

      playScanSuccessBeep();
      if (existedBefore) {
        setRestockedCount((prev) => prev + 1);
      } else {
        setAddedCount((prev) => prev + 1);
      }

      showToast(
        'success',
        `Saved ${productToSave.name} to Inventory`,
        `${productToSave.barcode} · ${formatINR(productToSave.price)} · Stock: ${productToSave.stockQty}`
      );

      if (loopToNext) {
        resetForNextProduct();
      } else {
        onClose();
      }
    } catch {
      playScanErrorBeep();
      showToast('error', 'Save failed', 'Could not save product to browser storage.');
    } finally {
      if (isMountedRef.current) {
        setSavingProduct(false);
      }
    }
  };

  const isCameraActive = cameraStatus === 'active';
  const isCameraStarting = cameraStatus === 'starting';
  const showLiveCameraViewport =
    (step === 1 && existingMatch === null) ||
    (step === 2 && !capturedPreviewUrl) ||
    (step === 3 && backLabelSnapOpen);

  const mrpMissingHighlight =
    draft !== null && (draft.aiNeedsMrpEntry || draft.mrp.trim() === '');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="stock-inward-wizard-title"
      data-testid="stock-inward-wizard"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-2 backdrop-blur-xs sm:p-4"
    >
      {/* Hidden File Inputs for Upload Fallbacks */}
      <input
        ref={frontUploadInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => void handleFrontPhotoFileUpload(e)}
        className="sr-only"
        aria-label="Upload front product photo"
      />
      <input
        ref={backUploadInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => void handleBackPhotoFileUpload(e)}
        className="sr-only"
        aria-label="Upload back label photo for MRP"
      />

      <div className="flex max-h-[95vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Top Modal Header + Session Counter Pill */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white">
              <ScanBarcode aria-hidden="true" className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="stock-inward-wizard-title"
                className="truncate text-base font-bold text-slate-900"
              >
                Stock Inward Wizard
              </h2>
              <div
                data-testid="wizard-session-counter"
                className="mt-0.5 inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-slate-600 tabular-nums"
              >
                <span className="text-emerald-700">Added: {addedCount}</span>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span className="text-indigo-700">Restocked: {restockedCount}</span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {onOpenSupplierBillModal && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSupplierBillModal();
                }}
                className="hidden h-9 items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-100 sm:inline-flex whitespace-nowrap"
              >
                <FileScan aria-hidden="true" className="h-3.5 w-3.5" />
                <span>AI Purchase Bill</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Stock Inward Wizard"
              className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Clean Top 3-Step Progress Stepper */}
        <nav
          aria-label="Stock inward progress"
          data-testid="wizard-stepper"
          className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 sm:px-5"
        >
          <ol className="grid grid-cols-3 gap-2">
            {STEPPER_ITEMS.map((item) => {
              const isCompleted = step > item.step;
              const isActive = step === item.step;
              return (
                <li
                  key={item.step}
                  aria-current={isActive ? 'step' : undefined}
                  className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-xs font-semibold ${
                    isActive
                      ? 'border-indigo-600 bg-indigo-600 text-white'
                      : isCompleted
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-white text-slate-500'
                  }`}
                >
                  {isCompleted && (
                    <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  )}
                  <span className="truncate sm:hidden">{item.shortLabel}</span>
                  <span className="hidden truncate sm:inline">{item.label}</span>
                </li>
              );
            })}
          </ol>
        </nav>

        {/* Scrollable Focused Wizard Body */}
        <div className="flex-1 space-y-4 overflow-y-auto bg-slate-50/60 p-4 sm:p-5">
          {/* Step-Specific Instruction Banner */}
          {step === 1 && existingMatch === null && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3">
              <div className="flex items-center gap-2.5">
                <ScanLine aria-hidden="true" className="h-5 w-5 shrink-0 text-indigo-600" />
                <p className="text-sm font-semibold text-slate-900">
                  Point camera at the product barcode
                </p>
              </div>
              <span className="hidden items-center gap-1 text-[11px] font-medium text-indigo-700 sm:inline-flex">
                <Keyboard aria-hidden="true" className="h-3.5 w-3.5" />
                <span>USB/BT Ready</span>
              </span>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-2.5">
              {/* Locked Barcode Pill */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                <div className="flex items-center gap-2">
                  <CheckCircle2 aria-hidden="true" className="h-4 w-4 text-emerald-600" />
                  <span className="text-xs font-medium text-slate-500">Barcode:</span>
                  <span
                    data-testid="step2-locked-barcode"
                    className="font-mono text-sm font-bold text-slate-900 tabular-nums"
                  >
                    {lockedBarcode}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={extractingFront}
                  onClick={() => {
                    setCapturedPreviewUrl(null);
                    setStep(1);
                    lastScanRef.current = null;
                  }}
                  className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 disabled:opacity-50"
                >
                  Change
                </button>
              </div>

              <div className="flex items-center gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3">
                <Camera aria-hidden="true" className="h-5 w-5 shrink-0 text-indigo-600" />
                <p className="text-sm font-semibold text-slate-900">
                  Now show the FRONT of the product and tap Capture
                </p>
              </div>
            </div>
          )}

          {step === 3 && backLabelSnapOpen && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
              <div className="flex items-center gap-2.5">
                <Sparkles aria-hidden="true" className="h-4 w-4 shrink-0 text-amber-700" />
                <p className="text-xs font-semibold text-amber-950 sm:text-sm">
                  Show the printed MRP label on the back and tap Snap MRP Now
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBackLabelSnapOpen(false)}
                className="text-xs font-semibold text-amber-800 hover:text-amber-950"
              >
                Close
              </button>
            </div>
          )}

          {/* SINGLE SHARED CONTINUOUS LIVE CAMERA VIEWPORT (Always Mounted to Prevent Stream Restart Flicker) */}
          <div
            className={`overflow-hidden rounded-xl border border-slate-200 bg-white ${
              showLiveCameraViewport ? 'block' : 'hidden'
            }`}
          >
            <div
              className={`relative w-full overflow-hidden ${
                isCameraActive || isCameraStarting ? 'h-[260px] bg-slate-950 sm:h-[280px]' : 'bg-slate-50'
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
                    setVideoReady(true);
                  }
                  void v.play().catch(() => {});
                }}
                className={`h-full w-full bg-slate-950 object-contain ${
                  isCameraActive || isCameraStarting ? 'block' : 'hidden'
                }`}
              />

              {/* Step 1 Overlay: Non-Cropping Wide Barcode Laser Reticle */}
              {isCameraActive && step === 1 && existingMatch === null && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex items-center justify-center p-4"
                >
                  <div className="relative h-32 w-full max-w-[340px]">
                    <span className="absolute top-0 left-0 h-6 w-6 rounded-tl-md border-t-2 border-l-2 border-emerald-400" />
                    <span className="absolute top-0 right-0 h-6 w-6 rounded-tr-md border-t-2 border-r-2 border-emerald-400" />
                    <span className="absolute bottom-0 left-0 h-6 w-6 rounded-bl-md border-b-2 border-l-2 border-emerald-400" />
                    <span className="absolute right-0 bottom-0 h-6 w-6 rounded-br-md border-r-2 border-b-2 border-emerald-400" />
                    <div className="mallscan-laser-line absolute inset-x-3 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)]" />
                  </div>
                </div>
              )}

              {/* Step 2 Overlay: Clean Product Framing Guide (NO barcode laser line) */}
              {isCameraActive && step === 2 && !capturedPreviewUrl && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex items-center justify-center p-5"
                >
                  <div className="relative h-full w-full max-w-[300px] rounded-2xl border-2 border-dashed border-white/75">
                    <span className="absolute top-2.5 left-1/2 -translate-x-1/2 rounded-md bg-slate-950/75 px-2.5 py-0.5 text-[11px] font-medium text-white">
                      Center front of product
                    </span>
                  </div>
                </div>
              )}

              {/* Step 3 Back-Label MRP Overlay */}
              {isCameraActive && step === 3 && backLabelSnapOpen && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex items-center justify-center p-6"
                >
                  <div className="relative h-36 w-full max-w-[320px] rounded-xl border-2 border-dashed border-amber-300">
                    <span className="absolute top-2 left-1/2 -translate-x-1/2 rounded-md bg-slate-950/75 px-2.5 py-0.5 text-[11px] font-medium text-amber-200">
                      Align MRP ₹ print here
                    </span>
                  </div>
                </div>
              )}

              {/* Emerald Decode Flash (Step 1 only) */}
              {scanFlash && step === 1 && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 z-10 border-4 border-emerald-500 bg-emerald-500/20"
                />
              )}

              {/* Starting Overlay */}
              {isCameraStarting && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/75 text-white">
                  <Loader2 aria-hidden="true" className="h-6 w-6 animate-spin text-indigo-400" />
                  <span className="text-xs font-medium">Starting camera...</span>
                </div>
              )}

              {/* Camera Unavailable / Permission Blocked Fallback */}
              {!isCameraActive && !isCameraStarting && (
                <div className="flex flex-col items-center justify-center px-5 py-7 text-center">
                  <CameraOff aria-hidden="true" className="h-7 w-7 text-amber-600" />
                  <p className="mt-2 text-sm font-semibold text-slate-900">
                    {cameraStatus === 'denied'
                      ? 'Camera Permission Blocked'
                      : 'Live Camera Unavailable'}
                  </p>
                  <p className="mt-1 max-w-sm text-xs leading-5 text-slate-600">
                    {step === 2
                      ? 'No live camera detected. Use Upload Photo Instead or Skip Photo — Enter Manually below.'
                      : step === 3
                        ? 'No live camera detected. Use Upload Back Photo below or type the price directly.'
                        : cameraError ||
                          'Use manual barcode entry or a USB/Bluetooth scanner below.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => void startSharedCamera(selectedCameraId || undefined)}
                    className="mt-3 inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                    <span>Retry Camera</span>
                  </button>
                </div>
              )}
            </div>

            {/* Compact Camera Controls Strip (Step 1 — shown when camera is active or selectable) */}
            {step === 1 && existingMatch === null && (isCameraActive || cameras.length > 0) && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3.5 py-2.5">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  {cameras.length > 0 && (
                    <select
                      aria-label="Select camera"
                      data-testid="wizard-camera-select"
                      value={selectedCameraId}
                      onChange={handleCameraSelectChange}
                      disabled={isCameraStarting}
                      className="h-10 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none sm:max-w-[240px]"
                    >
                      {cameras.map((cam) => (
                        <option key={cam.id} value={cam.id}>
                          {cam.label}
                        </option>
                      ))}
                    </select>
                  )}

                  {cameras.length > 1 && (
                    <button
                      type="button"
                      onClick={handleSwitchCamera}
                      aria-label="Switch camera"
                      className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <RefreshCcw aria-hidden="true" className="h-3.5 w-3.5" />
                      <span>Switch</span>
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  data-testid="wizard-snap-barcode-btn"
                  disabled={!isOnline || !isCameraActive || !videoReady || snappingBarcodeFrame}
                  title={!isOnline ? 'Offline — live local barcode scan still works' : undefined}
                  onClick={() => void handleSnapBarcodeFrame()}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-50"
                >
                  {snappingBarcodeFrame ? (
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
              </div>
            )}

            {/* Quick Back-Label MRP Capture Action Strip (Step 3) */}
            {step === 3 && backLabelSnapOpen && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3.5 py-2.5">
                <button
                  type="button"
                  disabled={!isOnline || snappingBackLabel}
                  onClick={() => backUploadInputRef.current?.click()}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  <Upload aria-hidden="true" className="h-3.5 w-3.5" />
                  <span>Upload Back Photo</span>
                </button>
                <button
                  type="button"
                  data-testid="snap-mrp-now-btn"
                  disabled={!isOnline || !isCameraActive || !videoReady || snappingBackLabel}
                  onClick={() => void handleSnapBackLabelFromCamera()}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-indigo-600 px-4 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {snappingBackLabel ? (
                    <>
                      <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                      <span>Reading MRP...</span>
                    </>
                  ) : (
                    <>
                      <Camera aria-hidden="true" className="h-3.5 w-3.5" />
                      <span>Snap MRP Now</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          {/* ================= STEP 1 EXTRA CONTENT ================= */}
          {step === 1 && existingMatch === null && (
            <div className="rounded-xl border border-slate-200 bg-white">
              <button
                type="button"
                data-testid="toggle-manual-barcode-btn"
                aria-expanded={manualOpen}
                onClick={() => setManualOpen((prev) => !prev)}
                className="flex h-11 w-full items-center justify-between px-4 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
              >
                <span>Or type / generate barcode manually</span>
                {manualOpen ? (
                  <ChevronUp aria-hidden="true" className="h-4 w-4 text-slate-400" />
                ) : (
                  <ChevronDown aria-hidden="true" className="h-4 w-4 text-slate-400" />
                )}
              </button>

              {manualOpen && (
                <form
                  onSubmit={handleManualBarcodeNext}
                  className="space-y-2.5 border-t border-slate-200 px-4 py-3.5"
                >
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      type="text"
                      aria-label="Manual product barcode"
                      data-testid="wizard-manual-barcode-input"
                      value={manualBarcodeInput}
                      onChange={(e) => {
                        setManualBarcodeInput(e.target.value);
                        setManualError(null);
                      }}
                      placeholder="Type EAN-13 or Code-128 barcode..."
                      className="h-11 flex-1 rounded-lg border border-slate-300 bg-slate-50 px-3.5 font-mono text-sm text-slate-900 tabular-nums focus:border-indigo-500 focus:bg-white focus:outline-none"
                    />
                    <button
                      type="button"
                      data-testid="wizard-generate-barcode-btn"
                      onClick={handleGenerateStoreBarcode}
                      className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 whitespace-nowrap"
                    >
                      <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
                      <span>Generate Store Barcode</span>
                    </button>
                    <button
                      type="submit"
                      data-testid="wizard-manual-next-btn"
                      className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white hover:bg-indigo-700 whitespace-nowrap"
                    >
                      <span>Next</span>
                      <ArrowRight aria-hidden="true" className="h-4 w-4" />
                    </button>
                  </div>
                  {manualError && (
                    <p className="text-xs font-medium text-rose-600">{manualError}</p>
                  )}
                </form>
              )}
            </div>
          )}

          {/* Step 1 Inline Card: Product Already in Inventory */}
          {step === 1 && existingMatch !== null && (
            <div
              data-testid="existing-product-card"
              className="rounded-xl border-2 border-emerald-200 bg-white p-5 shadow-xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700">
                    <PackageCheck aria-hidden="true" className="h-3.5 w-3.5" />
                    <span>Product Already in Inventory</span>
                  </span>
                  <h3 className="mt-2.5 text-lg font-bold text-slate-900">
                    {existingMatch.name}
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {[existingMatch.brand, existingMatch.packSize, existingMatch.category]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
                    Barcode: {existingMatch.barcode}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-right font-mono tabular-nums">
                  <p className="text-base font-bold text-slate-900">
                    {formatINR(existingMatch.price)}
                  </p>
                  <p className="mt-0.5 text-xs font-semibold text-emerald-700">
                    In Stock: {existingMatch.stockQty}
                  </p>
                </div>
              </div>

              {/* Quick Restock Quantity Picker */}
              <div className="mt-4 border-t border-slate-100 pt-4">
                <label
                  htmlFor="wizard-restock-qty"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Add Incoming Stock Quantity
                </label>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {RESTOCK_QTY_CHIPS.map((chip) => {
                    const selected = restockQtyInput === String(chip);
                    return (
                      <button
                        key={chip}
                        type="button"
                        data-testid={`restock-chip-${chip}`}
                        onClick={() => setRestockQtyInput(String(chip))}
                        className={`h-11 rounded-lg border px-3.5 font-mono text-sm font-semibold tabular-nums transition-colors ${
                          selected
                            ? 'border-indigo-600 bg-indigo-600 text-white'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        +{chip}
                      </button>
                    );
                  })}
                  <input
                    id="wizard-restock-qty"
                    type="number"
                    min={1}
                    step={1}
                    value={restockQtyInput}
                    onChange={(e) => setRestockQtyInput(e.target.value)}
                    aria-label="Custom restock quantity"
                    className="h-11 w-24 rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm font-bold text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="mt-5 flex flex-col gap-2.5 sm:flex-row">
                <button
                  type="button"
                  data-testid="add-stock-scan-next-btn"
                  onClick={handleConfirmExistingRestock}
                  className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-emerald-700"
                >
                  <CheckCircle2 aria-hidden="true" className="h-4 w-4" />
                  <span>Add Stock &amp; Scan Next</span>
                </button>
                <button
                  type="button"
                  data-testid="edit-existing-product-btn"
                  onClick={handleEditExistingProduct}
                  className="inline-flex h-12 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
                >
                  <Pencil aria-hidden="true" className="h-4 w-4 text-indigo-600" />
                  <span>Edit Product Details</span>
                </button>
              </div>

              <button
                type="button"
                onClick={resetForNextProduct}
                className="mt-3 w-full text-center text-xs font-medium text-slate-500 hover:text-slate-700"
              >
                Cancel &amp; scan a different barcode
              </button>
            </div>
          )}

          {/* ================= STEP 2 CONTENT ================= */}
          {step === 2 && (
            <div className="space-y-3">
              {/* Captured Frame Preview + Animated AI Extraction Overlay */}
              {capturedPreviewUrl && (
                <div className="relative overflow-hidden rounded-xl border border-indigo-200 bg-slate-950">
                  <img
                    src={capturedPreviewUrl}
                    alt="Captured product front"
                    className="h-[260px] w-full object-contain sm:h-[280px]"
                  />
                  {extractingFront && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-950/75 px-4 text-center text-white backdrop-blur-[2px]">
                      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-indigo-600/90">
                        <Loader2 aria-hidden="true" className="h-6 w-6 animate-spin text-white" />
                      </div>
                      <p className="text-sm font-semibold">
                        Reading product name, brand &amp; details with AI...
                      </p>
                    </div>
                  )}
                </div>
              )}

              {!isOnline && (
                <div
                  data-testid="stock-inward-offline-notice"
                  className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900"
                >
                  <WifiOff aria-hidden="true" className="h-4 w-4 shrink-0 text-amber-600" />
                  <span>Offline — enter product name &amp; price manually</span>
                </div>
              )}

              {/* Primary 48px+ Indigo Capture CTA */}
              <button
                type="button"
                data-testid="capture-front-extract-btn"
                disabled={!isOnline || extractingFront || !isCameraActive || !videoReady}
                onClick={() => void handleCaptureFrontFromCamera()}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-55"
              >
                {extractingFront ? (
                  <>
                    <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
                    <span>Reading Product Details with AI...</span>
                  </>
                ) : (
                  <>
                    <Camera aria-hidden="true" className="h-5 w-5" />
                    <span>Capture Front &amp; Extract Details</span>
                  </>
                )}
              </button>

              {/* Secondary Subtle Fallbacks */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 pt-0.5 text-xs">
                <button
                  type="button"
                  data-testid="upload-front-photo-btn"
                  disabled={!isOnline || extractingFront}
                  onClick={() => frontUploadInputRef.current?.click()}
                  className="inline-flex h-10 items-center gap-1.5 font-semibold text-indigo-600 hover:text-indigo-700 disabled:opacity-50"
                >
                  <ImagePlus aria-hidden="true" className="h-3.5 w-3.5" />
                  <span>Upload Photo Instead</span>
                </button>
                <button
                  type="button"
                  data-testid="skip-front-photo-btn"
                  disabled={extractingFront}
                  onClick={handleSkipFrontPhoto}
                  className="inline-flex h-10 items-center gap-1 font-semibold text-slate-600 hover:text-slate-900 disabled:opacity-50"
                >
                  <span>Skip Photo — Enter Manually</span>
                  <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* ================= STEP 3 CONTENT: REVIEW, EDIT & ADD ================= */}
          {step === 3 && draft !== null && (
            <div className="space-y-4">
              {/* Top Summary Row: Thumbnail + Locked Barcode + AI Status + Retake */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
                <div className="flex min-w-0 items-center gap-3">
                  {capturedPreviewUrl ? (
                    <img
                      src={capturedPreviewUrl}
                      alt="Captured product thumbnail"
                      className="h-12 w-12 shrink-0 rounded-lg border border-slate-200 bg-slate-50 object-cover"
                    />
                  ) : (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-indigo-600">
                      <ScanBarcode aria-hidden="true" className="h-5 w-5" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        data-testid="step3-locked-barcode"
                        className="font-mono text-sm font-bold text-slate-900 tabular-nums"
                      >
                        {draft.barcode}
                      </span>
                      <span
                        data-testid="step3-origin-badge"
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                          draft.origin === 'ai'
                            ? 'bg-indigo-50 text-indigo-700'
                            : draft.origin === 'existing'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {draft.origin === 'ai' && (
                          <Sparkles aria-hidden="true" className="h-3 w-3" />
                        )}
                        <span>
                          {draft.origin === 'ai'
                            ? 'AI Auto-Filled'
                            : draft.origin === 'existing'
                              ? 'Editing Inventory Item'
                              : 'Manual Entry'}
                        </span>
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Verify details below and save directly to your catalog.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setCapturedPreviewUrl(null);
                    setBackLabelSnapOpen(false);
                    setStep(2);
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
                >
                  <Camera aria-hidden="true" className="h-3.5 w-3.5" />
                  <span>Retake Photo</span>
                </button>
              </div>

              {/* AI Note / Amber Fallback Notice */}
              {aiNotice && (
                <div
                  className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                    aiNotice.tone === 'warning'
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : 'border-indigo-200 bg-indigo-50/70 text-indigo-900'
                  }`}
                >
                  {aiNotice.tone === 'warning' ? (
                    <AlertTriangle
                      aria-hidden="true"
                      className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                    />
                  ) : (
                    <Sparkles
                      aria-hidden="true"
                      className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600"
                    />
                  )}
                  <span>{aiNotice.text}</span>
                </div>
              )}

              {/* Clean Editable Form */}
              <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
                {/* Product Name */}
                <div>
                  <label
                    htmlFor="wizard-product-name"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Product Name <span className="text-rose-600">*</span>
                  </label>
                  <input
                    id="wizard-product-name"
                    type="text"
                    value={draft.name}
                    onChange={(e) => {
                      setDraft({ ...draft, name: e.target.value });
                      setFormErrors((prev) => ({ ...prev, name: undefined }));
                    }}
                    placeholder="e.g. Calcium + Vitamin D3"
                    className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                  />
                  {formErrors.name && (
                    <p className="mt-1 text-xs font-medium text-rose-600">{formErrors.name}</p>
                  )}
                </div>

                {/* Brand & Category */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="wizard-product-brand"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Brand
                    </label>
                    <input
                      id="wizard-product-brand"
                      type="text"
                      value={draft.brand}
                      onChange={(e) => setDraft({ ...draft, brand: e.target.value })}
                      placeholder="e.g. HK Vitals, Amul, Parle"
                      className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="wizard-product-category"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Product Type / Category
                    </label>
                    <select
                      id="wizard-product-category"
                      value={draft.category}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          category: e.target.value as ProductCategory,
                        })
                      }
                      className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                    >
                      {PRODUCT_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Pack Size / Weight */}
                <div>
                  <label
                    htmlFor="wizard-product-packsize"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Pack Size / Weight
                  </label>
                  <input
                    id="wizard-product-packsize"
                    type="text"
                    value={draft.packSize}
                    onChange={(e) => setDraft({ ...draft, packSize: e.target.value })}
                    placeholder="e.g. 250g, 500ml, 60 Tablets"
                    className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                {/* MRP & Selling Price + Compact "Snap Back Label for MRP" */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="wizard-product-mrp"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        MRP (₹)
                      </label>
                      {mrpMissingHighlight && (
                        <button
                          type="button"
                          data-testid="snap-back-label-mrp-btn"
                          onClick={() => setBackLabelSnapOpen((prev) => !prev)}
                          className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 transition-colors hover:bg-indigo-100"
                        >
                          <Camera aria-hidden="true" className="h-3 w-3" />
                          <span>Snap Back Label for MRP</span>
                        </button>
                      )}
                    </div>
                    <input
                      id="wizard-product-mrp"
                      type="number"
                      step="0.01"
                      min="0"
                      value={draft.mrp}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDraft((cur) =>
                          cur
                            ? {
                                ...cur,
                                mrp: val,
                                price:
                                  cur.price.trim() === '' || cur.price === cur.mrp
                                    ? val
                                    : cur.price,
                                aiNeedsMrpEntry: false,
                              }
                            : cur
                        );
                        setFormErrors((prev) => ({ ...prev, mrp: undefined, price: undefined }));
                      }}
                      placeholder="Optional (defaults to selling price)"
                      className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 tabular-nums placeholder:font-sans placeholder:text-xs placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                    />
                    {formErrors.mrp && (
                      <p className="mt-1 text-xs font-medium text-rose-600">{formErrors.mrp}</p>
                    )}
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="wizard-product-price"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        Selling Price (₹) <span className="text-rose-600">*</span>
                      </label>
                      {mrpMissingHighlight && draft.price.trim() === '' && (
                        <span className="text-[11px] font-semibold text-amber-700">
                          Enter selling price
                        </span>
                      )}
                    </div>
                    <input
                      id="wizard-product-price"
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={draft.price}
                      onChange={(e) => {
                        setDraft({
                          ...draft,
                          price: e.target.value,
                          aiNeedsMrpEntry: false,
                        });
                        setFormErrors((prev) => ({ ...prev, price: undefined }));
                      }}
                      placeholder="0.00"
                      className={`mt-1 h-11 w-full rounded-lg border px-3.5 font-mono text-sm font-semibold text-slate-900 tabular-nums focus:outline-none ${
                        mrpMissingHighlight && draft.price.trim() === ''
                          ? 'border-amber-400 bg-amber-50/50 focus:border-indigo-500 focus:bg-white'
                          : 'border-slate-300 bg-white focus:border-indigo-500'
                      }`}
                    />
                    {formErrors.price && (
                      <p className="mt-1 text-xs font-medium text-rose-600">{formErrors.price}</p>
                    )}
                  </div>
                </div>

                {/* Stock Qty (+5, +10, +24 chips) & GST Slab (0%, 5%, 12%, 18% pills) */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="wizard-product-stock"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Stock Qty <span className="text-rose-600">*</span>
                    </label>
                    <div className="mt-1 flex items-center gap-2">
                      <input
                        id="wizard-product-stock"
                        type="number"
                        step="1"
                        min="0"
                        value={draft.stockQty}
                        onChange={(e) => {
                          setDraft({ ...draft, stockQty: e.target.value });
                          setFormErrors((prev) => ({ ...prev, stockQty: undefined }));
                        }}
                        className="h-11 w-24 rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm font-bold text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none"
                      />
                      <div className="flex flex-1 items-center gap-1.5">
                        {STEP3_STOCK_CHIPS.map((qty) => (
                          <button
                            key={qty}
                            type="button"
                            onClick={() => {
                              const current = parseInt(draft.stockQty, 10);
                              const nextVal = (Number.isFinite(current) && current >= 0 ? current : 0) + qty;
                              setDraft({ ...draft, stockQty: String(nextVal) });
                              setFormErrors((prev) => ({ ...prev, stockQty: undefined }));
                            }}
                            className="h-11 flex-1 rounded-lg border border-slate-200 bg-slate-50 font-mono text-xs font-semibold text-slate-700 tabular-nums transition-colors hover:bg-slate-100"
                          >
                            +{qty}
                          </button>
                        ))}
                      </div>
                    </div>
                    {formErrors.stockQty && (
                      <p className="mt-1 text-xs font-medium text-rose-600">
                        {formErrors.stockQty}
                      </p>
                    )}
                  </div>

                  <div>
                    <span className="block text-xs font-semibold text-slate-700">GST Slab</span>
                    <div
                      role="group"
                      aria-label="GST Slab"
                      className="mt-1 grid grid-cols-4 gap-1.5"
                    >
                      {GST_SLABS.map((slab: GstSlab) => {
                        const active = draft.gstRate === slab;
                        return (
                          <button
                            key={slab}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setDraft({ ...draft, gstRate: slab })}
                            className={`h-11 rounded-lg border font-mono text-xs font-semibold tabular-nums transition-colors ${
                              active
                                ? 'border-indigo-600 bg-indigo-600 text-white'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {slab}%
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Sticky Bottom Action Bar for Step 3 */}
        {step === 3 && draft !== null && (
          <div className="flex flex-col gap-2.5 border-t border-slate-200 bg-white px-4 py-3.5 sm:flex-row-reverse sm:px-5">
            <button
              type="button"
              data-testid="add-inventory-scan-next-btn"
              disabled={savingProduct}
              onClick={() => handlePersistDraft(true)}
              className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-55"
            >
              <span>
                {draft.origin === 'existing'
                  ? 'Save Changes & Scan Next'
                  : 'Add to Inventory & Scan Next'}
              </span>
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </button>
            <button
              type="button"
              data-testid="save-and-finish-btn"
              disabled={savingProduct}
              onClick={() => handlePersistDraft(false)}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-55"
            >
              <CheckCircle2 aria-hidden="true" className="h-4 w-4 text-emerald-600" />
              <span>Save &amp; Finish</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
