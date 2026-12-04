# Contributing

Read [SPEC.md](SPEC.md), [AGENTS.md](AGENTS.md) and [DATA_POLICY.md](DATA_POLICY.md).
Use Node.js 24, npm 11 and Python 3.14. Run `npm ci` and `npm run dev` from the
repository root.

- Keep calculations in the domain modules and validate data at entry points.
  Add a focused test for each fixed behavior. Use deterministic, original data.
- Verify type checking, lint, Vitest, Python adapter tests and Breakwater
  reproducibility. Build the default target and run `python3.14 tools/audit_public_build.py`.
  The [README](README.md#quick-start) has the commands.
- Review interface changes with keyboard input, both appearances, reduced motion
  and narrow layouts. Explain any meaningful change in evidence presentation.
- Use Breakwater for shared screenshots and reproduction steps. Keep historical
  files, provider responses, credentials, local tools and downloaded skills
  outside Git and production artifacts.
- Open small, scoped changes with their actual verification results. Use
  [SECURITY.md](SECURITY.md) for vulnerability reports.

Release deployment requires separate approval. See [docs/release.md](docs/release.md).
