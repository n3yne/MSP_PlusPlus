---
name: improve-codebase-architecture
description: Scan MSP++ for deepening opportunities (refactors that make modules easier to test and change), present them as a visual HTML report, then walk through whichever one the user picks. Use only when the user asks for an architecture review or refactor ideas, for example before a big upgrade.
---

<!-- Adapted from mattpocock/skills (MIT). See ../README.md. -->

# Improve Codebase Architecture

Surface architectural friction and propose **deepening opportunities**: refactors that turn shallow modules into deep ones. The aim is testability and AI-navigability.

This command is _informed_ by the project's domain model and built on a shared design vocabulary:

- Read [CODEBASE-DESIGN.md](CODEBASE-DESIGN.md) for the architecture vocabulary (**module**, **interface**, **depth**, **seam**, **adapter**, **leverage**, **locality**) and its principles (the deletion test, "the interface is the test surface", "one adapter = hypothetical seam, two = real"). Use these terms exactly in every suggestion, and don't drift into "component," "service," "API," or "boundary."
- The docs wiki gives the domain language and the decisions not to re-litigate. MSP++ has no `GLOSSARY.md` or ADR folder; use these instead:
  - `docs/plugins.md` and `docs/sites.md`: the plugin API, manifests and site plugins (the domain words: plugin, site plugin, side panel, ticket, note, profile).
  - `TODO.md` ground rules: **the core app stays site-agnostic and features go in plugins.** Never propose moving site- or feature-specific logic into `src/`.
  - `docs/data-files.md`: file formats users rely on. A refactor must keep reading existing data.
  - Ticketing APIs stay on-demand and light (no polling), because of API rate limits with many users.

## Process

### 1. Explore

**Scope before you scan: YAGNI.** Deepening a module pays off by making future changes to it easier, so put extra weight on the parts of the codebase that have recently changed. Decide *where* to look before you look:

- If the user named a direction (a module, a subsystem, a pain point), take it, and skip the inference below.
- Otherwise, walk back a good stretch of the commit history (`git log --oneline`) to find the codebase's hot spots, the files and areas that keep coming up, and let those paths pull your attention first. If the changes are scattered with no clear hot spot, widen the net.

Read the docs pages above for the area you're touching first.

Then walk the codebase. For a narrow scope (one plugin or one `src/` folder), do it yourself. For the whole repo, spawn one sub-agent with a fresh context window to walk it, so the file dumps stay out of your context. Don't follow rigid heuristics; explore organically and note where you experience friction:

- Where does understanding one concept require bouncing between many small modules?
- Where are modules **shallow**, with an interface nearly as complex as the implementation?
- Where have pure functions been extracted just for testability, but the real bugs hide in how they're called (no **locality**)?
- Where do tightly-coupled modules leak across their seams?
- Which parts of the codebase are untested, or hard to test through their current interface?

Apply the **deletion test** to anything you suspect is shallow: would deleting it concentrate complexity, or just move it? A "yes, concentrates" is the signal you want.

### 2. Present candidates as an HTML report

Write a self-contained HTML file outside the repo so nothing lands in a commit:

- In a cloud session with an Artifact tool, write it to the scratchpad and publish it as an Artifact, then give the user the link.
- Otherwise write it to the OS temp directory (`$TMPDIR`, falling back to `/tmp`, or `%TEMP%` on Windows) as `architecture-review-<timestamp>.html`, open it (`xdg-open`, `open` or `start`) and tell the user the absolute path.

The report uses **Tailwind via CDN** for layout and styling, and **Mermaid via CDN** for diagrams where a graph/flow/sequence reliably communicates the structure. Mix Mermaid with hand-crafted CSS/SVG visuals: use Mermaid when relationships are graph-shaped (call graphs, dependencies, sequences), and hand-built divs/SVG when you want something more editorial (mass diagrams, cross-sections, collapse animations). Each candidate gets a **before/after visualisation**. Be visual.

For each candidate, render a card with:

- **Files**: which files/modules are involved
- **Problem**: why the current architecture is causing friction
- **Solution**: plain English description of what would change
- **Benefits**: explained in terms of locality and leverage, and how tests would improve
- **Before / After diagram**: side-by-side, custom-drawn, illustrating the shallowness and the deepening
- **Recommendation strength**: one of `Strong`, `Worth exploring`, `Speculative`, rendered as a badge

End the report with a **Top recommendation** section: which candidate you'd tackle first and why.

**Use the docs wiki's vocabulary for the domain, and the [CODEBASE-DESIGN.md](CODEBASE-DESIGN.md) vocabulary for the architecture.** Talk about "the Freshservice site adapter module" or "the note sync module," not "the FsHelper," and not "the note service."

**Ground-rule conflicts**: if a candidate goes against a documented decision (site-agnostic core, plugins for features, on-demand APIs), only surface it when the friction is real enough to warrant revisiting it. Mark it clearly in the card (e.g. a warning callout: _"goes against 'features go in plugins', but worth reopening because…"_). Don't list every theoretical refactor the rules forbid.

See [HTML-REPORT.md](HTML-REPORT.md) for the full HTML scaffold, diagram patterns, and styling guidance.

Do NOT propose interfaces yet. After the file is written, ask the user: "Which of these would you like to explore?"

### 3. Walk through the chosen candidate

Once the user picks a candidate, work through the decision with them **one question at a time**, each with your recommended answer, so they can reply "yes" to most: constraints, dependencies (classify them with [DEEPENING.md](DEEPENING.md)), the shape of the deepened module, what sits behind the seam, which tests survive and which get replaced. If the user is away, take your recommended answers, say which you took, and keep going.

Record decisions as they crystallize:

- **Naming a deepened module after a concept the docs don't use yet?** Use the name consistently and add it to the relevant docs page (`docs/plugins.md`, `docs/sites.md` or `docs/building.md` → Repository layout) in the same pull request as the refactor.
- **User rejects the candidate with a load-bearing reason?** Offer to record it so future reviews don't re-suggest it: a line in the "Ground rules" paragraph of `TODO.md`, or in the docs page for that area. Only offer when a future reviewer would actually need it; skip ephemeral reasons ("not worth it right now") and self-evident ones.
- **Want to explore alternative interfaces for the deepened module?** Use the design-it-twice pattern in [DESIGN-IT-TWICE.md](DESIGN-IT-TWICE.md).

A refactor that comes out of this follows the usual rules: no behaviour change without saying so, tests at the new interface (see the `tdd` skill), and a plugin version bump only if a plugin's shipped code changes.
