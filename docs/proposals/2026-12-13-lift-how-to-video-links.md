# Proposal: How-To Video Links for Lifts

**Status:** `accepted`
**Date:** 2026-12-13
**Issue:** [#2284](https://github.com/merickvaughn/lifting-logbook/issues/2284)

---

## Problem

A lifter on a structured program meets a lift they haven't done, or haven't done in months, partway through a workout. They want to check the form before the next set, standing in the gym with their phone. Today the logbook names the lift and nothing else, so they leave the app, search, and pick a video they can't judge, then come back hoping the draft and rest timer are where they left them.

## Proposed Solution

Each lift in the workout shows a small "How to" link beside its name. It opens a short form video in the lifter's own video app or browser. Catalog lifts link to one video picked by hand from a reputable coach or organisation. A lift with no picked video, and a custom lift with no link of the lifter's own, link to a YouTube search for "<lift name> form". A lifter can set their own link for any lift, and their link wins over the catalog's. Nothing is loaded from YouTube or any other third party until the lifter taps the link.

### Design decisions

1. **Sources: a curated video, with a search link where there isn't one.** Each catalog lift gets at most one hand-picked short video. A lift without one shows "Search YouTube for <lift name> form", linking to `https://www.youtube.com/results?search_query=<encoded name>+form`. *Rejected:* curated videos only, because the gaps would be invisible and few lifts would have a video at launch. *Rejected:* search links only, because there is no quality control and the results change over time.
2. **Data: catalog field plus the lifter's own link.** An optional `demo` field on `CatalogLift` in `packages/core/src/catalog/lifts.ts`, shaped `{ url, source, durationSec }`. `source` is the channel or organisation name shown in the link's name. A shared type (`LiftDemo`) lives in `packages/types`. A lifter can set their own link on any lift, custom or catalog. It is stored in the existing per-user, per-lift settings row `LiftMetadata` as a new nullable column, set through a new field on `PATCH /lifts/:lift/metadata` and an input in Manage Lifts. *Rejected:* catalog links only, because custom lifts would never get a real video and a lifter couldn't swap in one they prefer. *Rejected:* links per modification, because modifications are defined by the lifter, they would need more form UI, and they add little value yet.
3. **Where the link shows.** Beside each lift's name in the cycle workout logger (`LiftView`), in the + Workout form for workouts outside a cycle, and on the lift detail page (the history page reached from a workout). The visible text can be short ("How to"). The accessible name carries the rest, for example "How to: Back Squat — video, 2 min, Squat University (YouTube), opens in a new tab". *Rejected:* an info sheet or dialog, because it takes two taps and needs new dialog focus handling. *Rejected:* the lift detail page only, because + Workout can't reach it and it is too far away in the middle of a set.
4. **Playback: a plain link that opens outside the app.** `target="_blank"` with `rel="noopener noreferrer"`. On a phone this usually opens the YouTube app, which provides captions, playback speed and picture-in-picture. There is no embedded player, so the logbook loads no third-party scripts or cookies, the Content-Security-Policy `frame-src` stays as it is, and no data is used until the lifter taps. The workout draft and rest timer survive leaving the tab: the timer is computed from `Date.now()` (`apps/web/lib/useWorkoutTimer.ts`) and the draft is in local storage. *Known limitation:* the timer's end sound or vibration may not fire while the tab is in the background. *Rejected:* a click-to-load `youtube-nocookie.com` embed, because it still tracks once played, needs a Content-Security-Policy change and brings a player whose accessibility we would maintain. *Rejected:* an always-on embed, because it loads Google scripts on every workout and uses data nobody asked for.
5. **Link health: weekly online check, offline check per PR.** A weekly scheduled GitHub Actions workflow checks every curated URL against YouTube's public oEmbed endpoint (`https://www.youtube.com/oembed?url=<url>&format=json`). A 200 means the video is public. A 404 means it is gone. A 401 or 403 means it is private or its owner has turned embedding off; the app links out rather than embedding, so the second case still works for a lifter, which is why the curation bar requires embedding allowed and the workflow reports these separately as "private or embedding turned off: check by hand". The workflow opens or updates a single tracking issue listing both kinds. PR CI runs only an offline format test: https, host on the allowlist (`youtube.com`, `www.youtube.com`, `youtu.be`), `durationSec` present and ≤ 120, `source` not empty. Links lifters enter are not checked. *Rejected:* oEmbed on every PR, because YouTube outages and rate limits would turn unrelated PRs red. *Rejected:* no check, because dead links would sit unnoticed.
6. **Curation bar.** The reviewer checks this on each catalog PR, and it is repeated in a comment above the `demo` field:
   - 120 seconds or less.
   - It shows the movement pattern: a demonstration of the lift, not a tips, cues or fix-your-form video. The owner chose this over longer coaching videos so a lifter between sets sees the movement and gets back to the bar.
   - Accurate English captions, either human-written or good automatic captions.
   - The source is a credentialed coach, a physical therapist or a certifying body. CrossFit's own channel, whose movement series demonstrates each lift briefly, is the first place to look. Other candidates, not commitments: Squat University (Dr Aaron Horschig, DPT), Barbell Medicine, Starting Strength, NSCA, Alan Thrall.
   - It demonstrates the movement the catalog entry means, not a variation of it.
   - Its owner allows embedding, so the weekly oEmbed check can tell a live video from a removed one (decision 5).
   - If no video meets the bar, leave `demo` unset so the search link shows.

   WCAG 2.2 Success Criterion 1.2.2 (Captions, Prerecorded) is the reason for the caption rule. The app links out rather than hosting video, so this is a curation rule, not a conformance obligation.
7. **Architecture and mobile parity.** A pure resolver in `packages/view-models`, `liftDemoLink(lift, lifterUrl?)`, returns `{ href, kind: 'lifter' | 'curated' | 'search', label, accessibleName }`. The web app uses it now, and the mobile app adopts it when it gets a workout logger. There is no mobile work in this proposal. The web app reads the catalog straight from `@lifting-logbook/core`, so curated links need no API change. Only the lifter's own link touches the API, the Prisma schema (one migration) and the OpenAPI spec.
8. **Privacy.** No prompts and no third-party requests until a tap. The search link carries the lift's name in its URL, a custom lift's name included, so YouTube receives that name when the lifter taps it, and only then. The lifter's own URL is stored like their other lift settings and included in Download My Data with the rest of the lift metadata. The server validates it: https only, a length cap, and `javascript:` and `data:` schemes refused. Any host is allowed for the lifter's own link (they may prefer Instagram or a coach's site), and the link is labelled with its hostname.
9. **Accessibility (WCAG 2.2 AA).**
   - The link's name says it is a video, gives its length and says it opens in a new tab or outside the app (Success Criterion 2.4.4, Link Purpose). Success Criterion 3.2.5 is level AAA, so the new tab is announced, not avoided.
   - The target is at least 24×24 CSS px (Success Criterion 2.5.8).
   - Focus stays in the logger when the lifter comes back.
   - The focus indicator is visible.
   - The link works in every theme, with contrast checked by the existing `scripts/check-theme-contrast.mjs` guard.

### Build order (sub-issues, built in order after this proposal merges)

- **A.** The catalog `demo` field, the shared type, the view-model resolver, the offline format test, and the first curated batch for the main barbell lifts.
- **B.** The web UI: the link in the cycle logger, the + Workout form and the lift detail page. Needs the owner's design sign-off.
- **C.** The lifter's own link: migration, `LiftMetadata` field, API validation, OpenAPI regeneration, Manage Lifts input, Download My Data.
- **D.** The weekly oEmbed link-check workflow.
- **E.** The remaining curation batches (about 80 lifts), each video watched against the bar.

## Acceptance Criteria

**A. Catalog field, type and resolver**
- [ ] `packages/types` exports `LiftDemo` with `url`, `source` and `durationSec`, and `CatalogLift` in `packages/core/src/catalog/lifts.ts` has an optional `demo: LiftDemo`, with the curation bar in a comment above it.
- [ ] `npm test -w @lifting-logbook/view-models` passes tests showing that `liftDemoLink` returns `kind: 'lifter'` when a lifter URL is given for a lift that also has a curated link, returns `kind: 'curated'` when only the catalog link exists, and returns `kind: 'search'` with an `href` equal to `https://www.youtube.com/results?search_query=` plus the encoded lift name and `+form` when neither exists.
- [ ] A resolver test asserts that `accessibleName` contains the lift name, the word "video", the length in minutes for curated links, the source, and "opens in a new tab", and that a lifter link's label names its hostname.
- [ ] `npm test -w @lifting-logbook/core` runs an offline format test over every catalog `demo` (https, host in `youtube.com` / `www.youtube.com` / `youtu.be`, `durationSec` present and ≤ 120, `source` not empty), and the test fails when one fixture entry is changed to `http://` or to a host outside the allowlist.
- [ ] The catalog has a `demo` on at least back squat, bench press, deadlift, overhead press and barbell row, and the PR body lists each video with its source, length and caption check.

**B. Web UI**
- [ ] A Jest test for `LiftView`, the + Workout form and the lift detail page renders a link per lift with `target="_blank"`, `rel="noopener noreferrer"` and the resolver's `accessibleName` as its accessible name.
- [ ] `npm run test:e2e -w @lifting-logbook/web` passes a Playwright spec that finds the link by its role and name in the cycle logger and in + Workout, and checks that clicking it opens a new page while the logger page keeps its entered sets.
- [ ] With the browser offline (Playwright `context.setOffline(true)`), the logger still shows the link, and following it leaves the local-storage draft byte-for-byte unchanged.
- [ ] Loading a workout page makes no network request to any YouTube or Google host (Playwright request log asserts zero matches before any tap).
- [ ] The link's rendered box measures at least 24×24 CSS px in a Playwright bounding-box check, and `node scripts/check-theme-contrast.mjs` passes.
- [ ] The PR's sign-off readout carries screenshots of the three screens in every theme at desktop and phone size.

**C. Lifter's own link**
- [ ] A Prisma migration adds a nullable demo URL column to `LiftMetadata`, and `npm run openapi:check -w @lifting-logbook/api` passes with the regenerated spec committed.
- [ ] API tests show that `PATCH /lifts/:lift/metadata` stores an https URL, clears it with `null`, and returns 400 for `http:`, `javascript:` and `data:` URLs and for one longer than the cap.
- [ ] The API database end-to-end suite shows the stored link coming back on the lift and taking precedence over the catalog link where the web reads it.
- [ ] A Manage Lifts test sets and clears the link through its labelled input.
- [ ] A Download My Data test shows the link in the exported lift metadata.

**D. Link-check workflow**
- [ ] `.github/workflows/` has a workflow with an `on.schedule` weekly cron and `workflow_dispatch`, which calls the oEmbed endpoint for every catalog `demo.url`.
- [ ] A unit test of the workflow's script, run with mocked responses (200, 401 and 404), lists exactly the 404 link as gone and exactly the 401 link as "private or embedding turned off: check by hand", and leaves the 200 link out.
- [ ] A manual `workflow_dispatch` run with one deliberately dead link in a test branch opens one tracking issue. A second run updates that issue rather than opening another.
- [ ] No PR workflow calls the oEmbed endpoint (`grep -r "youtube.com/oembed" .github/workflows` matches only the scheduled workflow).

**E. Remaining curation**
- [ ] Each batch PR lists every lift it covers with the video, source, length and caption check. The offline format test passes, and lifts with no video meeting the bar are listed as left on the search link.

## Out of Scope

- An embedded player, or hosting or proxying video.
- Links per lift modification.
- Checking links lifters enter themselves.
- Mobile UI now (the resolver is ready for it when the mobile app gets a workout logger).
- Videos or captions in languages other than English.
- Picking videos automatically with an AI model.

## Open Questions

- **Which exact video for each lift.** Decided per catalog PR against the curation bar, not in this proposal.
- **What happens to a dead link.** The weekly tracking issue lists it, but the link is not unset automatically. A person picks a replacement (or unsets it to fall back to search) in a catalog PR. Revisit only if dead links pile up between fixes.

## References

- W3C, *Web Content Accessibility Guidelines (WCAG) 2.2*: https://www.w3.org/TR/WCAG22/
  - Success Criterion 1.2.2 Captions (Prerecorded): https://www.w3.org/TR/WCAG22/#captions-prerecorded
  - Success Criterion 2.4.4 Link Purpose (In Context): https://www.w3.org/TR/WCAG22/#link-purpose-in-context
  - Success Criterion 2.5.8 Target Size (Minimum): https://www.w3.org/TR/WCAG22/#target-size-minimum
  - Success Criterion 3.2.5 Change on Request: https://www.w3.org/TR/WCAG22/#change-on-request
- oEmbed specification: https://oembed.com/
- YouTube Help, *Embed videos & playlists* (privacy-enhanced mode): https://support.google.com/youtube/answer/171780
- MDN, `rel="noopener"`: https://developer.mozilla.org/en-US/docs/Web/HTML/Attributes/rel/noopener
- GitHub Docs, *Events that trigger workflows* → `schedule`: https://docs.github.com/en/actions/writing-workflows/choosing-when-your-workflow-runs/events-that-trigger-workflows#schedule
