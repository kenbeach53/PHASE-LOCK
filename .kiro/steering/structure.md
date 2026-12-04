---
inclusion: always
---

# Project structure

```
index.html                           single page; the app mounts from src/main.ts
public/favicon.svg
public/worklets/onset-processor.js   AudioWorklet onset detector (plain JS)
src/main.ts                          wiring: fonts, styles, audio init, engines, views, shell
src/audio/     core.ts (context, master chain, time mapping), clock.ts (worker ticks), voices.ts (synth kit)
src/dsp/       rng, fft, noise (1/f^β spectral synthesis), stats (DFA, spectra, autocorrelation, linreg)
src/engines/   metronome.ts (grid / organic / resonant host), resonant.ts (adaptive model, ghost test, analysis)
src/orbit/     kuramoto.ts, euclid.ts, engine.ts (lookahead integration, crossing interpolation), presets.ts, share.ts
src/lab/       engine.ts (machine / white / 1/f specimens, blind mapping)
src/input/     taps.ts (keys, pointer, MIDI, mic bus), mic.ts (worklet chain, loopback calibration), midi.ts
src/state/     persist.ts (validated localStorage)
src/ui/        dom.ts, knob.ts, controls.ts, canvas.ts, shell.ts (header, tabs, dialogs: Experiments, Anatomy, guide)
src/ui/views/  metronome-view.ts, orbit-view.ts, lab-view.ts, notebook.ts
src/ui/viz/    canvas visualisations per view (scopes, orrery, polygraph, piano roll)
src/styles/    base.css (tokens, type, dialogs), components.css (knobs, buttons, modules), views.css (layouts, breakpoints)
tests/         dsp, onset, orbit, resonant unit tests
NOTES.md       build notes and model details
```

## Where things go
- New DSP or model code: a pure module under `src/dsp`, `src/engines`, `src/orbit` or `src/lab`, with a unit test in `tests/`. Keep it free of DOM access so it stays testable in Node.
- New UI: a view or component under `src/ui`; styles in the matching CSS file. Reuse the existing design tokens in `base.css` rather than new colours.
- Responsive breakpoints already in use: 1280 (topbar), 1180, 960, 900 (Orbit side by side), 820 portrait, 760, 390 phone. Check 360 px to 1440 px for horizontal overflow after layout changes.

## Kept outside the repo
The browser smoke tests, screenshot tooling and demo-video pipeline (Playwright, ffmpeg) live in a separate folder, not in this repo. Contest submission material (write-up, video, narration) is also kept outside the repo.
