# PHASE//LOCK

**The Rhythm Is Alive.** A metronome that listens back.

**Try it:** https://kenbeach53.github.io/PHASE-LOCK/ (use headphones; Chrome, Edge or Firefox)

PHASE//LOCK is a browser instrument about musical timing. It has three parts:

- an adaptive metronome that hears you play, syncs to you, and then disappears to test your inner clock;
- a rhythm machine made of coupled oscillators that pull one another into a groove;
- a listening lab that compares mechanical timing, random jitter and 1/f-correlated variation.

Everything runs in the browser (Web Audio API, AudioWorklet, Canvas, TypeScript). There is no server, and all sound is synthesized live.

## Why it exists

A normal metronome only talks. It cannot tell you whether you rush, drag, or lose the pulse the moment it stops. And when producers "humanize" a programmed beat, they usually add random jitter, which tends to sound sloppy rather than human.

Hennig et al. (2011) measured what random jitter misses. Human timing errors are not independent from one beat to the next. They are long-range correlated (1/f-type noise), and listeners preferred a song humanized with 1/f deviations over the same song humanized with white noise of the same size.

PHASE//LOCK is for:

- **musicians practising time** (drummers, students, anyone who rushes the chorus) who want a metronome that can follow, lead and then go silent;
- **producers and beat makers** who want to hear what correlated variation does to a groove;
- **teachers and curious listeners**, as a hands-on demonstration of synchronization and fluctuation science.

It is an adjustable, experimental instrument. It does not claim that there is one scientifically perfect groove.

## The three apparatus

### I. Metronome: three timing engines

- **Grid Pulse.** A precise clock with accents, subdivisions and tap tempo. It is the control specimen.
- **Organic Pulse.** *Humanity* sets how far each pulse may stray from the grid (σ up to 30 ms). *Colour* sweeps the correlation between beats from white (independent jitter) through pink (1/f) to brown (drift). Deviations stay anchored to the grid, so the tempo never runs away.
- **Resonant Pulse.** Tap on a key, the screen, a MIDI pad, or play a real drum into the microphone. The machine estimates your phase and tempo and bends toward you, using the linear phase and period correction models from tapping research. *Leadership* decides who leads and who follows. *Pocket* sets where you like to sit against the click.

  The **Ghost test** syncs with you, fades out, stays silent for 4, 8 or 16 bars while you keep playing, then returns and shows how far you drifted. The verdict is based on tempo drift: CLOCKWORK (under 1 %), STEADY HAND (under 2.5 %), WANDERING SPIRIT (under 5 %) or POSSESSED. Past results stay in a local séance log.

### II. Orbit: a rhythm machine you steer instead of program

Each oscillator is a rhythm wheel with its own natural tempo (*Detune*), preferred phase (*Offset*), pull on the others (*Influence*), 1/f tempo drift (*Wander*), Euclidean pattern and voice. The wheels follow the Kuramoto equation:

```
dφᵢ/dt = ωᵢ + (K/N) Σⱼ cⱼ sin(φⱼ − φᵢ − δᵢⱼ) + ηᵢ(t)
```

*SYMPATHY* sets the coupling K. At zero, every wheel runs at its own tempo and the pattern never repeats. As you raise it, the wheels pull one another into a shared groove while keeping their own rhythms and offsets. The orrery draws each wheel as a ring, so phase lock looks like planets lining up. *Galvanize* scrambles every phase so you can watch the groove reassemble itself.

There are six presets (Primordial Soup, Huygens' Clocks, Piano Phase, Firefly Swarm, Séance Circle, Heart of the Monster), and any patch can be shared as a link.

### III. Laboratory: mechanical vs random vs 1/f

One groove, three specimens: mechanical, white-noise jitter and 1/f variation. The two varied specimens use the same random numbers and the same standard deviation. Only the correlation between neighbouring beats differs.

Switch specimens while they play (keys A, B, C), vote blind, then unseal the polygraph and the statistics: offset σ, beat-to-beat change, lag-1 correlation, DFA exponent, spectrum and lag plot. *Variation*, *Correlation β* and *Tempo* are live knobs, so you can turn from mechanical precision to organic variation and hear the difference immediately.

## The three demos

Open **Experiments** in the header. It also opens by itself the first time you throw the power switch.

1. **The Séance** (Metronome, Resonant Pulse). Tap four steady beats. The machine joins you, locks on, fades into a ghost while you keep time alone, then returns and shows how far you drifted.
2. **The Creature** (Orbit). Six rhythm wheels drift in chaos. Turn SYMPATHY up and they lock into one groove.
3. **The Experiment** (Laboratory). Play the three specimens blind and vote for the one that feels alive.

Headphones make the differences easier to hear and stop the microphone from hearing the clicks.

## Keyboard

| Key | Action |
| --- | --- |
| P | Start or stop the current apparatus |
| Space, J, F | Tap (Metronome). Space taps only when no button has focus |
| 1, 2, 3 | Metronome, Orbit, Laboratory |
| G | Galvanize: scramble every phase (Orbit) |
| A, B, C | Play specimen I, II, III (Laboratory) |
| Arrows, Page Up/Down, Home/End | Adjust the focused knob |
| Double-click | Reset a knob to its default |
| ? | Field manual |

## How it works

- **Clock.** A Web Worker ticks every 20 ms. Each engine schedules sound 150 ms ahead on the AudioContext clock, so timing does not depend on frame rate or main-thread load.
- **Listening.** An AudioWorklet onset detector timestamps hits on the audio thread. A speaker-safe filter and a loopback calibration help when you are not on headphones, and a latency trim covers keys, touch and MIDI.
- **Resonant model.** Each tap's asynchrony feeds linear phase and period correction (Vorberg and Wing; Repp). Leadership L sets the gains: phase α = 0.65·L, period β = 0.12·L, and a pull back to the set tempo of 0.06·(1 − L)².
- **Orbit.** The Kuramoto system is integrated with Heun's method (2 ms steps) ahead of the audio clock. Each hit is placed at the interpolated moment a wheel crosses a pattern step. Wander is a sum of three Ornstein-Uhlenbeck processes (0.7 s, 3 s and 12 s), which gives 1/f-like drift.
- **1/f noise.** Spectral synthesis by FFT, shaped as 1/f^β. White and pink specimens are built from the same Gaussian draws and normalized to the same σ.
- **Sound.** Every voice is built from oscillators, filtered noise and envelopes at the moment it plays. No samples.
- **Graphics.** Canvas 2D: phosphor scopes, an orrery, a polygraph and a piano roll, redrawn from the audio clock.
- **UI.** Vanilla TypeScript with no framework, about 47 KB of JavaScript gzipped.

## Accessibility and privacy

- Every control works from the keyboard. Knobs are ARIA sliders, and the rest are native buttons, radios, selects and ranges.
- Status changes (lock, ghost test results) are announced through a live region.
- The app honours `prefers-reduced-motion` and avoids large flashes.
- The microphone signal is analysed inside your browser. Nothing is recorded, stored or uploaded.
- Settings, ghost-test results and lab votes stay in this browser's localStorage. Shared Orbit links and stored data are validated field by field before use.

## Run it

Requires Node 20 or newer.

```
npm install
npm run dev       # http://localhost:5173
npm test          # unit tests (Vitest)
npm run build     # type-check, then production build in dist/
npm run preview   # serve the production build
```

The build is a static site with relative paths, so `dist/` can be hosted anywhere. The microphone needs HTTPS or localhost. Web MIDI works in browsers that support it (Chromium-based browsers and Firefox).

## Project layout

```
public/worklets/onset-processor.js   AudioWorklet onset detector
src/audio/     AudioContext, worker clock, synthesized voices
src/dsp/       RNG, FFT, 1/f noise, statistics (DFA, spectra, autocorrelation)
src/engines/   metronome host and the resonant (adaptive) model
src/orbit/     Kuramoto system, Euclidean rhythms, Orbit engine, presets, share links
src/lab/       timing laboratory engine
src/input/     taps (keys, pointer, MIDI, mic), microphone chain, MIDI
src/state/     validated localStorage persistence
src/ui/        DOM helpers, knobs and controls, shell, views, canvas visualizations
src/styles/    theme
tests/         unit tests for DSP, resonant model, Kuramoto and onset detection
```

## Sources

- H. Hennig, R. Fleischmann, A. Fredebohm, Y. Hagmayer, J. Nagler, A. Witt, F. J. Theis, T. Geisel (2011). [The Nature and Perception of Fluctuations in Human Musical Rhythms](https://pmc.ncbi.nlm.nih.gov/articles/PMC3202537/). *PLoS ONE* 6(10): e26457.
- Y. Kuramoto (1975). Self-entrainment of a population of coupled non-linear oscillators.
- C. Huygens (1665). Letter describing the "odd kind of sympathy" between two pendulum clocks.
- R. F. Voss and J. Clarke (1975). "1/f noise" in music and speech. *Nature* 258.
- B. H. Repp (2005). Sensorimotor synchronization: a review of the tapping literature. *Psychonomic Bulletin & Review* 12.
- B. H. Repp and P. E. Keller (2008). Sensorimotor synchronization with adaptively timed sequences. *Human Movement Science* 27.
- G. Toussaint (2005). The Euclidean algorithm generates traditional musical rhythms. *BRIDGES*.
- S. Strogatz (2003). *Sync: The Emerging Science of Spontaneous Order.*

## License

[MIT](LICENSE) © 2026 K Hamano
