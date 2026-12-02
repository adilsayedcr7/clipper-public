import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { getDistro, cleanItem, publishedPosts, publishedNames } from '../src/distro.mjs';

const QUEUE = { total: 3, items: [
  { clip_name: 'kai-a', folder_path: '/x/out/campaigns/kai-a', platforms: {
    youtube: { status: 'published', account_handle: '@kai', published_at: '2026-11-24T10:00:00Z', live_url: 'https://youtu.be/abc' },
    instagram: { status: 'published', account_handle: 'kai.ig', published_at: '2026-11-24T11:00:00Z', live_url: 'javascript:alert(1)' },
    tiktok: { status: 'scheduled', scheduled_at: '2026-11-26T09:00:00Z' } } },
  { clip_name: null, folder_path: '/x/out/campaigns/kai-b', platforms: { youtube: { status: 'published', published_at: '2026-11-25T10:00:00Z', live_url: 'https://youtu.be/b' } } },
  { clip_name: 'kai-c', platforms: { youtube: { status: 'failed' }, tiktok: { status: 'deleted', live_url: 'https://t.co/x' } } },
] };

test('published posts: only published ones, newest first, unsafe links dropped', () => {
  const items = QUEUE.items.map(cleanItem);
  const p = publishedPosts(items, 'kai-a');
  assert.deepEqual(p.map((x) => x.platform), ['instagram', 'youtube']);
  assert.equal(p[1].account, '@kai');
  assert.equal(p[1].live_url, 'https://youtu.be/abc');
  assert.equal(p[0].live_url, null);
  assert.ok(p[1].published_at);
});

test('a clip matches by clip_name, or by the folder name when clip_name is empty', () => {
  const items = QUEUE.items.map(cleanItem);
  assert.equal(publishedPosts(items, 'kai-b').length, 1);
  assert.deepEqual(publishedPosts(items, 'kai-c'), []);
  assert.deepEqual(publishedPosts(items, 'nope'), []);
});

test('Distro off or no items: nothing published, no throw', async () => {
  assert.deepEqual(publishedPosts(undefined, 'x'), []);
  assert.deepEqual(publishedNames(undefined), []);
  const s = http.createServer().listen(0, '127.0.0.1'); await new Promise((r) => s.once('listening', r));
  const base = `http://127.0.0.1:${s.address().port}`; await new Promise((r) => s.close(r));
  const d = await getDistro({ base, timeoutMs: 500 });
  assert.deepEqual(publishedNames(d.items), []);
});

test('publishedNames lists each clip with a published post once', () => {
  assert.deepEqual(publishedNames(QUEUE.items.map(cleanItem)).sort(), ['kai-a', 'kai-b']);
});

test('planner names Distro-published clips that still wait for views', async () => {
  const { planNext } = await import('../src/stats.mjs');
  const text = await planNext([], ['a', 'b']);
  assert.match(text, /0 of your clips have view counts/);
  assert.match(text, /2 more clips are published through Distro/);
  assert.doesNotMatch(await planNext([]), /published through Distro and/);
});
