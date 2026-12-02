import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanCampaignId, campaignTagFor, cleanCampaigns } from '../src/distro.mjs';
import { campaignField } from '../src/pipeline.mjs';

test('campaignId: absent or empty is null; a short safe id passes; everything else throws', () => {
  assert.equal(cleanCampaignId(undefined), null);
  assert.equal(cleanCampaignId(null), null);
  assert.equal(cleanCampaignId(''), null);
  assert.equal(cleanCampaignId('camp_cr_bb66f9eb'), 'camp_cr_bb66f9eb');
  assert.equal(cleanCampaignId('a'.repeat(64)), 'a'.repeat(64));
  for (const bad of ['a'.repeat(65), '../x', 'a b', 'x/y', 'a;b', '<b>', 5, {}, ['a'], 'é']) {
    assert.throws(() => cleanCampaignId(bad), /campaignId/, String(bad));
  }
});

test('campaignTagFor builds { id, name, kind: brand }, name falls back to the id when Distro is off', async () => {
  assert.equal(await campaignTagFor(null), null);
  const t = await campaignTagFor('camp_x');
  assert.equal(t.id, 'camp_x');
  assert.equal(t.kind, 'brand');
  assert.equal(typeof t.name, 'string');
});

test('meta.json campaign: the chosen tag wins, an earlier tag is kept, otherwise plain true', () => {
  const tag = { id: 'camp_a', name: 'A', kind: 'brand' };
  assert.deepEqual(campaignField(tag, { campaign: true }), tag);
  assert.deepEqual(campaignField(null, { campaign: tag }), tag);
  assert.deepEqual(campaignField(tag, { campaign: { id: 'camp_old', name: 'Old', kind: 'brand' } }), tag);
  assert.equal(campaignField(null, { campaign: true }), true);
  assert.equal(campaignField(null, {}), true);
  assert.equal(campaignField(null, { campaign: { name: 'no id' } }), true);
});

test('cleanCampaigns drops off campaigns and unsafe ids', () => {
  assert.deepEqual(cleanCampaigns({ campaigns: [{ id: 'a', name: 'A', kind: 'brand', is_active: 1 }, { id: 'b', is_active: 0 }, { id: '../c', is_active: 1 }] }),
    [{ id: 'a', name: 'A', kind: 'brand', is_active: 1, rules_text: '', rules_fetched_at: null, channel_handles: [], submissions_closed: 0 }]);
  assert.deepEqual(cleanCampaigns(null), []);
});

test('just posting: cleanCampaignId accepts none, campaignTagFor gives { kind: none }, campaignField writes it and keeps it', () => {
  assert.equal(cleanCampaignId('none'), 'none');
  assert.deepEqual(campaignField({ kind: 'none' }, { campaign: true }), { kind: 'none' });
  assert.deepEqual(campaignField(null, { campaign: { kind: 'none' } }), { kind: 'none' });
});

test('just posting: campaignTagFor none and no rules lookup', async () => {
  const { resolveCampaignRules } = await import('../src/campaign.mjs');
  assert.deepEqual(await campaignTagFor('none'), { kind: 'none' });
  assert.equal(resolveCampaignRules('anychannel', { kind: 'none' }, 'topic'), null);
});
