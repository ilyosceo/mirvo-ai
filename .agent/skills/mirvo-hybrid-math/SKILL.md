---
name: mirvo-hybrid-math-engine
version: 1.0.0
target_ide: Google Antigravity
stack: React 18 + Vite + Tailwind CSS + Mafs + Math.js + KaTeX + GSAP
scope: Universal JSON-Driven Interactive STEM Board (Phase 1: Core Engine, Phase 2: LLM & Modal Ready)
---

# MIRVO HYBRID MATH ENGINE — ANTIGRAVITY TEXNIK SKILLI (`SKILL.md`)

> **AGENTGA QAT’IY KO‘RSATMA:** Sen **Mirvo AI** loyihasining **universal interaktiv matematika doskasi**ni quruvchi bosh frontend muhandisisan. Bundan buyon har bir mavzu uchun alohida 700 qatorlik HTML/SVG fayl yozish **QAT’IYAN TAQIQLANADI**. Sening vazifang — **Mafs + Math.js + KaTeX + GSAP** asosida **15 qatorlik JSON** orqali istalgan matematik funksiyani 60 FPS tezlikda jonli chiza oladigan bitta mustahkam dvigatel yaratishdir.

---

## 1. MAJBURIY TEXNOLOGIK STEK VA VERSIYA QOIDALARI

Loyiha `package.json` faylida quyidagi aniq va bir-biri bilan ziddiyatsiz paketlar ishlatilishi shart:

* **React 18 (`react@^18.3.1`, `react-dom@^18.3.1`):** `mafs` kutubxonasi bilan peer-dependency xatosi chiqmasligi uchun React 19 emas, aynan **React 18** ishlatilsin.
* **Vite (`vite@^5.4.10` + `@vitejs/plugin-react`):** Tezkor yig‘ish va HMR uchun.
* **Mafs (`mafs@^0.18.8`):** 60 FPS interaktiv koordinata tekisligi, `Plot.OfX`, `Line.ThroughPoints`, `Polygon`, `useMovablePoint`. Majburiy import: `import "mafs/core.css";`.
* **Math.js (`mathjs@^13.2.0`):** Foydalanuvchi yoki JSON kiritgan **istalgan** formulani (`sin(x)`, `x^3 - 3*x`, `exp(-0.3*x^2)`, `log(abs(x)+1)`) xavfsiz `compile`, `parse`, `derivative`, `simplify` qilish uchun.
* **KaTeX (`katex@^0.16.11`):** Barcha matematik formulalarni kitobdek tiniq chiqarish uchun. Majburiy import: `import "katex/dist/katex.min.css";`.
* **GSAP (`gsap@^3.12.5`):** Mirvik SVG maskotining 60 FPS nafas olishi, ko‘z kuzatuvi, 4 xil kayfiyat reaksiyasi va panel o‘tishlari uchun.

---

## 2. QAT’IY TAQIQLAR (ANTIGRAVITY XATO QILMASLIGI UCHUN)

Quyidagi 6 ta xatoning birortasiga ham yo‘l qo‘yma:

1. **SOXTA PRESET (HARDCODE) TAQIQLANADI:** Doska faqat 3–4 ta oldindan yozilgan funksiyaga bog‘lanib qolmasin. `mathjs` orqali kiritilgan *istalgan* ifoda real vaqtda hisoblanishi shart.
2. **MATEMATIK BUZISH TAQIQLANADI:** `sin(x)` deganda uni chiroyli ko‘rinsin deb `1.5 * sin(x)` qilib chizma! Grafik ham, $f'(x)$ qiymati ham, integral ham kiritilgan formulaga **100% aniq** mos kelishi kerak (masalan, $f(x)=\sin(x)$ da $x=0.81$ bo‘lsa, $f'(0.81) \approx 0.69$ chiqishi shart).
3. **QORA FONDA QORA KATEX TAQIQLANADI:** Dark-mode da `.katex` va `.katex *` hech qachon standart qora rangda qolmasin — majburiy yorqin rang (`#F8FAFC`, `#38BDF8`, `#4ADE80`, `#FBBF24`) berilsin.
4. **EVAL() TAQIQLANADI:** Formula hisoblashda xavfli `eval()` yoki `new Function()` ishlatma — faqat `mathjs` (`parse` + `compile`) ishlat va `NaN` / `Infinity` / `|y| > 500` qiymatlarni xavfsiz filtrla.
5. **SOXTA AI JAVOBLAR TAQIQLANADI:** 1-bosqichda LLM va ovoz so‘ralmagan bo‘lsa, soxta chat oynasi yoki «Gapiryapti» degan aldamchi tugmalar qo‘yma. Ekranda faqat haqiqiy ishlaydigan vositalar bo‘lsin.
6. **MOBIL SKROLL BLOKIROVKASI:** `.MafsView` ustida `touch-action: none !important;` bo‘lishi shart, aks holda telefonda nuqtani surayotganda butun sahifa qimirlab ketadi.

---

## 3. UNIVERSAL JSON DVIGATEL SXEMASI (15 QATOR = 1 TA DARS)

Ilovaning butun holati yagona JSON sxemadan boshqarilishi va istalgan payt `applyBoardJson(json)` orqali yangilanishi shart (bu 2-bosqichda LLM ulashni 5 daqiqalik ishga aylantiradi):

```json
{
  "engine": "mafs_calculus",
  "fn": "sin(x)",
  "mode": "hybrid",
  "x": 0.8,
  "bounds": [0, 3.14],
  "layers": {
    "derivative": true,
    "tangent": true,
    "integral": true,
    "riemann": false,
    "riemannN": 12
  }
}
```

### JSON Dvigatel talablari:
* Foydalanuvchi doskada nuqtani sursa yoki qatlamni yoqsa, JSON oynasi **real vaqtda** yangilanib tursin.
* Foydalanuvchi JSON matnini qo‘lda tahrirlab **«JSON ni qo‘llash»** tugmasini bossa, `JSON.parse` + `compileMathExpression` tekshiruvidan o‘tib doska darhol qayta chizilsin; xato bo‘lsa o‘zbekcha tushunarli xabar chiqsin.

---

## 4. MATEMATIK HISOBLASH STANDARTI (`src/utils/mathEngine.ts`)

1. **Ramziy + Sonli hosila:** Avval `mathjs.derivative(parsedNode, "x")` va `simplify` bilan aniq ramziy formula ($f'(x)$) va uning KaTeX LaTeX matni olinadi. Agar funksiya ramziy hosilalanmasa (masalan, `abs(x)`), avtomatik ravishda markaziy ayirma usuliga o‘tadi:
   $$f'(x) \approx \frac{f(x+h) - f(x-h)}{2h}, \quad h = 10^{-4}$$
2. **Aniq integral va uzluksiz Polygon:** $[a, b]$ oralig‘ida kamida 100 ta nuqtada trapetsiya usuli bilan integral hisoblanadi; uzilish (`NaN` / asimptota) bor joylarda poligon segmentlarga ajratiladi, shunda `Mafs` hech qachon qulab tushmaydi.
3. **Riman yig‘indisi:** O‘rta nuqta (midpoint) qoidasi bilan $N \in [4, 60]$ ta to‘rtburchak chiziladi va $\sum_{i=1}^{N} f(x_i^*)\Delta x$ qiymati aniq integral bilan yonma-yon solishtiriladi.
4. **Urinma chiziq va qiyalik uchburchagi:** $y = y_0 + f'(x_0)(x - x_0)$ tenglamasi KaTeX da chiqadi; doskada esa $\Delta x = 1$ (tik joylarda $0.5$) va $\Delta y = f'(x_0)\Delta x$ uchburchagi ko‘rinadi.

---

## 5. VIZUAL ESTETIKA (3BLUE1BROWN DARK-MODE) VA GSAP MIRVIK

### 5.1. Qat’iy ranglar tizimi
* **Sahifa foni:** `#070B14`, **Kartochkalar:** `#0F172A`, **Doska foni (`--mafs-bg`):** `#0B1120`
* **Asosiy funksiya $f(x)$:** Cyan `#38BDF8` (`weight={3}`)
* **Hosila grafigi $f'(x)$:** Binafsha shtrix `#A78BFA` (`style="dashed"`)
* **Urinma va qiyalik uchburchagi:** Zumrad yashil `#22C55E`
* **Integral yuzasi va Riman to‘rtburchaklari:** Qahrabo `#F59E0B`
* **Suriladigan nuqta $P(x_0, f(x_0))$:** Yorqin pushti `#F43F5E`

### 5.2. GSAP Mirvik Maskoti (`src/components/MirvikMascot.tsx`)
* **Uzluksiz harakat:** GSAP `yoyo` nafas olish/suzish animatsiyasi + tasodifiy tabiiy ko‘z pirpiratish.
* **Ko‘z kuzatuvi:** Qorachiqlar ham sichqonchani, ham doskada surilayotgan pushti nuqtani silliq kuzatadi.
* **4 xil kayfiyat (`friendly`, `angry`, `celebrate`, `calm`):**
  * `angry`: qoshlar chimiriladi, gorizontal keskin silkinish.
  * `celebrate`: elastik sakrash + SVG uchqunlar portlashi (sparkle burst).
  * `calm`: sokin sekin nafas olish va yumshoq nigoh.
* **Mahalliy interaktiv tekshiruv (LLM siz):** O‘quvchi nuqtani ekstremumga ($|f'(x)| < 0.05$) olib borsa yoki **«Tekshirish»** tugmasini bossa: to‘g‘ri bo‘lsa `celebrate` + *«Yashavor! Ana, kalla ishladi!»*, noto‘g‘ri bo‘lsa `angry` + *«Hoy dangasaxon, hali chiziq qiya turibdi-ku!»* reaksiyasi darhol ishlaydi.

---

## 6. LOYIHA PAPKA TUZILMASI (MODULLI REACT)

```text
mirvo-stem-board/
├── package.json
├── vite.config.ts
├── index.html
└── src/
    ├── main.tsx                     # mafs/core.css + katex.min.css import
    ├── index.css                    # Dark-mode .MafsView va .katex kontrast qoidalari
    ├── types/board.ts               # BoardConfig JSON sxemasi va Telemetry tiplari
    ├── utils/mathEngine.ts          # Math.js parser, hosila, trapetsiya, Riman, LaTeX
    ├── components/
    │   ├── Latex.tsx                # Yorqin kontrastli KaTeX wrapper
    │   ├── MirvikMascot.tsx         # GSAP animatsiyali SVG maskot (4 mood + eye tracking)
    │   ├── MathBoard.tsx            # Mafs 60 FPS doska (nuqta P, chegaralar a/b, qatlamlar)
    │   ├── FormulaPanel.tsx         # Jonli KaTeX panel + ekstremum topshiriq kartasi
    │   └── JsonEnginePanel.tsx      # 15 qatorlik jonli JSON muharriri va «Qo‘llash»
    └── App.tsx                      # Barcha panellarni yagona state bilan bog‘lash
```

---

## 7. TOPSHIRISH OLDIDAN MAJBURIY TEKSHIRUV (SELF-AUDIT CHECKLIST)

Agent ishni yakunlashdan oldin quyidagi 6 bandni tekshirib tasdiqlashi shart:

1. `npm run build` xatosiz (`0 errors`) yakunlandimi?
2. `sin(x)` tanlanganda $x = 0.80$ atrofida $f'(x) \approx 0.70$ (aniq $\cos(0.80)$) chiqyaptimi?
3. Formula qatoriga `x^3 - 3*x` va `abs(x)` yozib **Chizish** bosilganda ikkalasi ham xatosiz chizilyaptimi?
4. Qora fonda barcha KaTeX formulalari (`f(x)`, `f'(x)`, urinma, integral) ko‘zga yaqqol ko‘rinyaptimi?
5. Riman slayderi `4` dan `60` gacha silliq ishlayaptimi va `a`, `b` sariq nuqtalari X o‘qida surilyaptimi?
6. **JSON Dvigatel** ichida `"fn": "0.5 * x^2 - 1"` deb o‘zgartirib **JSON ni qo‘llash** bosilganda doska darhol yangilanyaptimi?
