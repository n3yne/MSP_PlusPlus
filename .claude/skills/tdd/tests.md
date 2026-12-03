# Good and Bad Tests

Examples use Jest in CommonJS, the way `test/*.test.js` is written in this repo.

## Good Tests

**Integration-style**: Test through real interfaces, not mocks of internal parts.

```javascript
// GOOD: Tests observable behavior
test("a backed-up note can be read back for its ticket", async () => {
  const store = createNoteStore(tempDir);
  await store.save("INC-123", "<p>Called the user</p>");
  const notes = await store.list("INC-123");
  expect(notes[0].html).toBe("<p>Called the user</p>");
});
```

Characteristics:

- Tests behavior users/callers care about
- Uses public API only
- Survives internal refactors
- Describes WHAT, not HOW
- One logical assertion per test

## Bad Tests

**Implementation-detail tests**: Coupled to internal structure.

```javascript
// BAD: Tests implementation details
test("save calls writeFileAtomic", async () => {
  const writeSpy = jest.spyOn(fileUtils, "writeFileAtomic");
  await store.save("INC-123", "<p>Hi</p>");
  expect(writeSpy).toHaveBeenCalledTimes(1);
});
```

Red flags:

- Mocking internal collaborators
- Testing private functions
- Asserting on call counts/order
- Test breaks when refactoring without behavior change
- Test name describes HOW not WHAT
- Verifying through external means instead of interface

```javascript
// BAD: Bypasses interface to verify
test("save writes a JSON file", async () => {
  await store.save("INC-123", "<p>Hi</p>");
  const raw = JSON.parse(fs.readFileSync(path.join(tempDir, "INC-123.json"), "utf8"));
  expect(raw).toBeDefined();
});

// GOOD: Verifies through interface
test("a saved note survives reopening the store", async () => {
  await createNoteStore(tempDir).save("INC-123", "<p>Hi</p>");
  const notes = await createNoteStore(tempDir).list("INC-123");
  expect(notes[0].html).toBe("<p>Hi</p>");
});
```

The exception is a file format users rely on (see `docs/data-files.md`): there the file *is* the interface, so asserting on it is fine.

**Tautological tests**: Expected value restates the implementation, so the test passes by construction.

```javascript
// BAD: Expected value is recomputed the way the code computes it
test("daily total sums logged entries", () => {
  const entries = [{ minutes: 10 }, { minutes: 5 }];
  const expected = entries.reduce((sum, e) => sum + e.minutes, 0);
  expect(dailyTotal(entries)).toBe(expected);
});

// GOOD: Expected value is an independent, known literal
test("daily total sums logged entries", () => {
  expect(dailyTotal([{ minutes: 10 }, { minutes: 5 }])).toBe(15);
});
```

These names are illustrations, not real functions in the repo.
