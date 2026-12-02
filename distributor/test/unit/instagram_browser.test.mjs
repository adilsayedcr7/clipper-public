import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { InstagramBrowserPublisher } from '../../src/publishers/instagram_browser.mjs';

// Fake Instagram page: no Chrome, no timers. Polls are counted via evaluate('hasNext') calls.
function makePublisher({ noticeFirst = false, nextAppearsAfterPolls = 0, captionAfterNexts = 2,
  captionOk = true, shareAvailable = true, confirmed = true } = {}) {
  const log = { nextClicks: 0, shareClicks: 0, noticeClicks: 0, nextPolls: 0, captionInserts: 0 };
  let noticeUp = noticeFirst;
  const page = {
    async navigate() {},
    async setFileInput() {},
    async waitForSelector() {},
    async close() {},
    async waitForFunction() { return confirmed ? true : null; },
    async evaluate(script) {
      if (script.includes('input[name="username"]')) return false;
      if (script.includes('New post')) return true;
      if (script.includes('// dismissNotice')) {
        if (noticeUp) { noticeUp = false; log.noticeClicks++; return true; }
        return false;
      }
      if (script.includes('// hasNext')) {
        log.nextPolls++;
        return !noticeUp && log.nextPolls > nextAppearsAfterPolls;
      }
      if (script.includes('// cropStep')) return undefined;
      if (script.includes('// hasCaption')) return log.nextClicks >= captionAfterNexts;
      if (script.includes('// clickNext')) { if (noticeUp) return false; log.nextClicks++; return true; }
      if (script.includes('// insertCaption')) { log.captionInserts++; return captionOk; }
      if (script.includes('// clickShare')) {
        if (!shareAvailable) return false;
        log.shareClicks++;
        return true;
      }
      throw new Error('unexpected script: ' + script.slice(0, 80));
    }
  };
  const publisher = new InstagramBrowserPublisher({
    sleep: async () => {},
    chrome: {
      isChromeRunning: async () => true,
      launchChrome: async () => { throw new Error('must not launch'); },
      connectPage: async () => page,
      getProfileDir: () => '/unused'
    }
  });
  return { publisher, log };
}

function tmpClip() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'igb-'));
  fs.writeFileSync(path.join(dir, 'reel-9x16.mp4'), 'x');
  return { title: 'Hello', caption: 'Cap', folder_path: dir };
}

test('Notice dialog is dismissed, then Next is found and the post goes out', async () => {
  const { publisher, log } = makePublisher({ noticeFirst: true });
  const res = await publisher.publish(tmpClip());
  assert.equal(log.noticeClicks, 1);
  assert.equal(log.shareClicks, 1);
  assert.deepEqual(res, { ok: true });
});

test('Next appearing only after a delay is found by polling', async () => {
  const { publisher, log } = makePublisher({ nextAppearsAfterPolls: 7 });
  await publisher.publish(tmpClip());
  assert.ok(log.nextPolls >= 8);
  assert.equal(log.shareClicks, 1);
});

test('Next never appears: throws with the step name before Share', async () => {
  const { publisher, log } = makePublisher({ nextAppearsAfterPolls: 9999 });
  await assert.rejects(() => publisher.publish(tmpClip()),
    { message: 'Instagram: Next button not found after upload (waited 60 s)' });
  assert.equal(log.shareClicks, 0);
});

test('Caption step reached after 2 Nexts, caption inserted, Share clicked once', async () => {
  const { publisher, log } = makePublisher({ captionAfterNexts: 2 });
  await publisher.publish(tmpClip());
  assert.equal(log.nextClicks, 2);
  assert.equal(log.captionInserts, 1);
  assert.equal(log.shareClicks, 1);
});

test('Caption step never reached: throws after 4 Nexts and Share is never clicked', async () => {
  const { publisher, log } = makePublisher({ captionAfterNexts: 99 });
  await assert.rejects(() => publisher.publish(tmpClip()), { message: 'Instagram: caption step not reached' });
  assert.equal(log.nextClicks, 4);
  assert.equal(log.captionInserts, 0);
  assert.equal(log.shareClicks, 0);
});

test('Caption insert fails: throws before Share', async () => {
  const { publisher, log } = makePublisher({ captionOk: false });
  await assert.rejects(() => publisher.publish(tmpClip()), /could not insert the caption/);
  assert.equal(log.shareClicks, 0);
});

test('No Share button: existing Share error', async () => {
  const { publisher } = makePublisher({ shareAvailable: false });
  await assert.rejects(() => publisher.publish(tmpClip()),
    { message: 'Could not find the "Share" button to finalize Instagram post' });
});

test('No confirmation after Share: ok true with no live_url and no made-up id', async () => {
  const { publisher, log } = makePublisher({ confirmed: false });
  const res = await publisher.publish(tmpClip());
  assert.equal(log.shareClicks, 1);
  assert.deepEqual(res, { ok: true });
  assert.equal('live_url' in res, false);
  assert.equal('media_id' in res, false);
});
