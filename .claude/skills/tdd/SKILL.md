---
name: tdd
description: Test-driven development. Use when the user wants to build features or fix bugs test-first, mentions "red-green-refactor", or wants integration tests.
---

<!-- Adapted from mattpocock/skills (MIT). See ../README.md. -->

# Test-Driven Development

TDD is the red → green loop. This skill is the reference that makes that loop produce tests worth keeping: what a good test is, where tests go, the anti-patterns, and the rules of the loop. Every section applies on every cycle: consult them before and during the loop, not after.

When exploring the codebase, read the docs wiki (`docs/plugins.md`, `docs/sites.md`, the plugin's page in `docs/plugins/<id>.md`) so test names and interface vocabulary match the words MSP++ already uses (ticket, note, site plugin, side panel, profile and so on).

## How tests run in MSP++

- Jest, CommonJS, in plain Node. Tests live in `test/*.test.js`. `electron` is mapped to `test/electron-stub.js`, so main-process and plugin `main.js` code loads without Electron.
- Run one file while looping: `npx jest test/<name>.test.js` (add `-t "<test name>"` for one test). Run `npm run lint` and the whole suite once before pushing.
- Site page scripts (strings run in the webview) are tested against `test/page-dom.js`, a small fake page. It models selectors, events and focus, not layout or real editing.
- Never call a live Freshservice, ConnectWise, Microsoft or Copilot service from a test. Stub `fetch` or the API module at that boundary (see [mocking.md](mocking.md)).
- Pull requests also run the suite on Windows (`.github/workflows/test.yml`), with the native addon checks and a smoke test of the packed app. Windows-only behaviour gets its proof there.
- Adding new dev dependencies (such as jsdom) has been blocked before, so work with what is in `package.json`.

## What a good test is

Tests verify behavior through public interfaces, not implementation details. Code can change entirely; tests shouldn't. A good test reads like a specification: "user can checkout with valid cart" tells you exactly what capability exists, and it survives refactors because it doesn't care about internal structure.

See [tests.md](tests.md) for examples and [mocking.md](mocking.md) for mocking guidelines.

## Seams: where tests go

A **seam** is the public boundary you test at: the interface where you observe behavior without reaching inside. Tests live at seams, never against internals.

**Test only at pre-agreed seams.** Before writing any test, write down the seams under test and confirm them with the user. No test is written at an unconfirmed seam. You can't test everything, so agreeing the seams up front is how testing effort lands on the critical paths and complex logic instead of every edge case.

Ask: "What's the public interface, and which seams should we test?" Give each proposed seam a one-line note on what it catches and what it misses.

When the shape of that interface is itself in question (how deep the module is, where the seam belongs, what the interface should expose), read [../improve-codebase-architecture/CODEBASE-DESIGN.md](../improve-codebase-architecture/CODEBASE-DESIGN.md) for the vocabulary. It is the shared source of the module, interface, depth, seam, adapter, leverage and locality terms, and it is a reference to consult, not a session to run.

In MSP++ the usual seams are: a plugin's `main.js` through the `api` object it is given (see `docs/plugins.md`), a site adapter's functions and the page scripts it returns, the modules in `src/shared/` that both windows and tests `require()`, and the API modules for Freshservice and ConnectWise with `fetch` stubbed.

If the user is away, don't block on confirming seams: pick the seams above that reach the behaviour, say which you chose in your reply, and continue.

## Anti-patterns

- **Implementation-coupled**: mocks internal collaborators, tests private methods, or verifies through a side channel (querying the database instead of using the interface). The tell: the test breaks when you refactor but behavior hasn't changed.
- **Tautological**: the assertion recomputes the expected value the way the code does (`expect(add(a, b)).toBe(a + b)`, a snapshot derived by hand the same way, a constant asserted equal to itself), so it passes by construction and can never disagree with the code. Expected values must come from an independent source of truth: a known-good literal, a worked example, the spec.
- **Horizontal slicing**: writing all tests first, then all implementation. Bulk tests verify _imagined_ behavior: you test the _shape_ of things rather than user-facing behavior, the tests go insensitive to real changes, and you commit to test structure before understanding the implementation. Work in **vertical slices** instead: one test → one implementation → repeat, each test a **tracer bullet** that responds to what the last cycle taught you.

## Rules of the loop

- **Red before green.** Write the failing test first, then only enough code to pass it. Don't anticipate future tests or add speculative features.
- **One slice at a time.** One seam, one test, one minimal implementation per cycle.
- **Refactoring is not part of the loop.** It belongs to the review stage (see the `standards-and-spec-review` skill), not the red → green implementation cycle.
