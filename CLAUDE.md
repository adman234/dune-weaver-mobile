@AGENTS.md

## Verification (owner preference)

- **Do NOT drive the simulator / emulator yourself to test changes.** After finishing changes, run the fast checks (`npx tsc --noEmit`, and `npx expo export --platform ios` when assets/geometry changed), then **launch the app in the simulator and hand it to the owner to test** — describe exactly what to look at. Don't screenshot-verify or click through it yourself.
- This overrides any built-in "verify at the UI surface" habit and the `verify` skill's drive-it-yourself flow: build/typecheck are still yours; UI testing is the owner's.

## Build & release preferences (owner)

- **Default to building LOCALLY** (`eas build --local -p <platform> --profile production`); don't use cloud `eas build` unless required.
- **EXCEPTION — iOS must be CLOUD-built while this Mac is on beta macOS/Xcode.** This machine runs macOS 27 beta + Xcode 26.6 (iOS SDK 26.5), which Apple rejects on App Store upload (**ITMS-90111: Unsupported SDK** — App Store needs a GA/RC Xcode, and a GA Xcode can't run on a beta OS). So local iOS builds will always be rejected; build iOS with plain `eas build -p ios --profile production` (cloud, Apple-approved Xcode). Android local builds are fine (no equivalent rule). Revisit once macOS/Xcode go GA on this machine.
- **Own git repo (since 2026-11-19)** — this folder is its own repo (`origin` = github.com/tuanchris/dune-weaver-mobile, `main` tracks `origin/main`), so EAS archives just this project and a plain `git push` publishes it. **Never `git init` or `rm -rf .git` here**: that was the workaround while `/Volumes/SSD/projects` was a monorepo, and it would now delete this repo's history.
- **Local toolchains:** iOS needs Xcode + CocoaPods + `fastlane` (signing via EAS-managed creds). Android is READY on this Mac: `JAVA_HOME=/opt/homebrew/opt/openjdk@17` and `ANDROID_HOME=/opt/homebrew/share/android-commandlinetools` (build-tools 36, platforms 35/36, NDK 27) — export both, then `eas build --local -p android --profile preview --output <path>.apk` works end-to-end.
- **Submitting (free EAS tier → skip the slow `eas submit` queue):**
  - **iOS:** download the build's `.ipa` (cloud builds: grab `artifacts.applicationArchiveUrl` from `eas build:view <id> --json` and curl it) and upload it **straight to App Store Connect with altool**:
    `cp ~/Downloads/AuthKey_SNJFP54RL8.p8 ~/.appstoreconnect/private_keys/` then
    `xcrun altool --upload-app -t ios -f <ipa> --apiKey SNJFP54RL8 --apiIssuer 45f73103-150c-4b99-825c-389a396ffc53`. No EAS queue.
  - **Android:** `eas submit -p android --profile production --path <.aab>` (Play service account in `eas.json`) — Play submits don't hit the same queue pain, or upload the `.aab` manually in Play Console.
- **Store reviewer accounts** (Pattern Hub sign-in): `appreview@duneweaver.com` (App Store) and `playreview@duneweaver.com` (Play), each granted a $0 Dune Weaver Pro plan on duneweaver.com. Passwords live in `fastlane/review_accounts.txt` and `fastlane/metadata/review_information/demo_password.txt`, both gitignored. Play's go in Play Console › App content › App access by hand. If a reviewer deletes an account, recreate it with the Dune Weaver MCP's `create_user` + `grant_product` (product `7219060506757`).
- **App Privacy label** = `fastlane/app_privacy_details.json` (the duneweaver.com account's email, app functionality, linked, no tracking). It needs an Apple ID session, not the API key. Run it FROM this directory (the path is relative): `fastlane run upload_app_privacy_details_to_app_store app_identifier:com.duneweaver json_path:fastlane/app_privacy_details.json username:<Apple ID>`. Play's Data safety form is by hand in Play Console.
- App Store metadata/screenshots/review-notes are managed via `fastlane deliver` (`fastlane/` dir; ASC API key in `fastlane/asc_api_key.json`, gitignored).
- **Every published version ships on desktop too.** When an `app.json` `version` goes out to the stores, cut the same version of `../dune-weaver-desktop` (it bundles this source in Electron): build its installers there and publish a GitHub release on `tuanchris/dune-weaver-desktop` tagged `v<version>`, with the same `APP_CHANGELOG` copy as the release notes. There's no version to bump on desktop, because it reads this repo's `app.json`. A release isn't done until the desktop one is out. **Exception — a fix for ONE platform ships only there** (owner's call, 2026-11-16: 1.4.3, an Android-only fix, should have gone to Play only — not iOS, not desktop). Steps are in the desktop README's "Releasing" section.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- When graphify-out/graph.json exists, run `graphify query "<question>"` before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. Read raw files only for lines the graph or an earlier read already located. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. When the answer is under a Markdown heading, `graphify section "<heading>"` prints that section's text, so the .md need not be opened. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.
