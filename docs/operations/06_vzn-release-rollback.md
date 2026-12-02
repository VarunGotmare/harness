# Pulling a bad VZN release

VZN desktop releases live on the public `YuvrajxGarg/vzn` repository and are made with `scripts/vzn-release.ts` (see its header). Installed apps update through electron-updater, which reads the newest published (non-draft) release and **only moves forward**: an app never installs a version older than its own. So there is no "roll back". There are two steps: stop more people getting the bad build, then ship a fixed build with a higher version.

## 1. Stop the bad release spreading (minutes)

Turn the release back into a draft. Drafts are invisible to the updater, so apps still on the previous version stop being offered the bad one, and new downloads get the previous release again.

```sh
gh release edit v0.5.14 --repo YuvrajxGarg/vzn --draft=true
gh release view --repo YuvrajxGarg/vzn --json tagName --jq .tagName   # now the previous version
```

Keep the draft (do not delete it) until the fix ships: it holds the files you may need to debug.

Apps that already installed the bad version stay on it. They need step 2, or, if the bad build cannot start or cannot update, a manual install of the next build from the releases page.

## 2. Ship the fix as a higher version (the real rollback)

1. On `main`, revert the bad change (`git revert <merge commit>`) or fix it, in a PR, and merge once CI is green.
2. Bump the version above the bad one (bad `0.5.14` → fix `0.5.15`) and add a What's new entry for it in `apps/web/src/components/vzn/whatsNew/releases.ts`. Say plainly what was broken and that this update fixes it; the entry becomes the release notes, and the release script refuses a version without one.
3. Build and release as usual: `node scripts/vzn-release.ts 0.5.15 --upload` on the Mac and on Windows, then `--publish`. Mac builds must be signed (`pnpm run dist:vzn:mac`), or installed Macs reject the update.
4. Delete the bad draft once installs have moved past it: `gh release delete v0.5.14 --repo YuvrajxGarg/vzn --cleanup-tag`.

Never re-upload files to an already-published version or reuse its number. Apps that downloaded it already cached it under that version, and the updater compares versions, not file contents.

## Test it once

Rehearse on a scratch public repository (for example `YuvrajxGarg/vzn-test`), never on `YuvrajxGarg/vzn`: every version published there reaches real users. Build three versions far above the real ones (`9.0.0`, `9.0.1`, `9.0.2`, set in `apps/desktop/package.json`) with `T3CODE_DESKTOP_UPDATE_REPOSITORY=YuvrajxGarg/vzn-test`, so the test app reads the scratch feed. Release them by hand with `gh release create v9.0.x <release files> --repo YuvrajxGarg/vzn-test --latest` rather than the release script, which needs green CI and a What's new entry. Uninstall the test app afterwards.

1. Publish `9.0.0` and install it.
2. Publish `9.0.1` and check the app is offered it.
3. Turn `9.0.1` back into a draft. "Check for updates" on the `9.0.0` app now finds nothing.
4. Publish `9.0.2`. The `9.0.0` app is offered `9.0.2`.
