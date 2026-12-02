# Claude skills for MSP++

Every Claude Code session opened in this repository picks these up from `.claude/skills/`. Claude uses a skill when the task matches its description, or you can ask for one by name.

| Skill | Use it for |
|---|---|
| [diagnosing-bugs](diagnosing-bugs/SKILL.md) | Hard bugs and slowdowns: build a failing repro first (a Jest test, a page-script test, the smoke test or Windows CI), then hypothesise, fix and add a regression test. |
| [tdd](tdd/SKILL.md) | Building a feature or fixing a bug test-first, one small red → green slice at a time, with tests at the public interface. |
| [improve-codebase-architecture](improve-codebase-architecture/SKILL.md) | An architecture review on request: refactor candidates as a visual HTML report, then walking through the one you pick. Useful before a big change such as an Electron upgrade. |
| [standards-and-spec-review](standards-and-spec-review/SKILL.md) | Checking a branch or PR against this repo's rules (plugin versions, docs pages, site-agnostic core) and against what was asked for. Named so it isn't confused with the built-in `/code-review`, which hunts for bugs. |

## Where they come from

These are adapted from [mattpocock/skills](https://github.com/mattpocock/skills) (commit `fe3b143`), engineering skills `diagnosing-bugs`, `tdd`, `improve-codebase-architecture`, `code-review` and `codebase-design`. Changes from the originals:

- Pointed at this repo's own sources instead of `GLOSSARY.md`, ADRs and an issue tracker set up by `/setup-matt-pocock-skills`: the docs wiki, `TODO.md`'s ground rules, Jest with `test/electron-stub.js` and `test/page-dom.js`, the smoke test and the Windows CI in `.github/workflows/test.yml`.
- `codebase-design` is kept as reference files inside `improve-codebase-architecture/` rather than as a skill of its own, and the `grilling` and `domain-modeling` skills it called are replaced by short inline steps.
- `code-review` is renamed `standards-and-spec-review`, and does small diffs without sub-agents to save tokens.
- `improve-codebase-architecture` can be started by Claude when you ask for it in words (the original was slash-command only), and publishes its report as an Artifact in cloud sessions.
- `diagnosing-bugs` drops the bash human-in-the-loop script in favour of short steps in chat plus **Copy Diagnostics**.
- Examples are JavaScript and Jest instead of TypeScript; the OpenAI agent files are left out.

## License

The original skills are under the MIT License:

```
MIT License

Copyright (c) 2026 Matt Pocock

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
