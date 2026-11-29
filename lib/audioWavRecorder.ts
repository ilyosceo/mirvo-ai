/**
 * Universal cross-browser microphone recorder that outputs compact 16 kHz mono 16-bit PCM WAV base64,
 * compatible 100% with DashScope qwen3.8-omni-flash input_audio (Chrome, Safari, Firefox, Edge, Mobile).
 */
export interface ActiveMicRecording {
  stop: () => Promise<{ wavBase64: string; durationSec: number }>;
  cancel: () => void;
}

function encodeMonoPcm16Wav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format = 1
  view.setUint16(22, 1, true); // Mono = 1 channel
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // 16-bit
  writeAscii(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }
  return buffer;
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function downsampleTo16kMono(audioBuffer: AudioBuffer): Float32Array {
  const targetRate = 16000;
  const ch0 = audioBuffer.getChannelData(0);
  const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;
  const mono = new Float32Array(ch0.length);
  for (let i = 0; i < ch0.length; i++) {
    mono[i] = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
  }

  if (audioBuffer.sampleRate === targetRate) {
    return mono;
  }

  const ratio = audioBuffer.sampleRate / targetRate;
  const outLength = Math.max(1, Math.round(mono.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const srcIdx = i * ratio;
    const i0 = Math.floor(srcIdx);
    const i1 = Math.min(mono.length - 1, i0 + 1);
    const frac = srcIdx - i0;
    out[i] = mono[i0] * (1 - frac) + mono[i1] * frac;
  }
  return out;
}

export async function startMirvikMicRecording(): Promise<ActiveMicRecording> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('Brauzeringiz mikrofonni qo‘llab-quvvatlamaydi.');
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(stream);
  const startedAt = performance.now();

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  recorder.start(150);

  const stopTracks = () => {
    stream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // ignore
      }
    });
  };

  return {
    cancel() {
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        // ignore
      }
      stopTracks();
    },
    stop() {
      return new Promise((resolve, reject) => {
        recorder.onstop = async () => {
          stopTracks();
          try {
            const rawBlob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
            const rawBuf = await rawBlob.arrayBuffer();
            const AudioCtx =
              window.AudioContext ||
              (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            const ctx = new AudioCtx();
            try {
              const decoded = await ctx.decodeAudioData(rawBuf.slice(0));
              const mono16k = downsampleTo16kMono(decoded);
              const wavBuf = encodeMonoPcm16Wav(mono16k, 16000);
              resolve({
                wavBase64: arrayBufferToBase64(wavBuf),
                durationSec: Math.max(0.2, decoded.duration),
              });
            } finally {
              void ctx.close().catch(() => {});
            }
          } catch (err) {
            reject(
              err instanceof Error
                ? err
                : new Error('Ovoz yozuvini qayta ishlashda xatolik yuz berdi.')
            );
          }
        };

        try {
          if (recorder.state !== 'inactive') {
            recorder.stop();
          } else {
            stopTracks();
            reject(new Error('Mikrofon yozuvi to‘xtab qolgan.'));
          }
        } catch (err) {
          stopTracks();
          reject(err instanceof Error ? err : new Error('Mikrofon xatosi'));
        }
      });
    },
  };
}
