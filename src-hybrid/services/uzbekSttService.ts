/**
 * Browser-agnostic 16 kHz Mono PCM16 WAV Voice Recorder for Qwen 3.8 Omni Flash (`input_audio`).
 * Replaces brittle `webkitSpeechRecognition` with standard `getUserMedia` + `MediaRecorder` + `AudioContext`.
 */

export interface WavVoiceRecorderHandle {
  stopAndEncodeWav: () => Promise<string | null>;
  cancel: () => void;
}

const TARGET_SAMPLE_RATE = 16000;

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // ignore
    }
  }
  return '';
}

function encodeMonoFloat32ToWavBase64(samples: Float32Array, sampleRate: number): string {
  const numSamples = samples.length;
  const byteLength = 44 + numSamples * 2;
  const buffer = new ArrayBuffer(byteLength);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // Standard 44-byte RIFF PCM16 mono WAV header
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // Subchunk1Size (PCM)
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, 1, true); // NumChannels = 1 (Mono)
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // ByteRate = SampleRate * BlockAlign
  view.setUint16(32, 2, true); // BlockAlign = 2 bytes
  view.setUint16(34, 16, true); // BitsPerSample = 16
  writeAscii(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

async function decodeAndResampleTo16kMono(rawBlob: Blob): Promise<Float32Array> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

  if (!AudioCtx) {
    throw new Error('AudioContext qo‘llab-quvvatlanmaydi.');
  }

  const arrayBuffer = await rawBlob.arrayBuffer();
  const tempCtx = new AudioCtx();
  let decoded: AudioBuffer;
  try {
    decoded = await tempCtx.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    void tempCtx.close().catch(() => {});
  }

  const targetLength = Math.max(1, Math.ceil(decoded.duration * TARGET_SAMPLE_RATE));

  if (typeof OfflineAudioContext !== 'undefined') {
    const offline = new OfflineAudioContext(1, targetLength, TARGET_SAMPLE_RATE);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    return rendered.getChannelData(0);
  }

  // Linear resample fallback
  const ch0 = decoded.getChannelData(0);
  const out = new Float32Array(targetLength);
  const ratio = (ch0.length - 1) / Math.max(1, targetLength - 1);
  for (let i = 0; i < targetLength; i++) {
    const idx = i * ratio;
    const lo = Math.floor(idx);
    const hi = Math.min(ch0.length - 1, lo + 1);
    const frac = idx - lo;
    out[i] = ch0[lo] * (1 - frac) + ch0[hi] * frac;
  }
  return out;
}

export async function startWavVoiceRecorder(callbacks: {
  onError: (messageUz: string) => void;
  onAutoStop?: (wavBase64: string) => void;
}): Promise<WavVoiceRecorderHandle | null> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    callbacks.onError('Ushbu brauzerda mikrofon orqali yozib olish qo‘llab-quvvatlanmaydi.');
    return null;
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
  } catch {
    callbacks.onError('Mikrofonga ruxsat berilmadi. Brauzer sozlamasidan ruxsat bering.');
    return null;
  }

  const mimeType = pickSupportedMimeType();
  let recorder: MediaRecorder;
  try {
    recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  } catch {
    stream.getTracks().forEach((t) => t.stop());
    callbacks.onError('Mikrofon yozuvchisini ishga tushirib bo‘lmadi.');
    return null;
  }

  const chunks: BlobPart[] = [];
  let cancelled = false;
  let finalized = false;

  const stopTracks = () => {
    stream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // ignore
      }
    });
  };

  recorder.ondataavailable = (ev: BlobEvent) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  const finalizeEncoding = async (): Promise<string | null> => {
    stopTracks();
    if (cancelled || chunks.length === 0) return null;
    const rawBlob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' });
    if (rawBlob.size < 256) return null;

    try {
      const mono16k = await decodeAndResampleTo16kMono(rawBlob);
      if (mono16k.length < TARGET_SAMPLE_RATE * 0.22) {
        callbacks.onError('Ovoz juda qisqa bo‘ldi — tugmani bosib savolingizni ayting.');
        return null;
      }
      return encodeMonoFloat32ToWavBase64(mono16k, TARGET_SAMPLE_RATE);
    } catch {
      callbacks.onError('Ovozni qayta ishlashda xatolik yuz berdi. Qayta urinib ko‘ring.');
      return null;
    }
  };

  const stopAndEncodeWav = (): Promise<string | null> => {
    if (finalized) return Promise.resolve(null);
    finalized = true;
    clearTimeout(autoStopTimer);

    if (recorder.state === 'inactive') {
      return finalizeEncoding();
    }

    return new Promise((resolve) => {
      recorder.onstop = () => {
        void finalizeEncoding().then(resolve);
      };
      try {
        recorder.stop();
      } catch {
        stopTracks();
        resolve(null);
      }
    });
  };

  // Safety 24-second cap so a forgotten mic never stays open indefinitely
  const autoStopTimer = window.setTimeout(() => {
    if (!finalized && !cancelled && callbacks.onAutoStop) {
      void stopAndEncodeWav().then((b64) => {
        if (b64) callbacks.onAutoStop?.(b64);
      });
    }
  }, 24000);

  try {
    recorder.start(150);
  } catch {
    clearTimeout(autoStopTimer);
    stopTracks();
    callbacks.onError('Mikrofonni ishga tushirib bo‘lmadi.');
    return null;
  }

  return {
    stopAndEncodeWav,
    cancel: () => {
      cancelled = true;
      finalized = true;
      clearTimeout(autoStopTimer);
      try {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      } catch {
        // ignore
      }
      stopTracks();
    },
  };
}
