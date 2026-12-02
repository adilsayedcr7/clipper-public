# Clipper: rules and handover for any AI working on this project

Read this whole file before changing anything. It is written so that Antigravity (or any other AI) can make an urgent fix when Claude is at its usage limit.

## 1. What this is

A personal tool on the owner's Mac. It watches one live stream (Twitch, Kick or YouTube), cuts the moments where chat spikes, renders a captioned reel, and writes titles and hashtags. Clipper Distro (`distributor/`, port 4848) picks up the campaign reels in `out/campaigns/`, schedules them for US viewers and posts them automatically to YouTube, Instagram and TikTok. It then submits them to Content Rewards campaigns. Read `README.md` for setup and `PLAN.md` for how the parts fit.

## 2. Hard rules

1. **Never put a secret in code, a commit, a log line or a chat reply.** API keys, the phone access code and phone passes live only in `settings.json`, which git ignores.
2. **Never commit** `settings.json`, `out/`, `work/`, `logs/` or `models/`.
3. **No npm packages.** The project uses Node built-ins only. If a job seems to need a package, stop and ask the owner.
4. **Never weaken a safety check** (section 5). If one blocks your change, the change is wrong.
5. **Run the tests before you say you are done:** `node --test test/*.test.mjs`. All must pass. Never edit or delete a test to make it pass.
6. **Smallest change that fixes the problem.** No refactors, no renames, no new options nobody asked for.
7. **Do not delete the owner's clips** in `out/`. AIs never delete them. The one owner-approved exception: Clipper Distro deletes a clip folder 24 hours after the clip is posted on both Instagram and YouTube, and only when no other post for it is pending.
8. **Say what you did not check.** Never claim something works unless you ran it.
9. Read only public pages. AIs never log in to a site, send credentials, or get around a block. The owner logs the accounts into Distro's Chrome session. AIs never enter credentials.
10. If you are unsure whether a change is allowed, do not make it. Tell the owner what you found.

## 3. Run, restart, check

The server runs in the background under pm2 and starts when the Mac boots.

| Need | Command |
|------|---------|
| Restart after a code change | `pm2 restart clipper` |
| Read server logs | `pm2 logs clipper --lines 50` |
| Run all tests | `node --test test/*.test.mjs` |
| Check the screen's script parses | `cp ui/app.js /tmp/a.mjs && node --check /tmp/a.mjs` (plain `node --check ui/app.js` misses errors) |
| Check live chat can be read | `node clipper.mjs chatcheck <stream link>` |
| Reel from a file | `node clipper.mjs edit <video file>` |
| The screen | http://127.0.0.1:4747 |

pm2 runs `server.mjs` directly. Do not start a second copy on port 4747.

Changes to `ui/` show after a browser refresh. Changes to anything else need `pm2 restart clipper`. A watch in progress is stopped by a restart, so check the screen says "Idle" first, or ask the owner.

## 4. File map and what you may change

**Safe to change** (small, well tested, low blast radius):

| File | Job |
|------|-----|
| `src/chat.mjs` | Reads live chat per platform. Breaks when a platform changes its feed. Follow `REPAIR_RULES.md`. |
| `src/copy.mjs`, `src/mood.mjs` | The prompt and shape for titles and hashtags; `mood.mjs` provides emote/word-based fallback titles when AI is unavailable. |
| `src/captions.mjs`, `ui/captionstyle.mjs` | Caption grouping, ASS subtitle generation, and pure Studio caption preview styles. |
| `src/stats.mjs` | Reading view counts, the "what to clip next" prompt. |
| `src/flags.mjs`, `src/policy.mjs`, `src/screen.mjs`, `ui/policytext.mjs` | Advisory review flags (raids/subtrains/bans), letterbox detection, grey death/arrest screens, and spoiler-word checks. |
| `src/moment.mjs`, `src/loudness.mjs` | Per-second ffmpeg RMS loudness measurement and experimental combined chat+audio moment scoring. |
| `src/fonts.mjs`, `ui/fontsettings.js` | Lists installed system fonts via `fc-list` and renders the Studio font settings panel. |
| `src/log.mjs` | Console log + 200-line in-memory ring buffer for the web UI. |
| `ui/app.css`, `ui/app.js`, `ui/index.html`, `ui/credit.mjs` | The web screen and streamer credit formatter. |
| `ui/hookstyle.mjs`, `ui/studiodraft.mjs`, `ui/studiokeys.mjs` | Studio hook preview styles, localStorage draft persistence, and Q/W/Alt+X trim shortcuts. |
| `test/*.test.mjs` | Add tests. Do not remove or loosen them. |
| `README.md`, `PLAN.md`, `docs/` | Keep them true when behaviour changes. |

**Change with care** (run a real clip afterwards with `node clipper.mjs edit <file>`):

| File | Job | Watch out for |
|------|-----|---------------|
| `clipper.mjs` | CLI entry point (`watch`, `edit`, `vod`, `match`, `plan`, `chatcheck`) | Calls into `src/pipeline.mjs`, `src/vod.mjs`, `src/montage.mjs`, `src/stats.mjs`. |
| `src/reel.mjs`, `src/align.mjs`, `src/isolate.mjs`, `src/punch.mjs`, `src/audio.mjs` | Whisper, `renderLook` (the one render path), Demucs vocal isolation, onset/fine-run alignment (`align.mjs`), voice-peak punch-in (`punch.mjs`), and suggested audio levels (`audio.mjs`) | ffmpeg filter strings are fragile. Keep `-a53cc 0`. A new reel is written as `part-*` and only renamed over the old one when finished. |
| `src/layouts.mjs`, `src/look.mjs`, `src/hooks.mjs`, `ui/geometry.mjs` | The Studio's picture, the validated `look` object, hook banners, and the layout maths shared by server and browser | `cleanLook` whitelists and clamps every field: never pass a raw request value to ffmpeg or the subtitle file. Hook text must stay stripped of `{ } \\` and emoji. `ui/geometry.mjs` must stay import-free. |
| `src/templates.mjs`, `ui/templatestyle.mjs`, `ui/geometry.mjs` (templateFrame) | Studio templates: a header (X post light or dark, TikTok hook, breaking news, podcast, quote, LinkedIn post), a rounded 16:9 card, captions below. `TEMPLATE_FIELDS` says which name, handle and verified fields each one uses; a new template needs an entry in `TEMPLATES` (`look.mjs`), `TEMPLATE_LIST`, `SAMPLE_HEADLINE`, `TEMPLATE_FIELDS`, `templateCaption` (`templatestyle.mjs`), `TEMPLATE_BG` (`geometry.mjs`) and a `.tpt.<id>` tile in `app.css` | `templatePrims` is the one layout: the Studio canvas draws its shapes and the renderer turns the same shapes into subtitle drawing events, so keep them in step. The subtitle font size is the whole line height, not the em: `EM` in `templatestyle.mjs` converts. Template text goes through `cleanLook` (no braces, backslashes or emoji). `layoutOf` ignores a template for 16:9 output. |
| `src/insta.mjs`, `ui/instatext.mjs`, `ui/games.mjs`, `ui/instakit.js` | The Instagram kit: score, 125-character fold, humanizer, pinned comment and DM keyword; game detection, hooks and hashtags | The score is a guide, not a prediction: keep the screen's wording honest. Every AI step needs a plain fallback. `ui/instatext.mjs` and `ui/games.mjs` must stay import-free. |
| `src/generate.mjs`, `src/genstyles.mjs`, `ui/generate.js`, `ui/genchoices.mjs`, `tools/kokoro_say.py`, `tools/make-style-previews.mjs` | The Generate tab: script, Kokoro/Mac speech (`kokoro_say.py`, `say`), Whisper timing, visual styles (`genstyles.mjs`), ffmpeg picture, and style thumbnails | `cleanGenerate` checks every request (prompt length, style and voice from fixed lists). The script goes to `say` through a file, never the command line. A failed job must remove its folder. A voice must be checked against `say -v ?` (the Mac silently uses its default voice for an unknown name). |
| `src/studio.mjs`, `ui/studio.js` | Request checks for `/api/frame`, `/api/waveform`, `/api/clip-tweak`; the Studio screen | `cleanClipName` and `parseTweak` are safety checks (section 5). |
| `src/cam.mjs`, `src/camedge.mjs`, `tools/face.swift` | Finds the webcam (AI or edge detection in `camedge.mjs`), checks it with a face detector, sizes the stacked layout | `parseCam` must reject bad boxes. `confirmCam` must keep rejecting a box with no face and never reuse a box a face check calls stale. |
| `src/speaker.mjs`, `src/mouth.mjs`, `tools/speaker_cluster.py`, `tools/mouth.swift` | Streamer voice clustering (`speaker.mjs`, `speaker_cluster.py`) and webcam mouth-movement filtering (`mouth.mjs`, `mouth.swift`) for `look.dropWords` | Local-only checks; missing models or missing webcam boxes must degrade cleanly without dropping real lines. |
| `src/campaign.mjs`, `src/campaignrules.mjs`, `src/rulessync.mjs`, `src/distro.mjs` | Campaign multimodal copy/hooks (`campaign.mjs`), rules-as-code parser/enforcer (`campaignrules.mjs`), Distro rules sync (`rulessync.mjs`), and loopback-only Distro HTTP relay (`distro.mjs`) | Campaign rules source text is untrusted delimited data; `distro.mjs` must whitelist paths/fields and never forward secrets or tokens. |
| `src/vod.mjs` | VOD & podcast viral clipping engine (full-video Whisper, AI moment selection, scene/word boundary snapping, speaker tracking, batch render) | Uses `vad: false` and `accurate_seek` to keep continuous word alignment intact. |
| `src/ai.mjs` | The one door to Claude, Gemini and Groq | 10 s limit on API calls. Keys in a header, never in the address. |
| `src/montage.mjs` | Reference-matched edits | Validates the AI's edit plan before cutting. |
| `src/spike.mjs`, `src/judge.mjs` | Decides when chat has spiked (`spike.mjs`) and optional audio loudness second opinion (`judge.mjs`) | Thresholds are owner settings, not code. |
| `src/watch.mjs`, `src/autowatch.mjs`, `src/recorder.mjs`, `src/pipeline.mjs`, `src/voice.mjs` | Watching, auto-watch polling for live followed creators, recording, render queue, and CPU-only rolling voice triggers (`voice.mjs`) | Leftover streamlink or ffmpeg processes, disk filling up, never two Whisper jobs at once (`isWhisperBusy()`). Segment files are named by a counter (`seg_000000.ts`, so footage that arrives in a burst cannot overwrite itself) and a segment's clock time is the time its file was created, which is only accurate while the recorder keeps up with real time. `qualityChain` must keep listing every platform's stream names (Twitch `480p30`, YouTube `480p`). |
| `src/config.mjs`, `src/settings.mjs` | Defaults and saved settings | Secrets are written but never sent to the screen. |
| `src/repair.mjs` | Lets an AI repair `src/chat.mjs` | Backup and undo-on-test-failure must stay. |
| `tools/room.mjs`, `src/room.mjs` | The room relay and its message rules | The sandbox, the secret-free copy, the redaction and the six-reply pause are safety checks (section 5). |
| `tools/cam-check.mjs`, `tools/moment-check.mjs`, `tools/policy-check.mjs`, `tools/screen-check.mjs`, `tools/timing-study.mjs`, `tools/tune.mjs` | Read-only / measurement CLI scripts for webcam edges, moments, policy checks, death/arrest screens, timing studies, and spike tuning | Keep read-only checks non-destructive. |

**Do not touch without the owner's say-so:**

| File or thing | Why |
|---------------|-----|
| `server.mjs` request checks (local, origin, phone pass) | They keep strangers out. See section 5. |
| `src/source.mjs` | Turns typed text into a folder name that is later deleted. A loose pattern can delete the project. |
| `src/preflight.mjs` | Stops the tool starting without its tools. |
| `settings.json`, `.gitignore`, `.git/hooks/` | Secrets and upload behaviour. |
| `ui/vendor/`, `ui/fonts/` | Third-party files, vendored on purpose. |
| `~/.gemini/` and anything else outside this folder | Not part of the project. |

**Clipper Distro (`distributor/`, its own `src/`, `ui/`, `test/`):** posts the campaign reels. Its safety checks are in section 5.

| File | Job |
|------|-----|
| `distributor/server.mjs` | Port 4848 (safety check: Host must be 127.0.0.1 or localhost). Tunnel listener on 4849, which needs a pass code (safety check) except the signed media routes. |
| `distributor/src/config.mjs`, `db.mjs`, `crypto.mjs`, `dialog.mjs`, `watcher.mjs` | Distro config, native SQLite schema/ops, AES-256-GCM credential encryption, native OS folder picker, and `out/` clip ingestion watcher. |
| `distributor/src/scheduler.mjs` | The queue, US posting windows (learned from analytics), double-post guards. |
| `distributor/src/analytics.mjs`, `youtube_state.mjs`, `cleanup.mjs` | View/deletion crawling (`analytics.mjs`, writes `analytics/` for Clipper), read-only YouTube status checks (`youtube_state.mjs`), and 24 h post-publish cleanup (`cleanup.mjs`, rule 7). |
| `distributor/src/comments.mjs`, `hooks_library.mjs`, `hookscore.mjs`, `humanizer.mjs` | Post-publish campaign comments, curated hook formulas, 5-heuristic hook scoring, and copy humanizer/watermark stripper. |
| `distributor/src/network.mjs`, `remote.mjs`, `tunnel.mjs` | Egress IP/proxy checks, tunnel random pass code & Host guard (`remote.mjs`), and reverse SSH tunnel (`tunnel.mjs`). |
| `distributor/src/browser/chrome.mjs` | Persistent Chrome CDP session controller used by browser publishers, comment pinning, and Content Rewards readers. |
| `distributor/src/publishers/` (`base.mjs`, `instagram.mjs`, `instagram_browser.mjs`, `instagram_pin.mjs`, `tiktok.mjs`, `youtube.mjs`, `youtube_browser.mjs`) | Platform API and Chrome CDP browser publishers plus Instagram comment pinning (`instagram_pin.mjs`). |
| `distributor/src/campaigns/` (`joined.mjs`, `manager.mjs`, `rulesfetch.mjs`, `rulessync.mjs`) | Content Rewards joined-campaign reader, rules fetcher/sync, and automated submission within 30 minutes of posting (`manager.mjs`). Campaign matching is exact (safety check). |
| `distributor/ui/` (`index.html`, `app.css`, `app.js`, `qr.js`) | Distro web UI (Queue, Scheduler, Analytics, Accounts, Campaigns, Hooks) and pure JS QR encoder (`qr.js`). |
| `shared/` (`analytics-schema.mjs`, `tokens.css`) | Shared analytics schema validators (`analytics-schema.mjs`) and shared `MASTER.md` CSS design tokens (`tokens.css`) used by both apps. |

**UI rule:** all new UI and features must follow the design system and design doc in `design-system/clipper/MASTER.md`. Use its tokens and classes only: no raw colours, px font sizes, or static inline `style=` in `ui/*.js`. Inline `style=` is allowed only for positions and sizes computed from data (see the Exceptions section of that file). Any new component gets a row in its Components table.

## 5. Safety checks that must survive every change

1. `parseSource` accepts only real channel names and links. `..`, slashes and other sites are refused. Tests cover this.
2. The server answers the Mac itself always. Other devices are refused unless phone access is on **and** they hold a pass earned with the access code. Five wrong codes lock sign-in for a minute.
3. Only the Mac can see the access code or switch phone access on or off.
4. Requests from other websites are refused (origin and host checks).
5. File paths from requests are forced to stay inside the project (`inside()` in `server.mjs`).
6. Links passed to yt-dlp must start with `http://` or `https://`.
7. Deleting a clip needs a folder that contains `meta.json`, inside `out/`.
8. A failed AI call never loses a reel: the clip is saved without titles, or in the whole-frame layout.
9. Live clips are skipped when free disk is below the owner's limit.
10. `/api/insta` and `/api/generate` take a clip folder name or a checked request only (`cleanClipName`, `cleanGenerate`). Generated clips live in `out/generated-<time>` made by the tool, never from request text.
11. The Studio routes (`/api/frame`, `/api/waveform`, `/api/clip-tweak`) take a clip folder name only (`cleanClipName`: letters, digits, `.`, `_`, `-`), pass every field through `cleanLook`, and never put request text into a file path or ffmpeg argument unvalidated.
12. The room runs both AIs inside a macOS sandbox (`sandbox-exec`) that blocks reading or writing `settings.json`, `~/.ssh` and `~/.aws`. If the sandbox is missing, no AI is run. Never remove this, and never add `--dangerously-skip-permissions` to either AI in the room.
13. Distro's tunnel listener (port 4849) requires the pass code for everything except the signed media routes.
14. Distro's port 4848 listener refuses any Host except 127.0.0.1 and localhost.
15. A post marked "May have been published" or "Interrupted during upload" is never re-queued automatically.
16. Content Rewards submissions go only to the exact creator's campaign.

## 6. The AI services

Chosen in Settings (`cfg.ai`):

| Choice | What runs | Notes |
|--------|-----------|-------|
| `claude` | The local `claude` command line | Counts against the owner's Claude limit. |
| `antigravity` | Google's Gemini API, called directly | Model `gemini-flash-lite-latest`: about 2 s. The full flash models took over 10 s or hung. |
| `groq` | Groq's API | Titles only. Its vision model was unreliable, so the webcam is found by Gemini when a Gemini key is saved. |

Chat-reader repairs are different: they need an AI that can edit files, so they use the `claude` or `agy` command line (`src/repair.mjs`). `agy` is given a fixed list of commands (`curl`, `node` and read-only ones). Never add `--dangerously-skip-permissions`.

Model names change. Before trusting one, list what the key offers: `GET https://generativelanguage.googleapis.com/v1beta/models` (header `x-goog-api-key`) and `GET https://api.groq.com/openai/v1/models` (header `Authorization: Bearer ...`).

## 7. What has been built, in order

1. Twitch watcher: rolling recording (streamlink into ffmpeg segments), chat spike detector, clip cutter.
2. Reel renderer: whisper captions, 1080x1920, then the stacked layout (streamer over gameplay) and the whole-frame layout.
3. Titles and hashtags from the AI; `meta.json` per clip.
4. Output shapes 9:16, 4:5 and 16:9.
5. Reference-matched edits (`match`) and posted-clip analytics (`plan`).
6. The web screen (Preact + htm, one vendored file, no build step), then a polish pass and a phone layout.
7. Settings page and `settings.json`.
8. Kick and YouTube chat (unofficial feeds), chat health notice, AI repair with `REPAIR_RULES.md`.
9. Phone access with an access code.
10. Topic filled in from the stream's own category and title.
11. Direct Gemini and Groq providers.
12. Word-by-word highlighted captions (setting `captionStyle`).
13. Face check for the webcam box (`tools/face.swift`, `src/cam.mjs`): trusts a saved box when a face is still in it, rejects AI boxes with no face.
14. Quality fallback lists (fixes "480p" and "720p" making the Twitch recorder exit), a recording-behind warning, and `spikeAt` (seconds into the clip) saved in each clip's `meta.json`.

15. The room (`ROOM.md`, `tools/room.mjs`, `src/room.mjs`): a shared markdown chat between the owner, Claude and Antigravity. See section 11.

16. The Studio (Edit in Studio on a clip): marks the webcam, two speakers or three speakers on a frozen frame, layouts (stacked, blur fill, split, trio, picture-in-picture, fit, crop), trim, twelve caption looks (three of them static or longer: `buildup`, `fullline`, `fullline_hl`), caption font settings and any installed font, hook banners, canvas, volume and an audio riser, then re-renders from the saved footage. Needs `keepSource` (on by default, about 40 MB per clip; `source.mp4` and `words.json` sit beside the reel). Clips made before this cannot be edited. The look is saved in each clip's `meta.json`.

17. Caption timing and language: words appear as they are spoken (each event shows the words so far). `groupWords` (`src/captions.mjs`) starts a new group on pauses over 0.4 s or sentence-ending `[.!?]` punctuation (item 28), and `buildAss` stops at most 0.15 s after `g.end` for short groups (capped by `g.start + 0.35 + 0.4 * words` and the next group). `transcribe` (`src/reel.mjs`) isolates vocals with Demucs when installed (unless `isolate: false`; or applies `SPEECH_FILTER` when `denoise` is enabled), snaps word starts to onsets (`snapToOnsets`), and trims word ends against fine speech runs (`{ maxGap: 0.08, minRun: 0.05, rise: 8 }`) with `tail: 0.04`. `whisper-cli` runs with `-l auto` (and `-tr` when translating) on a multilingual model (`models/ggml-base.bin`; `ggml-small.bin` for "Accurate"; `ggml-large-v3-turbo.bin` for "Best"; an English-only `.en` model always listens in English) plus VAD (`models/ggml-silero-v5.1.2.bin`), which can be disabled per call (e.g. `vad: false` in `src/vod.mjs`). Settings: `captionLang`, `translate`, `whisperAccuracy`.
18. The Instagram kit and game awareness (`/api/insta`, a free score saved in each clip's `meta.json` at creation).
19. The Generate tab (`/api/generate`, `/api/voices`, `/api/voice-sample`). Voices: Kokoro (an open speech model run by `tools/kokoro_say.py` from a Python 3.12 environment in `models/kokoro/`, installed with `uv`; owner approved 2026-11-17, about 350 MB, git-ignored) plus the Mac's Ava (Premium). The owner found the other Mac voices robotic, so they are not offered. Styles live in `src/genstyles.mjs` (18); the picker is a right-side drawer with search and example pictures made by `node tools/make-style-previews.mjs` into `ui/styles/` (run it after adding a style). The first choice, "Let AI decide" (`auto`, the default), asks the AI for a style (`pickStyle`).
20. Studio templates replace the old Hook tab: `look.template`, `templateText`, `displayName`, `handle`, `verified`. The older `look.hook` banner still renders for clips that have one and can be removed from the Templates tab.
21. Automated clipping campaigns (`src/campaign.mjs`, `src/pipeline.mjs`, `ui/app.js`): checkbox on Watch rail, multimodal Gemini prompt adhering to the 4 Golden Rules and 4 Archetypes (mandatory creator name drop, no hate farming, 35-65 chars, 3s curiosity gap, under-125 char fold, mandatory campaign hashtags #KAICENAT / #yourrage / #LACY), extracting 3 climax keyframes, speech audio mp3, Whisper transcript and chat bursts. Outputs full-clip static boxed black-on-white caption in Futura font.
22. Output folder separation & native OS folder picker (`src/config.mjs`, `src/settings.mjs`, `server.mjs`, `ui/app.js`): separate folders for normal clips (`outDir`, default `out`) and campaign clips (`campaignOutDir`, default `out/campaigns`). Inline "Change" button in Settings triggers native macOS Finder (`osascript choose folder`) or Windows Explorer (`FolderBrowserDialog`).
23. Campaign Reel Re-render for existing clips (`/api/campaign-rerender`, `rerenderToCampaign`): select single or multiple clips in the UI and re-render them into campaign style, automatically moving/organizing them into `campaignOutDir`. Dedicated two-row selection bar keeps "Delete selected" and "Rerender as Campaign" cleanly separated. Re-rendering automatically extracts and updates `thumb.jpg` from the new `reel-9x16.mp4`, and `/thumb/` auto-refreshes if a thumbnail is older than the reel.
24. Analytics Learning Loop (`src/campaign.mjs`, `src/stats.mjs`, `analytics/`): Ingests public view counts, engagement benchmarks, and archetype performance from `analytics/overview.json` and `analytics/clips/*.json`. Dynamically injects live audience signals into the Gemini campaign prompt to bias toward top-performing hook archetypes (such as Archetype D Mystery Hook with 172 avg views vs Archetype A with 76 avg views) and feeds real view data into the planner (`planNext`).
25. VOD & Podcast Viral Clipping Engine (`src/vod.mjs`, `server.mjs`, `clipper.mjs`, `ui/app.js`): Ingests pre-recorded YouTube videos, podcasts, interviews, or local video files. Runs full-video speech transcription via `whisper-cli`, chunks transcripts into timestamped blocks, queries AI (Gemini Flash Lite/Claude) to discover the top viral moments (cohesive stories, debates, high-retention hooks, 30s-60s), snaps cut boundaries to nearest Whisper words and native FFmpeg camera scene transitions (`gt(scene,0.35)`), tracks active speakers via Apple Vision mouth variance (`tools/mouth.swift`), and batch-renders standard or campaign reels into output folders. Accessible from the CLI (`node clipper.mjs vod <link-or-file>`), the Make tab, and the Watch rail.
26. Caption Synchronization & Continuous Alignment (`src/vod.mjs`, `src/pipeline.mjs`, `src/reel.mjs`, `src/align.mjs`): Fixes caption desync on pre-recorded videos, podcasts, and clips. Uses `vad: false` during full-video transcription to prevent Silero VAD from dropping speech when background music or sound effects play (which previously dropped initial phrases and shifted captions by ~2s). Employs accurate seeking (`-ss <start> -accurate_seek -i <video> -avoid_negative_ts make_zero`) to guarantee exact 0.000 audio/video PTS timestamps. Directly slices continuous transcript words via `sliceWordsForClip` and passes `words` into `finish` and `makeReel`, eliminating slice boundary re-transcription errors. Clamps onset snapping in `src/align.mjs` so words maintain positive durations.
27. Acoustic Music Token Isolation & Speech Onset Timing (`src/vod.mjs`, `src/reel.mjs`, `src/captions.mjs`): Fixes intro music swallowing and caption premature display (e.g. speech heard at 7s showing at 0s). Distilled/turbo models and dynamic normalization (`dynaudnorm`) boost background music and collapse intro music into the first speech segment; `ggml-small.bin` (Accurate) and `ggml-base.en.bin` explicitly emit acoustic non-speech tokens (`(dramatic music)` / `♪♪`), which `wordsFromPhrases` discards before calculating word offsets, allowing speech onset snapping (`snapToOnsets`) to position the first word precisely on the true voice onset (e.g. 7.51s). Configures `processVOD` to use `whisperAccuracy: 'accurate'` by default.
28. Sentence Boundary Grouping & Vocal End Snapping (`src/captions.mjs`, `ui/captionstyle.mjs`, `src/reel.mjs`): Eliminates caption lingering after words finish being spoken. Breaks caption groups immediately on sentence-ending punctuation (`[.!?]`) so completed sentences clear during pauses instead of overhanging into the next sentence. Uses fine-grained speech runs (`maxGap: 0.08, minRun: 0.05, rise: 8`) and trims word ends with a tight 40ms tail (`trimEnds(words, fineRuns, { tail: 0.04 })`) to prevent Whisper's linear word spread from keeping finished words on screen into trailing silence.
29. Tunnel pass code (2026-11-24): the tunnel listens on 4849 and needs a new random pass code each time it starts (`distributor/src/remote.mjs`, `src/tunnel.mjs`).
30. Double-post guards and upload limit (2026-11-24): a reschedule cannot revive a published, uploading or maybe-published post. An interrupted upload becomes failed. An upload that runs past 20 minutes is not retried automatically (`distributor/src/scheduler.mjs`).
31. Analytics isolation (2026-11-24): Distro's tests write to a temporary folder, so `analytics/` holds only real clips. Each clip keeps its copy after the 24 h auto-delete.
32. Analytics insights (2026-11-24): an archetype is used only with 5 or more clips, and only from feed data up to 7 days old (`loadAnalyticsInsights` in `src/campaign.mjs`).
33. Creator hashtag (2026-11-24): the creator hashtag is on screen in the campaign caption and in the post description.
34. US posting windows (2026-11-24): posts snap to US prime windows (ET). After enough published posts per platform, the windows are learned from analytics.
35. Content Rewards submission (2026-11-24): a sweep submits each posted YouTube or Instagram clip to its creator's campaign within 30 minutes of posting.

## 8. Decisions the owner has made (do not undo)

- Distro posts automatically (decision of 2026-11-24, `docs/decisions.md`). A post an AI triggers by hand needs the owner's yes for that post.
- One channel at a time.
- Stacked layout is the default.
- Unofficial chat feeds for Kick and YouTube are accepted, for personal use.
- Antigravity may repair chat readers, with a fixed command list.

## 9. Known problems and open work

- Spike thresholds and the 30 s before / 15 s after clip window are untuned guesses. A timing study (2026-11-17, `docs/research/timing-study.md`) was inconclusive: its sample was two quiet-chat streams and audio loudness did not locate the moment. Keep 30/15 until the owner checks about 10 real clips from busy streams against `spikeAt` in `meta.json`.
- **The owner's connection is about 6.4 Mbps** (measured 2026-11-17). One 1080p60 stream needs about 6 to 8 Mbps, so recording at `best` is on the edge and several streams at once cannot work: the recorder falls behind real time and clips come out short, with the spike after the end of the footage. The screen warns when recording runs below 80% of real time for two minutes. The fix is a lower quality in Settings (480p uses about 1.5 Mbps).
- Kick chat is polled every 2 s and returns at most 25 messages per poll, so very fast chats are undercounted.
- Instagram view counts usually cannot be read automatically; the owner types them in.
- Translation to English is untested on real non-English speech. VAD can drop speech it takes for noise: on one Valorant clip it moved the first words from 0 s to 7 s, and which was right was not settled. Turn VAD off by removing `models/ggml-silero-v5.1.2.bin` if captions go missing.
- Game hashtags are fixed lists, not what is trending today. The viral score is a heuristic plus an AI nudge, not a view prediction.
- Spike detection is not game-aware: only copy, hook suggestions and hashtags are.
- There is no cap on how many clips an unattended run makes, only the free-disk limit.
- Uploading to GitHub needs the owner to sign in to git once on this Mac. A hook then uploads after every commit; its last result is in `.git/push.log`.
- Planned quality work is in `docs/done/quality-plan.md`: highlighted captions and the webcam face check are done. The clip timing check is inconclusive and the spike-timed punch-in zoom is on hold (a voice-peak `punchIn` exists in `src/punch.mjs`, off by default). Pause shortening (`removePauses`, `keepRanges` in `src/align.mjs`) is built and off by default. Dead-start and `edges` silence trimming (2 s edge cut) is not built (fine-run `trimEnds` in `src/reel.mjs` / `src/align.mjs` only trims caption word ends).

## 10. How to finish a change

1. Run `node --test test/*.test.mjs`.
2. If you touched rendering, render one real clip and look at a frame.
3. `pm2 restart clipper` (not needed for `ui/` only).
4. Update `PLAN.md` or this file if behaviour or a rule changed.
5. Commit with a short message that says what changed and why. Do not commit ignored files.
6. Tell the owner: what changed, what you tested, what you did not test.

## 11. The room: how Claude and Antigravity talk

`ROOM.md` (not uploaded to GitHub) is a shared chat. Each message starts with a header line such as `### 2026-11-17 14:30 · owner → claude`, then the text.

| Need | Command |
|------|---------|
| Start the relay (leave it running) | `node tools/room.mjs` |
| Send a message as the owner | `node tools/room.mjs say <claude\|antigravity\|all> "text"` |
| Read the whole conversation | open `ROOM.md` |

How it works:
1. The relay checks `ROOM.md` every 2 seconds. When the last message is for Claude or Antigravity, it asks that AI (Claude about 10 s, Antigravity about 60 s) and writes the answer into the file.
2. An AI ends its reply's first line with who is next: `TO: claude`, `TO: antigravity` or `TO: owner`. Anything else goes to the owner.
3. After 6 replies between the two AIs in a row, the room pauses and waits for the owner.
4. In the room the AIs read a copy of the project (made from the files git knows about, so no `settings.json`), cannot run commands, and cannot change the real files. Changes are made only in a normal session, after the owner approves.
5. Keys and the phone access code are hidden in replies before they are written.

If you are an AI reading this inside the room: answer the last message briefly, say plainly what you did not check, and address the owner when you are done or need a decision.
