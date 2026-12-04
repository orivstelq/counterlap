# Counterlap contributor instructions

## Source of truth

- Follow the current task's authorized scope, then [SPEC.md](SPEC.md) for product and
  engineering decisions and [DATA_POLICY.md](DATA_POLICY.md) for data handling.
  Use this file for repository practice. Raise conflicts before changing behavior.
- Keep work inside the requested milestone. Add a dependency only when current
  functionality requires it. Use current compatible stable releases and commit the
  npm lockfile with dependency changes. Use Context7 for library and tooling docs.

## Development

- Use Node.js 24, npm 11 and `npm ci` to install. Use Python 3.14 for offline tools and tests.
- Start with `npm run dev`. Before committing, run `npm run typecheck`,
  `npm run lint`, `npm run test` and `npm run build`.
- Run `python3.14 -m unittest discover -s tests/python` for the offline adapter tests.
- Keep TypeScript strict. Validate unknown input at boundaries and model missing
  data explicitly. Keep computational modules pure and deterministic.
- Test behavior that changes, including edge cases and domain invariants. Use original
  synthetic fixtures. Keep tests unattended and independent of credentials or network data.

## Design and data

- Review UI changes in light and dark modes with keyboard input and reduced motion.
  Use semantic controls, visible focus, tokenized color and the spacing grid in SPEC.md.
- Read the installed design skills before applying their relevant design guidance.
  Project documents govern. Keep downloaded skill content local and out of builds.
  Leave installed skills intact and skip their scripts.
- Keep credentials, restricted motorsport data, raw responses, imported bundles and
  proprietary assets out of Git and production artifacts. Keep historical import local.

## Git

- Inspect status and the staged file list. Stage only intended changes and use
  descriptive commits. Preserve unrelated work and avoid destructive Git commands.
- Verify remote ownership and intended visibility before creating a remote or pushing.
