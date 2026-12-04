---
inclusion: always
---

# Product: PHASE//LOCK

"The Rhythm Is Alive. A metronome that listens back." A browser instrument about musical timing, built for the Kiroween contest (Frankenstein category).

## Who it is for
- Musicians practising time (drummers, students) who rush, drag or lose the pulse when the click stops.
- Producers who "humanize" beats with random jitter and find it sounds sloppy.
- Teachers and curious listeners, as a hands-on demo of synchronization and 1/f fluctuation science.

## The three apparatus (tabs, in this order)
1. **Metronome** with three engines: Grid Pulse (precise control), Organic Pulse (Humanity σ + Colour from white to pink to brown, anchored to the grid), Resonant Pulse (listens to taps, MIDI or a mic and adapts by phase and period correction). Resonant hosts the **Ghost test**: count-in, sync, fade, N silent bars, reveal and verdict.
2. **Orbit**: six Kuramoto oscillators ("rhythm wheels") coupled by SYMPATHY. Galvanize scrambles phases. Presets and share links.
3. **Laboratory**: one groove, three blind specimens (mechanical, white jitter, 1/f) with equal σ and the same random draws. Vote, then unseal stats (σ, lag-1, DFA, spectrum).

## Tonight's Experiments (guided demos)
The menu order matches the tabs and must stay that way:
I. **The Séance** (Metronome, Resonant, Ghost test), II. **The Creature** (Orbit), III. **The Experiment** (Laboratory).

## Non-negotiables
- **Everything runs in the browser.** No backend, no analytics, no network requests at runtime. Microphone audio is analysed locally and never recorded, stored or uploaded. The demo video and README make this claim, so any change that adds a network call breaks a public promise.
- **Honest science.** Cite sources (Hennig et al. 2011 for the 1/f preference; Kuramoto 1975; Repp 2005). Do not claim there is one scientifically perfect groove, and do not claim "first ever".
- **Accessible.** Every control works from the keyboard; knobs are ARIA sliders; status changes go to the live region; honour `prefers-reduced-motion`; no large flashes.
- **Theme.** Victorian laboratory meets 1950s test gear: brass plates, bakelite knobs, nixie digits, phosphor CRT, polygraph paper, ectoplasm green for ghost mode, blood red for danger actions. Copy is dry and a little theatrical ("specimen", "séance", "galvanize").

## Voice and copy
- Plain sentences, British-leaning spelling in UI copy is fine ("honour", "colour") but keep each term consistent.
- Verdict names for the Ghost test: CLOCKWORK (<1 % drift), STEADY HAND (<2.5 %), WANDERING SPIRIT (<5 %), POSSESSED.
