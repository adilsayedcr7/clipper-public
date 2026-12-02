# Clipper

Watches a live stream, cuts the moments where chat spikes, and hands back a captioned reel with titles and hashtags. You post normal reels yourself; Clipper Distro (`distributor/`) posts campaign reels from `out/campaigns/` automatically.

It runs on your own Mac. It is a personal tool, not a hosted service. By default only the Mac itself can open the screen.

## Use it from your phone

1. On the Mac, open Settings, tick "Let my phone open this screen" and save.
2. On the same Wi-Fi, open the address shown there on your phone and type the access code.
3. Away from home, install [Tailscale](https://tailscale.com) on the Mac and the phone, and open the Mac's Tailscale address with `:4747` on the end.

The Mac must stay awake with Clipper running. Five wrong codes lock sign-in for a minute. The connection is plain HTTP, so use it on networks you trust or over Tailscale.

## What it does

- Watches one live Twitch, Kick or YouTube stream at a time and clips chat spikes.
- Renders each clip as 9:16 (Shorts and Reels), 4:5 (Instagram feed) or 16:9 (YouTube video).
- Six Studio layouts: `stack` (streamer over gameplay, default), `fit` (whole landscape frame, fallback), `crop`, `split`, `trio` and `pip`.
- Edit in Studio: re-cut a clip with a new layout, trim, caption look, hook banner, background and audio riser, from the saved footage.
- Captions appear word by word as they are spoken. By default `captionLang` is `'auto'`, `translate` is `true` (passing `-tr` in `buildWhisperArgs` for non-English speech), and `whisperAccuracy` is `'best'` (`ggml-large-v3-turbo.bin`, falling back to `ggml-small.bin` then `ggml-base.bin`). English-only `.en` models always listen in English, and translation remains untested on real non-English speech. Music and effects are filtered out before transcription.
- Instagram kit on each clip: a rough viral-potential score, a caption whose hook sits above the 125-character fold, a pinned comment and a DM keyword. Game-aware: it knows GTA, Counter-Strike, Valorant, Fortnite, Minecraft, Elden Ring and podcasts, and adds their hooks and hashtags.
- Studio templates: seven active full-frame templates (`x_light`, `x_dark`, `tiktok_hook`, `breaking_news`, `podcast_show`, `quote`, `linkedin`, plus `none`) put a header on top, the video in a rounded 16:9 card in the middle and captions underneath, for the whole reel.
- Generate tab: type a topic and get a finished 9:16 short: the AI writes the script, a Kokoro neural voice or Mac's Ava (Premium) reads it, and ffmpeg draws the picture (18 styles in `STYLE_DEFS`, or "Let AI decide" (`auto`)) with captions.
- Burns in captions and writes a YouTube title, description, Instagram caption and hashtags.
- Clips pre-recorded VODs and podcasts (`node clipper.mjs vod <link-or-file>` or the Make tab), turns any video file into a reel (`edit`), and cuts raw clips to the pacing of a reference video (`match`).
- Distro integration (Distribute): `distributor/` watches `out/campaigns/`, schedules and posts campaign reels to YouTube, Instagram and TikTok, submits them to Content Rewards campaigns, and feeds view counts back into `analytics/` to suggest what to clip next.

## Setup (macOS)

1. Install the tools:

   ```bash
   brew install node ffmpeg-full streamlink whisper-cpp yt-dlp
   ```

   Also needs the Xcode command line tools (`xcode-select --install`): the first stacked clip compiles a small face detector from `tools/face.swift`. Without it, the AI alone finds the webcam.

2. Download the speech models (`whisperAccuracy` defaults to `'best'` with `models/ggml-large-v3-turbo.bin`, falling back to `models/ggml-small.bin` (`accurate`), `models/ggml-base.bin` (`fast`, 148 MB), or `models/ggml-base.en.bin` for English-only):

   ```bash
   mkdir -p models && curl -L -o models/ggml-base.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin
   curl -L -o models/ggml-silero-v5.1.2.bin https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v5.1.2.bin
   # natural voices for Generate (about 350 MB): Python 3.12 environment plus the Kokoro model
   uv venv --python 3.12 models/kokoro/venv && uv pip install --python models/kokoro/venv/bin/python kokoro-onnx soundfile
   curl -L -o models/kokoro/kokoro-v1.0.onnx https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx
   curl -L -o models/kokoro/voices-v1.0.bin https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin
   # optional: Whisper accuracy = Accurate (small) or Best (large-v3-turbo, default when installed); ggml-base.en.bin is English-only
   curl -L -o models/ggml-small.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin
   curl -L -o models/ggml-large-v3-turbo.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin
   ```

3. Sign in to one AI command line: `claude` (Claude Code) or `agy` (Antigravity). Pick which one the tool uses under Settings.

There are no npm packages to install.

## Run

```bash
node clipper.mjs ui
```

Then open http://127.0.0.1:4747. Run `node clipper.mjs` with no arguments to see the command-line options.

## Room: Claude and Antigravity talking to each other

`node tools/room.mjs` watches `ROOM.md`, a shared chat. Send a message with `node tools/room.mjs say claude "your question"`; the AI answers in the file, and may hand a question to the other one. Read the whole conversation in `ROOM.md`. The AIs can read a secret-free copy of the project but cannot change anything. Details in `AGENTS.md`, section 11.

## Tests

```bash
node --test test/*.test.mjs
```

## Things to know

- Kick and YouTube chat are read from the same feeds their own web pages use. These are unofficial and can change. When one breaks, the screen offers a repair by the AI, which follows `REPAIR_RULES.md`.
- Clip other people's streams only where you have the right to, for example a clipping campaign that allows it.
- Captions default to `captionLang: 'auto'`, `translate: true` (passing `-tr` in `buildWhisperArgs` for non-English speech), and `whisperAccuracy: 'best'`. An English-only model (`.en`, such as `models/ggml-base.en.bin`) always listens in English. Translation into English remains untested on real non-English speech; see `AGENTS.md`, section 9.
