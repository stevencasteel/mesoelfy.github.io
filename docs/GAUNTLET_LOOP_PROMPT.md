# The Gauntlet Loop Prompt (Revised, Battle-Tested Edition)

> **Origin:** Adapted from Matt Shumer's *Gauntlet Loop* (*Claude of Duty*) adversarial multi-agent workflow, hardened with lessons learned from running 3 full live Gauntlet rounds on `MESOELFY_OS` (`28/100` → `71/100` → `87/100 PASS` across all 6 dimensions with `0` console/page errors).
>
> **How to use:** Copy the **Drop-In Prompt** below into any coding agent orchestrator (Codex, Claude Code, Antigravity, Cursor, etc.), replace the `[BRACKETED]` fields for your repo, and let the loop run until the fresh-context Blind Critic genuinely passes the bar.

---

## Drop-In Generic Prompt (Copy & Paste)

```markdown
Your job is to orchestrate a multi-agent **Gauntlet Loop** to push `[PROJECT_NAME]` (`[REPO_OR_PATH]`) to an unmistakable AAA/best-in-class bar across every visible and mechanical dimension—not incremental polish, a genuine leap in quality.

### 1. Ground Against Real Benchmarks (Never Judge in a Vacuum)
- Before building, define 2–3 real-world, best-in-class reference benchmarks for this domain:
  - `[BENCHMARK_1 — e.g., Geometry Wars 3: additive neon vectors, starburst explosions, physical grid warps]`
  - `[BENCHMARK_2 — e.g., Nex Machina / Linear / Stripe: razor-sharp telegraphs, tactile micro-interactions, instant readability]`
  - `[BENCHMARK_3 — e.g., NieR: Automata Hacking / Teenage Engineering: unforgettable visual contrast, climax spectacle, cohesive craft]`
- Study what actually makes those references feel extraordinary (silhouettes, contrast, motion timing, audio/tactile feedback, escalation, layout hierarchy), and encode those concrete traits into a **100-point scoring rubric** across 6 dimensions before writing feature code.

### 2. Phase 0 — Foundation Audit First (Don't Build on Tech Debt)
- Before starting Round 1, run a quick multi-agent audit (architecture, performance/render loop, assets/bundle bloat, accessibility/security, build/test health).
- Fix broken builds, memory leaks, oversized assets, dead files, and unstable test pipelines first, then commit a clean green baseline.

### 3. Build a Deterministic Visual + Telemetry Capture Harness
- Expose a gated QA bridge (enabled in dev or via `?qa=1`) that lets a headless browser script jump deterministically to every key state/scenario and snapshot live telemetry (`consoleErrors`, `pageErrors`, active entity/component state, frame timing, and key state flags).
- **Critical for canvas/WebGL/animation apps:** Include a deterministic simulation-step hook (`stepSim(seconds)` using fixed-timestep ticks) and clean state-reset hook (`restoreState()`) so headless software rendering captures **exact mid-action peak frames** rather than empty transitions or starved timers.
- Capture a numbered suite of full-viewport PNG screenshots (`00_...png` through `06_...png`) plus a machine-readable `telemetry.json` on every single round.

### 4. Fan Out Parallel Builders With Strict File Ownership
- Split each round into 3–4 parallel specialist tracks (e.g., Core Systems/Logic, Visuals/Shaders/Motion, UI/HUD/Layout, Polish/Audio/Edge Cases).
- **Hard rule:** Every parallel builder gets a **strictly disjoint list of owned files** and MUST NOT run competing full production builds.
- Once all builders finish, the coordinator runs **one unified verification gate** (`typecheck`, `lint`, `test`, `build`), fixes any integration seam, and immediately commits & pushes the green round so progress ships fast and visibly.

### 5. Fresh-Context Blind Critic Judge (The Engine of the Gauntlet)
- After every round's live screenshot + `telemetry.json` capture, spawn a **brand-new, read-only Blind Critic subagent** with **zero prior conversation history** about how the build was made.
- Hand the Judge ONLY:
  1. The 100-point rubric + reference benchmarks,
  2. The unmodified round screenshots (`00`–`06`),
  3. The unmodified `telemetry.json`.
- Instruct the Judge to be brutally honest, skeptical, and grounded strictly in what actually rendered (never give credit for code that exists in files if it did not visibly render or work in telemetry).
- **Pass Bar:** Total score **`>= 85 / 100`** AND **`>= 70%` on every single rubric dimension** AND **`0` console/page errors**.
- If FAIL, the Judge outputs a ranked list of the **Top 5 highest-leverage concrete defects** for the next round.

### 6. Repeat Until Verified Pass (Ship Every Green Round)
- Feed the Judge's Top 5 defects directly into the next parallel builder wave.
- Never self-grade a pass, never cherry-pick or fake screenshots, and never stop early while any dimension is below `70%` or total is below `85/100` (unless hitting an explicit time/token cutoff—in which case stop cleanly, push the latest green commit, and hand off the exact remaining defects).
- Ship every passing build to `[BRANCH_NAME]` with clear commits, and end with a concise before/after score table and screenshot evidence.

### Constraints & Operating Window
- **Target branch:** `[BRANCH_NAME]` (push after every verified green round)
- **Stop condition:** Blind Critic Judge `>= 85/100` with all 6 dimensions `>= 70%`, OR `[OPTIONAL_TIME_OR_ROUND_LIMIT, e.g., max 4 rounds / stop by 2:00 AM]`
- **Non-negotiables:** Zero console/page errors, clean typecheck/lint/build, zero broken external embeds/images in headless/offline runs, and honest telemetry reporting.
```

---

## Why These Modifications Matter (High-Value Upgrades Over the Raw Prompt)

| Original Concept | Battle-Tested Modification | Why It Made a Night-and-Day Difference |
|---|---|---|
| *"Launch builders + blind judge and loop"* | **Phase 0 Foundation Audit first** | Fixing asset bloat (`−92%`), WebGL leaks, audio races, and strict TS/lint *before* Round 1 prevents builders from compounding bugs or drowning in slow builds. |
| *"Give agents a visual encoder to play"* | **Deterministic `?qa=1` bridge (`stepSim`, `restoreState`) + `telemetry.json`** | Headless Chromium software WebGL runs ~4–10 FPS. Naive `sleep()` calls starve timers and capture dead/empty frames. Combining deterministic stepping with `telemetry.json` immediately catches invisible state bugs (e.g., `bossHp: 0` while a boss banner is on screen). |
| *"Fan out per subcomponent"* | **Strict disjoint file ownership + single coordinator build gate** | Parallel agents editing shared files or running concurrent `next build` / `vite build` processes clobber each other. Disjoint file lists + one unified check/build gate kept all 3 rounds compiling cleanly on the first try. |
| *"Judge until ours is better"* | **Zero-context Blind Critic + 100-pt rubric with `>= 85` total AND `>= 70%` per-dimension floor** | A numeric floor per dimension prevents a flashy visual from hiding a broken HUD, weak pacing, or missing mechanics. Zero shared history stops the judge from rationalizing flaws. |
| *"Compare to real footage"* | **Concrete trait extraction + offline/embed hygiene** | Translating reference games/apps into observable traits (silhouette contrast, telegraph clarity, vertex grid deformation, zero broken iframes) turns vague taste into buildable specs. |
| *"Ship fast and often"* | **Green-commit cadence + explicit time/token cutoff** | Committing & pushing after every verified round means you can watch progress live and never lose work if you hit a quota or time limit. |

---

## Adapting the 6-Dimension Rubric to Any Repo Type

### For Games / Interactive 3D & Canvas Apps (100 pts)
1. **Silhouette & Color Readability** (`/20`) — Instant figure-ground separation, distinct archetypes, zero camouflaged entities.
2. **Telegraph Clarity & Combat/Input Fairness** (`/15`) — Unmistakable wind-ups, danger zones, trails, and feedback before impact.
3. **Juice, VFX & Kinetic Energy** (`/20`) — Explosions, projectiles, particles, motion arcs, reactive environments, audio-visual punch.
4. **World / UI Cohesion & HUD** (`/15`) — Clean framing, zero overlaps/clipping, zero broken embeds, dynamic state cues.
5. **Pacing, Escalation & Climax Spectacle** (`/15`) — Clear progression from opening moment to peak set-piece / boss climax.
6. **Technical Stability & Polish** (`/15`) — Zero console/page errors, clean typography, deduplicated logs, healthy telemetry.

### For Web Apps / Dashboards / Portfolio Sites (100 pts)
1. **Visual Hierarchy & Aesthetic Craft** (`/20`) — Typography, spacing rhythm, contrast, bespoke framing, zero generic template feel.
2. **Interaction Design & Motion Polish** (`/20`) — Hover/focus/scroll states, smooth spring physics, purposeful micro-interactions, reduced-motion support.
3. **Information Clarity & User Flow** (`/15`) — Instant scannability, zero truncation/clipping, obvious primary CTAs across desktop & mobile.
4. **Responsiveness & Edge-Case Resilience** (`/15`) — Clean layouts from `375px` mobile to `1440px+` desktop, offline/blocked-embed fallbacks.
5. **Performance & Asset Hygiene** (`/15`) — Fast LCP/CLS, compressed WebP/AVIF media, lean bundles, zero layout shift.
6. **Accessibility, SEO & Runtime Stability** (`/15`) — Zero console/page errors, `0` axe violations, keyboard navigation, valid structured data.

---

## Proof Point: `MESOELFY_OS` Gauntlet Run

- **Round 1 Blind Critic:** `28 / 100` (`0/6` PASS) — Caught unspawned Boss (`bossHp: 0`), sparse waves, invisible bullets, and 3 broken gray YouTube iframe boxes.
- **Round 2 Blind Critic:** `71 / 100` (`4/6` PASS, `+43 pts`) — Native dark CRT feeds, live `HIJACKED`/`OVERCLOCKED` panels, dense waves, starburst VFX; flagged Phase 1 boss insta-melt, flat boss shader, rigid grid lines, and HUD overlap.
- **Round 3 Blind Critic:** **`87 / 100` (`6/6` PASS, `85.0%`–`93.3%` across every dimension)** — Dual-zone Obsidian/Molten Boss Citadel, alternating *NieR* bullet curtains + 4-beam meltdown, additive diamond laser bolts, needle-nose interceptor, true 3D vertex-warped wireframe floor grid, zero-overlap HUD, `0` console/page errors.
