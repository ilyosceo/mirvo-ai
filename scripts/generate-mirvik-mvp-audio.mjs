import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MODAL_URL =
  process.env.MODAL_BACKEND_URL ||
  'https://ilyosbekorolov135--mirvo-ai-backend-fastapi-app.us-east.modal.run';

const REACTION_ITEMS = [
  { id: 'hit_1', mood: 'celebrate', text: 'Yashavor! Ana, kalla ishlab ketdi-ku!' },
  { id: 'hit_2', mood: 'celebrate', text: 'Bo‘lar ekan-ku, polvon! Bomba natija!' },
  { id: 'miss_soft_1', mood: 'friendly', text: 'Hoy, shoshma! Doskaga tuzukroq qara-chi.' },
  { id: 'miss_soft_2', mood: 'friendly', text: 'Sal qoldi, bezzukcha! Yana ozgina sur!' },
  { id: 'miss_angry_1', mood: 'angry', text: 'Kalla qani, kalla?! Yana tavakkal bosdingmi?!' },
  { id: 'think_1', mood: 'calm', text: 'Bo‘pti, shoshma, boshqa tomondan tushuntiraman.' },
  { id: 'nudge_1', mood: 'angry', text: 'Uxlab qoldingmi, polvon? Sariq nuqtani surib ko‘r!' },
];

const LESSON_ITEMS = [
  {
    id: 'radar_step_0',
    mood: 'friendly',
    text: 'Voy, dangasaxon, nihoyat kirdingmi? Tasavvur qil: Toshkentdan Samarqandgacha uch yuz kilometrni uch soatda bosding, ya’ni o‘rtacha tezliging yuz. Lekin radar seni bir yuz yigirma bilan tushirib jarima yozdi! Doskadagi to‘q sariq chiziqqa qara.',
  },
  {
    id: 'radar_step_1',
    mood: 'friendly',
    text: 'Qarab o‘tirma, barmog‘ing bilan sariq nuqtani ushla-da, ko‘k nuqtaga yopishtirib kel! Oraliq qisqargan sari chiziq haqiqiy tezlikni ko‘rsata boshlaydi.',
  },
  {
    id: 'radar_step_2',
    mood: 'celebrate',
    text: 'Ana xolos! Vaqt oralig‘i nolga yaqinlashganda chiziq yo‘lga shundoq urinma bo‘lib yopishdi! Mana shu radar ushlagan lahzalik tezlik, olimlar bunga hosila, ya’ni ef shtrix iks deb nom qo‘yishgan!',
  },
  {
    id: 'radar_step_3',
    mood: 'friendly',
    text: 'Endi o‘zingni ko‘rsat, polvon! Ko‘k nuqtani egri chiziqning eng pastki tubiga surib bor-chi: yashil urinma tekis yotib qolsin, o‘sha nuqtada hosila nechaga teng bo‘ladi?',
  },
  {
    id: 'fast_charge_intro',
    mood: 'calm',
    text: 'Bo‘ldi, hazilni yig‘ishtirdik, asabiylashma. Kel telefonning tez zaryadidan ko‘ramiz: noldan ellik foizgacha batareya uchib to‘ladi, sakson foizdan keyin esa sekinlashib qoladi. Nuqtani eng tik ko‘tarilayotgan joyga surib ko‘r!',
  },
  {
    id: 'baklajka_intro',
    mood: 'calm',
    text: 'Kel unda oddiy baklajkaga suv quyishdan ko‘ramiz! Keng tagida suv sekin ko‘tariladi, tor bo‘g‘ziga kelganda esa shuv etib tepaga chiqadi. Grafikning eng tik joyini barmog‘ing bilan top-chi!',
  },
  {
    id: 'reels_intro',
    mood: 'calm',
    text: 'Unda Reels prosmotridan olamiz! Videoning jami ko‘rilishi boshqa narsa, ayni daqiqada trendga chiqib uchayotgan tezligi boshqa narsa. Nuqtani surib eng tez o‘sayotgan lahzani ushla!',
  },
];

async function fetchBatch(items, outDir, numStep = 28) {
  mkdirSync(outDir, { recursive: true });
  console.log(`Synthesizing ${items.length} clips into ${outDir} ...`);
  const resp = await fetch(`${MODAL_URL}/speak-batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items, num_step: numStep }),
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}: ${await resp.text()}`);
  }
  const json = await resp.json();
  const clips = json.clips || {};
  for (const [id, b64] of Object.entries(clips)) {
    const buf = Buffer.from(b64, 'base64');
    const path = resolve(outDir, `${id}.wav`);
    writeFileSync(path, buf);
    console.log(`  ✓ ${id}.wav (${(buf.length / 1024).toFixed(1)} KB)`);
  }
  console.log(`Batch done in ${json.genTimeSec}s!`);
}

await fetchBatch(REACTION_ITEMS, resolve(root, 'public/audio/reactions'), 24);
await fetchBatch(LESSON_ITEMS, resolve(root, 'public/audio/lessons/hosila'), 28);
console.log('ALL MIRVIK MVP AUDIO CLIPS GENERATED SUCCESSFULLY!');
