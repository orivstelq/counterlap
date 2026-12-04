# Release process

Counterlap is published from the [public repository](https://github.com/orivstelq/counterlap)
to the [synthetic-only demo](https://counterlap.sidbajoji.dev/) using GitHub Pages.
The npm package remains private. See [release verification](release-verification.md)
for the recorded browser, privacy, artifact and performance checks.

The [brand configuration](../src/app/brand.json) supplies the lowercase
wordmark, tagline, description, palette and reference to the
[original mark](../public/counterlap.svg). The public branding flag is approved
and the [Breakwater screenshots](assets/) show the approved identity.

## Build boundary

Run the [README verification commands](../README.md#quick-start) from a clean
checkout. `npm run build` emits `dist/` with relative asset references, the original
Breakwater fixture and bundled license notices. The [public artifact audit](../tools/audit_public_build.py)
checks the exact file layout, build mode, original dataset bytes, relative asset
paths and the license notices. The opt-in local build is a separate directory and
fails the public audit.

Run `python3.14 tools/audit_public_build.py --require-approved-brand` to verify
the approved identity and static artifact. Pages runs this check before upload.

[The Pages workflow](../.github/workflows/pages.yml) runs only on manual dispatch
with confirmation on `main`. It installs locked dependencies, runs TypeScript and
Python verification, checks fixture reproducibility, builds the default mode and
audits the contents before uploading `dist/`. Build permissions are read-only.
The dependent deploy job uses Pages and OIDC write permissions and the
`github-pages` environment. See [GitHub Pages workflow documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).

## Publication checklist

1. Confirm the authorized release version, exact `main` commit, hosted CI,
   reachable-history audit, and publication-specific artifact audit.
2. Keep **GitHub Actions** selected in **Settings → Pages**. Manually run
   **Publish approved static build** on `main` with `publish` set to true.
   Check the resulting deployment and compare its files against the audited
   artifact. Verify all four workspaces and confirm public import stays disabled.
3. Verify custom-domain DNS, certificate validity and HTTPS enforcement.
   GitHub verifies ownership of `counterlap.sidbajoji.dev` through a scoped TXT
   record. The DNS-only CNAME points to `orivstelq.github.io`.
4. Create an annotated version tag on the verified release commit. Push that
   tag and publish the GitHub release using the [changelog](../CHANGELOG.md).
   Keep historical datasets, caches, screenshots and build artifacts out of
   the release attachments. The release is distributed through GitHub.
