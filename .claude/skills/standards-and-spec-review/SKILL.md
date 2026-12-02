---
name: standards-and-spec-review
description: "Review an MSP++ branch or PR along two axes: Standards (does it follow this repo's documented rules: plugin versions, docs pages, site-agnostic core, lint?) and Spec (does it do what the user asked for, no more and no less?). Use before handing a PR to the user, or when they ask to review a branch, a PR or work-in-progress changes. For hunting correctness bugs, use the built-in /code-review instead."
---

<!-- Adapted from mattpocock/skills (code-review, MIT). Renamed so it isn't confused with the built-in /code-review. See ../README.md. -->

Two-axis review of the diff between `HEAD` and a fixed point:

- **Standards**: does the code conform to this repo's documented coding standards?
- **Spec**: does the code faithfully implement the originating issue / spec?

For a large diff, both axes run as **parallel sub-agents** so they don't pollute each other's context, then this skill aggregates their findings. Start every sub-agent with a fresh context window. For a small diff (roughly under 300 changed lines, which is most MSP++ PRs), do both reviews yourself, one after the other, keeping separate notes per axis: sub-agents cost more tokens than they save there.

This skill doesn't hunt for correctness bugs; the built-in `/code-review` does that. The two can run on the same PR.

## Process

### 1. Pin the fixed point

Whatever the user said is the fixed point (a commit SHA, branch name, tag, `HEAD~5`, etc.). If they didn't specify one, use `origin/main` (run `git fetch origin main` first) and say so.

Capture the diff command once: `git diff <fixed-point>...HEAD` (three-dot, so the comparison is against the merge-base). Also note the list of commits via `git log <fixed-point>..HEAD --oneline`.

Before going further, confirm the fixed point resolves (`git rev-parse <fixed-point>`) and the diff is non-empty. A bad ref or empty diff should fail here, not inside two parallel sub-agents.

### 2. Identify the spec source

Look for the originating spec, in this order:

1. The user's own request in this conversation or project thread. In this project features are usually specified in chat, so this is the most common source.
2. The pull request's description and any issues it references (`#123`, `Closes #45`), fetched with `gh api repos/n3yne/MSP_PlusPlus/pulls/<n>` and `gh api repos/n3yne/MSP_PlusPlus/issues/<n>`.
3. The matching item in `TODO.md`.
4. A path the user passed as an argument.
5. If nothing is found and the user is around, ask where the spec is. Otherwise, or if there isn't one, skip the **Spec** axis and report "no spec available".

### 3. Identify the standards sources

Search the repo for every file that documents how code should be written. In MSP++ these are always on the list:

- `eslint.config.mjs` (but skip anything lint already enforces; run `npm run lint` instead of reviewing for it).
- `TODO.md` ground rules: the core app (`src/`) stays site-agnostic, features go in plugins, and every new or changed plugin gets its page in `docs/plugins/`.
- `docs/plugins.md`: the manifest fields, the plugin API, **Plugin version numbers** and publishing to the directory (a plugin whose code changed needs a higher `version` than the published one, or `plugins.yml` refuses it).
- `docs/sites.md`: what belongs in a site plugin.
- `docs/building.md`: repository layout, and `build.files` in `package.json` (a file the code loads must be listed, or a test fails).
- `docs/data-files.md`: every file the app reads or writes. A new or changed file must be listed there.
- `docs/README.md` and an existing `docs/plugins/<id>.md`: the wiki page shape (Using it, Settings with defaults, Data, Limits and known issues, See also).
- `docs/privacy.md`: anything that sends data somewhere new must be described there.

Also check any rule the user has stated in this project (for example in project memory) about version numbers or releases, and cite where it came from.

On top of whatever the repo documents, the Standards axis always carries the **smell baseline** below: a fixed set of Fowler code smells (_Refactoring_, ch.3) that applies even when a repo documents nothing. Two rules bind it:

- **The repo overrides.** A documented repo standard always wins; where it endorses something the baseline would flag, suppress the smell.
- **Always a judgement call.** Each smell is a labelled heuristic ("possible Feature Envy"), never a hard violation. Like any standard here, skip anything tooling already enforces.

Each smell reads *what it is* → *how to fix*; match it against the diff:

- **Mysterious Name**: a function, variable, or type whose name doesn't reveal what it does or holds. → rename it; if no honest name comes, the design's murky.
- **Duplicated Code**: the same logic shape appears in more than one hunk or file in the change. → extract the shared shape, call it from both.
- **Feature Envy**: a method that reaches into another object's data more than its own. → move the method onto the data it envies.
- **Data Clumps**: the same few fields or params keep travelling together (a type wanting to be born). → bundle them into one type, pass that.
- **Primitive Obsession**: a primitive or string standing in for a domain concept that deserves its own type. → give the concept its own small type.
- **Repeated Switches**: the same `switch`/`if`-cascade on the same type recurs across the change. → replace with polymorphism, or one map both sites share.
- **Shotgun Surgery**: one logical change forces scattered edits across many files in the diff. → gather what changes together into one module.
- **Divergent Change**: one file or module is edited for several unrelated reasons. → split so each module changes for one reason.
- **Speculative Generality**: abstraction, parameters, or hooks added for needs the spec doesn't have. → delete it; inline back until a real need shows.
- **Message Chains**: long `a.b().c().d()` navigation the caller shouldn't depend on. → hide the walk behind one method on the first object.
- **Middle Man**: a class or function that mostly just delegates onward. → cut it, call the real target direct.
- **Refused Bequest**: a subclass or implementer that ignores or overrides most of what it inherits. → drop the inheritance, use composition.

### 4. Run both axes

For a small diff, review each axis yourself using the briefs below, Standards first, and keep the notes apart. For a large diff, issue both sub-agent calls together, in the foreground, and aggregate the reports they return.

**Standards sub-agent prompt** should include:

- The full diff command and commit list.
- The list of standards-source files you found in step 3, **plus the smell baseline from step 3** pasted in full (the sub-agent has no other access to it).
- The brief: "Report, per file/hunk where relevant, (a) every place the diff violates a documented standard: cite the standard (file + the rule); and (b) any baseline smell you spot: name it and quote the hunk. Distinguish hard violations from judgement calls: documented-standard breaches can be hard, but baseline smells are always judgement calls, and a documented repo standard overrides the baseline. Skip anything tooling enforces. Under 400 words."

**Spec sub-agent prompt** should include:

- The diff command and commit list.
- The path or fetched contents of the spec.
- The brief: "Report: (a) requirements the spec asked for that are missing or partial; (b) behaviour in the diff that wasn't asked for (scope creep); (c) requirements that look implemented but where the implementation looks wrong. Quote the spec line for each finding. Under 400 words."

If the spec is missing, skip the Spec axis and note this in the final report.

### 5. Aggregate

Present the two reports under `## Standards` and `## Spec` headings, verbatim or lightly cleaned. Do **not** merge or rerank findings, because the two axes are deliberately separate (see _Why two axes_).

End with a one-line summary: total findings per axis, and the worst issue _within each axis_ (if any). Don't pick a single winner across axes: that's the reranking the separation exists to prevent.

If you are reviewing your own PR before handing it to the user, fix the hard violations and any clear Spec gaps first, then mention only what you left alone and why. Don't post the review on GitHub unless the user asks.

## Why two axes

A change can pass one axis and fail the other:

- Code that follows every standard but implements the wrong thing → **Standards pass, Spec fail.**
- Code that does exactly what the issue asked but breaks the project's conventions → **Spec pass, Standards fail.**

Reporting them separately stops one axis from masking the other.
