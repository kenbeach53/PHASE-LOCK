# PHASE//LOCK build notes (working plan)

## Stack
- Vite 8 + TypeScript (vanilla, no framework), Vitest 4 (Node 20 compatible), self-hosted fonts via @fontsource.
- `base: './'` so the static build works on any subpath (GitHub Pages, Netlify, itch).
- AudioWorklet onset detector lives in `public/worklets/onset-processor.js` (plain JS, self-contained,
  exports `OnsetDetector` for unit tests, registers the processor only inside the worklet scope).
- Lookahead scheduler (150 ms) driven by a Web Worker ticker (20 ms) + native Web Audio voices.

## Architecture
- src/audio: core (context, master chain, reverb, time mapping), clock (worker ticks), voices (synth kit)
- src/dsp: rng, fft, noise (spectral-synthesis 1/f^beta, same seed for all colours), stats (DFA, slope, linreg, circular)
- src/input: taps bus (keys/pointer/MIDI/mic), mic (worklet chain + loopback calibration), midi
- src/engines: metronome host (grid / organic / resonant), resonant model (phase+period correction, ghost test, analysis)
- src/orbit: euclid, kuramoto (Heun + pink OU wander), orbit engine (lookahead integration, crossing interpolation), presets
- src/lab: lab engine (machine / white / 1/f with equal sigma, blind mapping)
- src/ui: dom helper, knob (role=slider), controls, canvas helper, viz/*, views/*

## Key models
- Resonant: m[n+1] = m[n] + T[n] + a*e ; T[n+1] = T[n] + b*e + k*(T* - T[n]); e = asyn - pocket.
  Leadership L in [0,1]: a = 0.65L, b = 0.12L, k = 0.06(1-L)^2. Stable for 0 < b < a < 2.
- Ghost test: count-in 1 bar -> sync (>=4 bars and >=6 taps, L=0.6) -> fade 2 bars (rigid) -> ghost N bars (silent) -> reveal.
  Analysis: sequential beat indexing, linreg -> user period, drift %, end offset, IOI SD, rating.
- ORBIT: dphi_i/dt = f0(1+d_i) + f0*K*(1/N)*sum_j c_j sin(2pi(psi_j - psi_i)) + f0*0.05*w_i*x_i(t), psi = phi + offset.
  Knob u -> K = u^2 (soup preset locks in ~14 s at u=0.4, ~2.6 s at u=1). Fires on Euclidean pattern steps (steps n, pulses k, rotation). Rings drawn in psi frame
  so phase lock = planetary alignment.
- Lab: same Gaussian coefficients for white and pink (only spectral shaping differs), normalised to identical sigma,
  applied as offsets from the 8th-note grid (as in Hennig et al. 2011), clamped to +-40% of the pulse interval.

## Theme
- Victorian lab + 1950s test gear: brass plates, bakelite knobs, nixie digits, phosphor CRT, polygraph paper,
  piano-roll punch paper, Maelzel metronome, knife-switch power-on ("IT'S ALIVE"), ghost mode in ectoplasm.
- Accessibility: keyboard knobs (role=slider), native ranges/radios, live region, reduced motion, small flashes only.

## Status
- [x] scaffold (TS 7.0.2 works; vitest 4.1.12 because vitest 5 needs Node 22)
- [x] dsp + tests
- [x] resonant model + ghost analysis + tests (rating is drift-based: <1% CLOCKWORK, <2.5 STEADY, <5 WANDERING, else POSSESSED)
- [x] kuramoto + euclid + crossings + tests
- [x] onset worklet + test (rise-within-8ms detector, warm-up 200 ms)
- [x] audio core/voices/clock
- [x] engines (metronome host src/engines/metronome.ts, orbit src/orbit/engine.ts + presets, lab src/lab/engine.ts)
- [x] UI toolkit (src/ui/dom.ts, knob.ts, controls.ts, canvas.ts)
- [x] input (keys, pointer, midi, mic worklet)
- [x] UI shell, components, views, viz
- [x] CSS theme (desktop, 1024 tablet with side-by-side apparatus, 820 portrait, 390 phone; no horizontal overflow 360-1440)
- [x] browser smoke test + screenshots (headless Chrome via playwright-core, kept outside the repo)
- [x] README
- [x] ORBIT coupling retuned to K = u^2 so the Creature demo locks in a few seconds at high Sympathy
