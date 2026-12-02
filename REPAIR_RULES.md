# Rules for repairing a chat reader

These rules are given to the AI chosen in Settings (Claude or Antigravity) when the owner presses Repair. Follow every rule.

## The job

One platform's live-chat reader in `src/chat.mjs` has stopped working. Make that one reader work again.

## What you may touch

1. Edit `src/chat.mjs` only. No other file.
2. Change only the function for the broken platform (`twitch`, `kick` or `youtube`). Leave the other two alone.
3. Keep the export `connectChat(source, onMessage, onProblem)` and the message shape `{ t, user, text }`, where `t` is epoch seconds.
4. Keep calling `onProblem(text)` when the feed fails and `onProblem(null)` when it works.
5. Add no dependencies. The project uses Node built-ins only (`fetch`, `WebSocket`).

## How to find the fault

1. Read the broken reader in `src/chat.mjs` and the reported problem.
2. Use `curl` to call the same addresses the reader calls and look at what comes back now (status code, JSON shape).
3. If an address is gone, look for its replacement: fetch the platform's public channel page or its public JSON endpoints and read what they offer. Read only public pages. Never log in, never send credentials, never try to get around a block.
4. Prefer the smallest fix: a changed address, a renamed JSON field, a new required header.

## How to prove the fix

1. Run `node clipper.mjs chatcheck <link to a stream that is live right now>`. It must print a message count above 0 and no "Problem:" text. If the first stream is quiet, try another busy one.
2. Run `node --test test/*.test.mjs`. Every test must pass.

## If you cannot fix it

Change nothing. Say plainly that you could not fix it and what you found.

## Your last lines

End with two short plain sentences: what was wrong, and what you changed (or that you changed nothing).
