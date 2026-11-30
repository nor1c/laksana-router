# Translation layer tests

These tests cover request and response conversion, streaming behavior, and exact wire formats for configured compatible providers.

- `coverage-all-models.test.js` checks the supported outbound formats for custom nodes.
- `format-roundtrip.test.js` covers conversation and tool data across format conversions.
- `golden-*.test.js` checks representative requests, responses, and headers.
- `bugs-*.test.js` records reproduction cases for specific translation behaviors.

Run the translator suite from the repository root.

```bash
pnpm test tests/translator/
```

The default suite uses local fixtures. Some expected failures are marked with `it.fails` to track known bugs. When fixing one, confirm the original reproduction passes, then switch it to `it`.
