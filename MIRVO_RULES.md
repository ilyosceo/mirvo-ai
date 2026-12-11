# MIRVO — STRICT ENGINEERING RULES (DO NOT VIOLATE)

## 1. Anti-Scope-Creep Law
- Build ONLY what is explicitly requested in the current task.
- NEVER add extra buttons, modals, settings panels, dark-mode toggles, animations, or "nice-to-have" features unless explicitly asked.
- NEVER refactor, rename, or modify unrelated files.
- NEVER install new npm packages or CDNs without explicit approval.

## 2. Locked Product Architecture
- Exactly 4 screens: Home -> Phase 1 (Lesson, view-only) -> Phase 2 (Lab + Live Q&A) -> Phase 3 (Targeted Recall).
- 2-Layer decoupling: Visual Core (HTML/SVG/JS, `MirvoRuntime`, `MessageChannel`) is NEVER regenerated per user; Persona Layer only sends scripts, `analogySafe` captions, and commands.
- Zero-dependency lightweight 2D/2.5D SVG + Vanilla JS for all visuals.
- Mobile-native CSS: `100dvh` (not `100vh`), pull-to-refresh enabled on Home (`overscroll-behavior-y: auto`), `touch-action: none` ONLY on slider thumbs/canvases.

## 3. Mandatory Execution Protocol (Plan-First Gate)
Before editing ANY code, you MUST reply ONLY with:
1. **Exact files to edit/create** (maximum 3 files per task).
2. **Exact changes** in 3–5 bullet points.
3. **Explicitly untouched** (what you will NOT change).
Then STOP and wait for my approval ("OK" / "Yoz") before writing a single line of code.

## 4. Zero-Hardcoding Rule
- The core Mirvo app (UI shell, controls, `MirvoRuntime`, connectors) MUST be 100% topic-agnostic and persona-agnostic.
- NEVER hardcode any specific topic name, physics variable (like `U`, `R`, `I`), formula, or fixed profession buttons inside the app shell.
- Every interactive control (sliders, toggles, steps, captions) MUST be rendered dynamically from the loaded lesson's manifest schema.
- Proof test: the exact same app shell must run two completely unrelated lessons (e.g., an electrical circuit AND a math curve or biological process) with ZERO changes to core app code.

