import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pocDir = path.join(rootDir, 'public', 'poc', 'ohm-law');

function loadLocalGeminiKeys() {
  const envPath = path.join(rootDir, '.env.local');
  const raw = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
  const keys = [];
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^(?:GEMINI_API_KEYS|GEMINI_API_KEY_\d+|GEMINI_API_KEY)\s*=\s*(.+)$/);
    if (!m) continue;
    const parts = m[1]
      .replace(/^['"]|['"]$/g, '')
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 20);
    for (const k of parts) {
      if (!keys.includes(k)) keys.push(k);
    }
  }
  return keys;
}

function wrapPcm24kToWav(pcmBuf, sampleRate = 24000) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuf.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuf.length, 40);
  return Buffer.concat([header, pcmBuf]);
}

function getWavDurationSec(wavBuf) {
  if (wavBuf.length < 44) return 0;
  const byteRate = wavBuf.readUInt32LE(28) || 48000;
  // Walk chunks to find 'data'
  let offset = 12;
  while (offset + 8 <= wavBuf.length) {
    const id = wavBuf.subarray(offset, offset + 4).toString('ascii');
    const size = wavBuf.readUInt32LE(offset + 4);
    if (id === 'data') {
      const actualBytes = Math.min(size, wavBuf.length - (offset + 8));
      return actualBytes / byteRate;
    }
    offset += 8 + size + (size % 2);
  }
  return (wavBuf.length - 44) / byteRate;
}

const KEYS = loadLocalGeminiKeys();
if (KEYS.length === 0) {
  console.error('No GEMINI_API_KEYS found in .env.local');
  process.exit(1);
}

let keySlot = 0;

async function synthesizePuckWav(uzbekText) {
  const models = ['gemini-3.8-flash-tts', 'gemini-2.5-flash-preview-tts'];
  let lastErr = '';
  for (const model of models) {
    for (let attempt = 0; attempt < KEYS.length; attempt++) {
      const apiKey = KEYS[(keySlot + attempt) % KEYS.length];
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            contents: [{ parts: [{ text: uzbekText }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Puck' } },
              },
            },
          }),
        });
        if (!res.ok) {
          lastErr = `${model} HTTP ${res.status}`;
          continue;
        }
        const data = await res.json();
        const inline = data?.candidates?.[0]?.content?.parts?.find((p) => p?.inlineData?.data)?.inlineData;
        if (inline?.data) {
          keySlot = (keySlot + attempt + 1) % KEYS.length;
          const raw = Buffer.from(inline.data, 'base64');
          const isRiff =
            raw.length > 12 &&
            raw.subarray(0, 4).toString('ascii') === 'RIFF' &&
            raw.subarray(8, 12).toString('ascii') === 'WAVE';
          return isRiff ? raw : wrapPcm24kToWav(raw, 24000);
        }
      } catch (e) {
        lastErr = e.message;
      }
    }
  }
  throw new Error(`TTS failed: ${lastErr}`);
}

for (const persona of ['doctor', 'student']) {
  const scriptPath = path.join(pocDir, 'scripts', `${persona}.uz.json`);
  const script = JSON.parse(fs.readFileSync(scriptPath, 'utf8'));
  const outAudioDir = path.join(pocDir, 'audio', persona);
  fs.mkdirSync(outAudioDir, { recursive: true });

  let totalSec = 0;
  // Render in batches of 3 across the 3-key pool for speed
  for (let i = 0; i < script.beats.length; i += 3) {
    const batch = script.beats.slice(i, i + 3);
    await Promise.all(
      batch.map(async (beat) => {
        const wavPath = path.join(outAudioDir, `${beat.id}.wav`);
        let wavBuf;
        if (fs.existsSync(wavPath) && fs.statSync(wavPath).size > 4096) {
          wavBuf = fs.readFileSync(wavPath);
        } else {
          wavBuf = await synthesizePuckWav(beat.sayUz);
          fs.writeFileSync(wavPath, wavBuf);
        }
        const sec = getWavDurationSec(wavBuf);
        totalSec += sec;
        console.log(`  [${persona}/${beat.id}] ${sec.toFixed(2)}s (${(wavBuf.length / 1024).toFixed(0)} KB)`);
      })
    );
  }

  console.log(`==> [${persona.toUpperCase()}] TOTAL MEASURED DURATION: ${totalSec.toFixed(2)}s (Gate: 60s..110s)`);
  if (totalSec < 60 || totalSec > 110) {
    console.error(`DURATION GATE VIOLATION for ${persona}: ${totalSec.toFixed(2)}s is outside [60, 110]s!`);
    process.exit(2);
  }
}
console.log('[ALL_AUDIO_READY_OK]');
