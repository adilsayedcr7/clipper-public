import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { YouTubeBrowserPublisher } from '../../src/publishers/youtube_browser.mjs';

test('YouTubeBrowserPublisher constructor and dryRun publish', async () => {
  const publisher = new YouTubeBrowserPublisher({ dryRun: true });
  assert.equal(publisher.platform, 'youtube-browser');
  assert.equal(publisher.dryRun, true);

  const post = {
    title: 'Test Short Title',
    description: 'Test description',
    hashtags: '#gaming #shorts',
    folder_path: '/non/existent/path',
    dryRun: true
  };

  const res = await publisher.publish(post);
  assert.equal(res.ok, true);
  assert.ok(typeof res.media_id === 'string' && res.media_id.startsWith('dryrun_'));
  assert.ok(res.live_url.includes('youtube.com/shorts/'));
});

test('YouTubeBrowserPublisher fails fast on missing clip folder when not dryRun', async () => {
  const publisher = new YouTubeBrowserPublisher({ dryRun: false });
  const post = {
    title: 'Real Upload Test',
    folder_path: '/completely/fake/folder/path/12345'
  };

  await assert.rejects(
    async () => {
      await publisher.publish(post);
    },
    { message: /Clip folder path does not exist/ }
  );
});

// --- Fake Studio page: no Chrome, no timers ---
function makePublisher({ visibleAfterNexts = 2, titleOk = true, linkUrl = null } = {}) {
  const log = { nextClicks: 0, publishClicks: 0 };
  const page = {
    async navigate() {},
    async setFileInput() {},
    async close() {},
    async waitForFunction(script) {
      if (script.includes('input[type="file"]')) return true;
      return linkUrl; // share-link wait
    },
    async evaluate(script) {
      if (script === 'window.location.href') return 'https://studio.youtube.com/channel/UC123';
      if (script.includes('accounts.google.com')) return false;
      if (script.includes('upload limit reached')) return false;
      if (script.includes('titleBox')) return titleOk;
      if (script.includes('descBox')) return true;
      if (script.includes('notMfkRadio')) return true;
      if (script.includes('nextBtn')) { log.nextClicks++; return undefined; }
      if (script.includes('isVisibilityStepShowing')) return log.nextClicks >= visibleAfterNexts;
      if (script.includes('publicRadio')) return true;
      if (script.includes('doneBtn')) { log.publishClicks++; return true; }
      throw new Error('unexpected script: ' + script.slice(0, 80));
    }
  };
  const publisher = new YouTubeBrowserPublisher({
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytb-'));
  fs.writeFileSync(path.join(dir, 'reel-9x16.mp4'), 'x');
  return { title: 'Hello', description: 'Desc', folder_path: dir };
}

test('Visibility shown after 2 Nexts: 2 clicks then publishes with link', async () => {
  const { publisher, log } = makePublisher({ visibleAfterNexts: 2, linkUrl: 'https://youtube.com/shorts/abc123' });
  const res = await publisher.publish(tmpClip());
  assert.equal(log.nextClicks, 2);
  assert.equal(log.publishClicks, 1);
  assert.deepEqual(res, { ok: true, media_id: 'abc123', live_url: 'https://youtube.com/shorts/abc123' });
});

test('Visibility never shown: throws after 5 Nexts and never clicks Publish', async () => {
  const { publisher, log } = makePublisher({ visibleAfterNexts: 99 });
  await assert.rejects(() => publisher.publish(tmpClip()), { message: 'YouTube Studio: visibility step not reached' });
  assert.equal(log.nextClicks, 5);
  assert.equal(log.publishClicks, 0);
});

test('Failed title step throws before any Next or Publish click', async () => {
  const { publisher, log } = makePublisher({ titleOk: false });
  await assert.rejects(() => publisher.publish(tmpClip()), /could not set the title/);
  assert.equal(log.nextClicks, 0);
  assert.equal(log.publishClicks, 0);
});

test('No share link after Publish: ok true with no live_url and no made-up id', async () => {
  const { publisher, log } = makePublisher({ visibleAfterNexts: 1, linkUrl: null });
  const res = await publisher.publish(tmpClip());
  assert.equal(log.publishClicks, 1);
  assert.deepEqual(res, { ok: true });
  assert.equal('live_url' in res, false);
  assert.equal('media_id' in res, false);
});
