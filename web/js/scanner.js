// Lecture de QR codes et de codes-barres (ISBN, EAN) avec la caméra.
// Utilise le lecteur intégré du navigateur quand il existe (Chrome/Android),
// sinon jsQR pour les QR codes et ZXing (chargé à la demande) pour les codes-barres.

/* global BarcodeDetector, jsQR, ZXing */

const loaded = {};
function loadScript(src) {
  if (!loaded[src]) {
    loaded[src] = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error('Chargement du lecteur impossible (hors ligne ?).'));
      document.head.appendChild(s);
    });
  }
  return loaded[src];
}

async function nativeFormats() {
  if (!('BarcodeDetector' in window)) return [];
  try {
    return await BarcodeDetector.getSupportedFormats();
  } catch {
    return [];
  }
}

// mode : 'qr' (étiquettes), 'barcode' (ISBN/EAN), 'both' (les deux)
// onCode(texte) est appelée à chaque lecture ; renvoyer true arrête le scan.
export async function startCamera({ video, mode, onCode }) {
  if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    const e = new Error("La caméra n'est disponible que sur une connexion sécurisée (https).");
    e.insecure = true;
    throw e;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
      audio: false,
    });
  } catch (err) {
    throw new Error(
      err && err.name === 'NotAllowedError'
        ? 'Accès à la caméra refusé. Autorisez-le dans les réglages du navigateur.'
        : "Impossible d'utiliser la caméra.",
    );
  }
  let stopped = false;
  const stop = () => {
    stopped = true;
    stream.getTracks().forEach((t) => t.stop());
  };
  video.srcObject = stream;
  video.setAttribute('playsinline', '');
  await video.play();

  const wantQr = mode === 'qr' || mode === 'both';
  const wantBar = mode === 'barcode' || mode === 'both';
  const formats = await nativeFormats();
  const nativeWanted = [];
  if (wantQr && formats.includes('qr_code')) nativeWanted.push('qr_code');
  if (wantBar && formats.includes('ean_13')) nativeWanted.push('ean_13', 'ean_8', 'upc_a', 'upc_e');
  const nativeQr = !wantQr || nativeWanted.includes('qr_code');
  const nativeBar = !wantBar || nativeWanted.includes('ean_13');
  const detector = nativeWanted.length ? new BarcodeDetector({ formats: nativeWanted.filter((f) => formats.includes(f)) }) : null;

  // ZXing lit tout (QR et codes-barres) : on ne le charge que s'il manque quelque chose en natif.
  let zxingReader = null;
  if (!nativeQr || !nativeBar) {
    if (wantBar) {
      await loadScript('/vendor/zxing.min.js');
      const hints = new Map();
      const fmts = [ZXing.BarcodeFormat.EAN_13, ZXing.BarcodeFormat.EAN_8, ZXing.BarcodeFormat.UPC_A, ZXing.BarcodeFormat.UPC_E];
      if (wantQr && !nativeQr) fmts.push(ZXing.BarcodeFormat.QR_CODE);
      hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, fmts);
      hints.set(ZXing.DecodeHintType.TRY_HARDER, true);
      zxingReader = new ZXing.MultiFormatReader();
      zxingReader.setHints(hints);
    }
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let last = '';
  let lastAt = 0;

  const frame = (width) => {
    const w = Math.min(width, video.videoWidth || width);
    const h = Math.round(((video.videoHeight || 3 * w / 4) / (video.videoWidth || w)) * w);
    canvas.width = w;
    canvas.height = h;
    ctx.drawImage(video, 0, 0, w, h);
    return { w, h };
  };

  const readOnce = async () => {
    if (video.readyState < 2) return '';
    if (detector) {
      try {
        const codes = await detector.detect(video);
        if (codes.length) return codes[0].rawValue;
      } catch {
        /* image pas prête */
      }
    }
    if (!nativeQr && wantQr && typeof jsQR === 'function') {
      const { w, h } = frame(480);
      const r = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
      if (r && r.data) return r.data;
    }
    if (zxingReader) {
      frame(960);
      try {
        const lum = new ZXing.HTMLCanvasElementLuminanceSource(canvas);
        const bitmap = new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(lum));
        return zxingReader.decode(bitmap).getText();
      } catch {
        /* rien de lisible sur cette image */
      }
    }
    return '';
  };

  const tick = async () => {
    if (stopped) return;
    const text = await readOnce();
    if (text && !stopped && (text !== last || Date.now() - lastAt > 2500)) {
      last = text;
      lastAt = Date.now();
      let done = false;
      try {
        done = await onCode(text);
      } catch (e) {
        console.error(e);
      }
      if (done) return stop();
    }
    setTimeout(tick, 150);
  };
  tick();
  return { stop };
}
