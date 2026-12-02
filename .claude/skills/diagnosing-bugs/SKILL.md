---
name: diagnosing-bugs
description: Diagnosis loop for hard bugs and performance regressions in MSP++. Use when the user says "diagnose"/"debug this", or reports something broken/throwing/failing/slow in the app or a plugin.
---

<!-- Adapted from mattpocock/skills (MIT). See ../README.md. -->

# Diagnosing Bugs

A discipline for hard bugs. Skip phases only when explicitly justified.

When exploring the codebase, start from the docs wiki: `docs/building.md` (repository layout), `docs/plugins.md` (plugin manifest and API), `docs/sites.md` (site plugins), `docs/data-files.md` (every file the app reads or writes) and the plugin's own page in `docs/plugins/<id>.md`, whose "Limits and known issues" section may already describe the bug.

## Redact

This skill has you show commands, outputs and captured artifacts. **Redact every secret first**: write `<REDACTED>` in its place. Build loops against env vars, so the credential stays in the environment rather than in what you show. Captured artifacts carry auth headers: quote only the lines that carry the signal.

If the redacted output is not enough to diagnose the bug, say so and ask the user.

## Phase 1: Build a feedback loop

**This is the skill.** Everything else is mechanical. If you have a **tight** pass/fail signal for the bug (one that goes red on _this_ bug), you will find the cause; bisection, hypothesis-testing, and instrumentation all just consume it. If you don't have one, no amount of staring at code will save you.

Spend disproportionate effort here. **Be aggressive. Be creative. Refuse to give up.**

### Ways to construct one, in roughly this order

1. **Failing Jest test** in `test/` at whatever seam reaches the bug. Run one file with `npx jest test/<name>.test.js` (add `-t "<test name>"` for one test). Electron is replaced by `test/electron-stub.js`, so main-process and plugin `main.js` code runs in plain Node.
2. **Page-script test.** Site plugins hand strings of JavaScript to `webview.executeJavaScript`. `test/page-dom.js` is a small fake page for running those scripts in Jest (see `test/freshservice-site.test.js` and `test/note-backup-*.test.js` for the pattern). It is not a browser: no layout, real editing or HTML parsing.
3. **Replay a captured API response.** For Freshservice or ConnectWise API bugs, save a redacted JSON response as a fixture and feed it through the adapter or API module with a stubbed fetch (see `test/freshservice-api-errors.test.js`, `test/connectwise-api.test.js`). Never call a live ticketing API from a test.
4. **Throwaway harness.** A short Node script that `require()`s the one module (for example `src/shared/*.js` or a plugin's `main.js`) and calls it with fixture input.
5. **Smoke test.** `node scripts/smoke-test.js` starts the real app with every plugin and fails on any `ERROR` in the log. On Linux it needs `xvfb-run` and `-- --no-sandbox`. Use it for start-up, plugin-load and Settings bugs.
6. **Windows CI.** Bugs in the native addons (`native/windows-*`), the installer, packaging or anything Windows-only can't run in a Linux cloud session. Push the branch: `.github/workflows/test.yml` runs lint, Jest, the native addon checks, the package check and the smoke test on Windows for every pull request, and uploads the smoke test's screenshots and log.
7. **Bisection harness.** If the bug appeared between two releases or commits, automate "check out, run the loop" and `git bisect run` it.
8. **Differential loop.** Run the same input through the old and new version of a module (or two settings) and diff the outputs.
9. **Human in the loop.** Last resort, for bugs that only show on the user's real Windows PC with their real Freshservice or ConnectWise account. Give the user short numbered steps that end in a yes/no observation, and ask them to paste **Copy Diagnostics** (Settings → General → Troubleshooting, or Help → Copy Diagnostics) afterwards. It includes the log file. Keep each round to one change you want them to try, so the loop stays structured.

Build the right feedback loop, and the bug is 90% fixed.

### Tighten the loop

Treat the loop as a product. Once you have _a_ loop, **tighten** it:

- Can I make it faster? (Cache setup, skip unrelated init, narrow the test scope.)
- Can I make the signal sharper? (Assert on the specific symptom, not "didn't crash".)
- Can I make it more deterministic? (Pin time, seed RNG, isolate filesystem, freeze network.)

A 30-second flaky loop is barely better than no loop; a 2-second deterministic one is tight, a debugging superpower.

### Non-deterministic bugs

The goal is not a clean repro but a **higher reproduction rate**. Loop the trigger 100×, parallelise, add stress, narrow timing windows, inject sleeps. A 50%-flake bug is debuggable; 1% is not, so keep raising the rate until it's debuggable.

### When you genuinely cannot build a loop

Stop and say so explicitly. List what you tried. Ask the user for: (a) access to whatever environment reproduces it (their PC, through Remote Control, if the thread has it), (b) a redacted captured artifact (Copy Diagnostics output, the log file, a screenshot or screen recording with timestamps), or (c) permission to ship temporary extra logging in a beta or plugin pre-release. Do **not** proceed to hypothesise without a loop.

### Completion criterion: a tight loop that goes red

Phase 1 is done when the loop is **tight** and **red-capable**: you can name **one command** (a script path, a test invocation, a curl) that you have **already run at least once** (show the invocation and its output, redacted), and that is:

- [ ] **Red-capable**: it drives the actual bug code path and asserts the **user's exact symptom**, so it can go red on this bug and green once fixed. Not "runs without erroring"; it must be able to _catch this specific bug_.
- [ ] **Deterministic**: same verdict every run (flaky bugs: a pinned, high reproduction rate, per above).
- [ ] **Fast**: seconds, not minutes.
- [ ] **Agent-runnable**: you can run it unattended; a human in the loop only through the structured steps in item 9 above.

If you catch yourself reading code to build a theory before this command exists, **stop: jumping straight to a hypothesis is the exact failure this skill prevents.** No red-capable command, no Phase 2.

## Phase 2: Reproduce + minimise

Run the loop. Watch it go red as the bug appears.

Confirm:

- [ ] The loop produces the failure mode the **user** described, not a different failure that happens to be nearby. Wrong bug = wrong fix.
- [ ] The failure is reproducible across multiple runs (or, for non-deterministic bugs, reproducible at a high enough rate to debug against).
- [ ] You have captured the exact symptom (error message, wrong output, slow timing) so later phases can verify the fix actually addresses it.

### Minimise

Once it's red, shrink the repro to the **smallest scenario that still goes red**. Cut inputs, callers, config, data, and steps **one at a time**, re-running the loop after each cut, and keep only what's load-bearing for the failure.

Why bother: a minimal repro shrinks the hypothesis space in Phase 3 (fewer moving parts left to suspect) and becomes the clean regression test in Phase 5.

Done when **every remaining element is load-bearing**: removing any one of them makes the loop go green.

Do not proceed until you have reproduced **and** minimised.

## Phase 3: Hypothesise

Generate **3–5 ranked hypotheses** before testing any of them. Single-hypothesis generation anchors on the first plausible idea.

Each hypothesis must be **falsifiable**: state the prediction it makes.

> Format: "If <X> is the cause, then <changing Y> will make the bug disappear / <changing Z> will make it worse."

If you cannot state the prediction, the hypothesis is a vibe: discard or sharpen it.

**Show the ranked list to the user before testing.** They often have domain knowledge that re-ranks instantly ("we just deployed a change to #3"), or know hypotheses they've already ruled out. Cheap checkpoint, big time saver. Don't block on it; proceed with your ranking if the user is AFK.

## Phase 4: Instrument

Each probe must map to a specific prediction from Phase 3. **Change one variable at a time.**

Tool preference:

1. **Debugger / REPL inspection** if the env supports it. One breakpoint beats ten logs.
2. **Targeted logs** at the boundaries that distinguish hypotheses.
3. Never "log everything and grep".

**Tag every debug log** with a unique prefix, e.g. `[DEBUG-a4f2]`. In shipped code use the app's logger (`src/main/logger.js`) rather than `console.log`, so the line reaches the log file that Copy Diagnostics collects. Cleanup at the end becomes a single grep. Untagged logs survive; tagged logs die.

**Perf branch.** For performance regressions, logs are usually wrong. Instead: establish a baseline measurement (timing harness, `performance.now()`, profiler, query plan), then bisect. Measure first, fix second.

## Phase 5: Fix + regression test

Write the regression test **before the fix**, but only if there is a **correct seam** for it.

A correct seam is one where the test exercises the **real bug pattern** as it occurs at the call site. If the only available seam is too shallow (single-caller test when the bug needs multiple callers, unit test that can't replicate the chain that triggered the bug), a regression test there gives false confidence.

**If no correct seam exists, that itself is the finding.** Note it. The codebase architecture is preventing the bug from being locked down. Flag this for the next phase.

If a correct seam exists:

1. Turn the minimised repro into a failing test at that seam.
2. Watch it fail. If you forced the red by mutating code or a fixture, `diff` against a pristine copy to prove the mutation landed before you trust it.
3. Apply the fix.
4. Watch it pass.
5. Re-run the Phase 1 feedback loop against the original (un-minimised) scenario.

## Phase 6: Cleanup

Required before declaring done:

- [ ] Original repro no longer reproduces (re-run the Phase 1 loop)
- [ ] Regression test passes (or absence of seam is documented)
- [ ] All `[DEBUG-...]` instrumentation removed (`grep` the prefix)
- [ ] Throwaway prototypes deleted (or moved to a clearly-marked debug location)
- [ ] The hypothesis that turned out correct is stated in the commit / PR message, so the next debugger learns
- [ ] If the bug is user-visible and lasting, the plugin's docs page ("Limits and known issues") is updated
