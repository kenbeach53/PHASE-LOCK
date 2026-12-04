---
inclusion: always
---

# Tech stack and conventions

## Stack
- Vite 8, TypeScript 7 (strict, `verbatimModuleSyntax`, no unused locals or params), vanilla DOM. **No UI framework**; keep it that way.
- Vitest 4 for unit tests (`tests/**/*.test.ts`, Node environment). Vitest 5 needs Node 22, so do not upgrade without checking CI.
- Fonts are self-hosted through `@fontsource/*`. Do not add CDN links (see the no-network rule in product.md).
- Runtime dependencies are fonts only. Ask before adding any new dependency.

## Commands
```
npm run dev        # http://localhost:5173
npm test           # vitest run
npm run typecheck  # tsc --noEmit
npm run build      # typecheck + vite build into dist/
npm run preview    # serve dist/ on :4173
```
Before calling work done: `npm run typecheck` and `npm test` pass, and `npm run build` succeeds. The gzipped JS bundle is about 48 KB; flag changes that grow it noticeably.

## Build and hosting
- `vite.config.ts` uses `base: './'`, so `dist/` works from any sub-path (GitHub Pages project sites, Cloudflare Pages, itch.io). Keep asset URLs relative; load worklets and workers with paths relative to the page or `new URL(..., import.meta.url)`.
- The microphone and AudioWorklet need a secure context: HTTPS or localhost.
- Deployment is the GitHub Actions workflow in `.github/workflows/deploy.yml` (GitHub Pages).

## Audio timing rules
- Never schedule sound from `setTimeout`, `requestAnimationFrame` or event handlers directly. The Web Worker clock (`src/audio/clock.ts`) ticks every 20 ms, and engines schedule 150 ms ahead on the `AudioContext` clock.
- Visuals read the audible time (`audibleTime()`), not `performance.now()`, so the picture matches what is heard.
- Every sound is synthesized live in `src/audio/voices.ts`. No samples.
- Onsets are detected in `public/worklets/onset-processor.js` (plain JS, self-contained; exports `OnsetDetector` for tests and only registers the processor inside the worklet scope).

## Models (change only with tests)
- Resonant: `m[n+1] = m[n] + T[n] + a·e`, `T[n+1] = T[n] + b·e + k·(T* − T[n])`, `e = asynchrony − pocket`. Leadership L: `a = 0.65L`, `b = 0.12L`, `k = 0.06(1−L)²`. Stable for 0 < b < a < 2.
- Orbit: Kuramoto with Heun integration (2 ms steps) ahead of the audio clock; SYMPATHY knob u maps to `K = u²` (`couplingFromKnob` in `src/orbit/kuramoto.ts`); natural frequencies clamped to ≥ 0. Wander is a sum of three OU processes (0.7, 3, 12 s).
- Lab: white and pink specimens share the same Gaussian draws and are normalised to the same σ; offsets are applied to the 8th-note grid and clamped to ±40 % of the pulse.

## Code style
- Small modules with named exports. DOM is built with the `h()` / `svg()` helpers in `src/ui/dom.ts`.
- Views implement the `View` interface in `src/ui/view.ts` (`activate`, `deactivate`, `frame`, `togglePlay`, optional `onKey`).
- Persisted state goes through `src/state/persist.ts` (`phaselock.v1.*` keys). Treat stored data and share links as untrusted: sanitize field by field against defaults.
- Interactive controls: native elements where possible; custom knobs use `role="slider"` with keyboard support (arrows, Page Up/Down, Home/End, double-click reset).
