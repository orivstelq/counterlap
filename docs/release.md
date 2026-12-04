# Initial release preparation

The repository, Pages settings, tag and GitHub release remain unpublished.
Counterlap is the approved product identity for v0.1.0. The package remains
private. See [release verification](release-verification.md) for the observed
browser, privacy, artifact and performance results.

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

## Publication sequence after approval

1. Review the proposed Counterlap release commit and its exact hosted CI result.
   Confirm the history and public artifact audits for that commit.
2. Separately authorize any repository visibility change. Use an eligible
   existing GitHub Pages setup with no new spending. Keep the repository private
   until permission to change its visibility is explicit. A Pages site can be
   publicly reachable even while its source repository is private.
3. In repository **Settings → Pages**, select **GitHub Actions** as the source
   and review the `github-pages` environment's protections. Manually run
   **Publish approved static build** against the verified `main` commit with
   publication confirmed. Check the deployed site under its repository base
   path, verify the asset inventory and update the README demo placeholder.
4. With separate approval for tagging and release publication, tag the verified
   commit with `git tag -a v0.1.0 <verified-commit> -m "v0.1.0"`, push
   only that tag with `git push origin v0.1.0`, then publish the GitHub release
   from the verified changelog. No npm publication is planned.

Repository, directory and package identifiers still use their existing
technical names. See [GitHub's publishing-source settings](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).
