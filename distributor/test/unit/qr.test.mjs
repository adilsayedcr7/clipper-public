import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const qr = require('../../ui/qr.js');

function parseAsciiMatrix(multiline) {
  const lines = multiline.split('\n').filter((line) => line.length > 0);
  return lines.map((line) => {
    const row = [];
    for (let i = 0; i < line.length; i += 2) {
      row.push(line.slice(i, i + 2) === '##');
    }
    return row;
  });
}

// Reference matrices generated once via: qrencode -t ASCII -m 0 -l M "<url>"
const EXPECTED_V1 = [
  '##############    ######    ##############',
  '##          ##  ##  ######  ##          ##',
  '##  ######  ##        ####  ##  ######  ##',
  '##  ######  ##      ##      ##  ######  ##',
  '##  ######  ##  ##  ##  ##  ##  ######  ##',
  '##          ##    ######    ##          ##',
  '##############  ##  ##  ##  ##############',
  '                  ####                    ',
  '##  ##  ##  ##          ##      ##    ##  ',
  '##  ######    ##  ####  ##  ######      ##',
  '    ##    ####  ##  ##  ####    ##  ######',
  '####    ##    ##        ##      ##    ##  ',
  '  ##  ##  ####        ##      ##  ##      ',
  '                ############  ####    ####',
  '##############          ######  ##  ######',
  '##          ##          ####  ####    ####',
  '##  ######  ##  ##  ####          ##  ##  ',
  '##  ######  ##    ##  ####  ##  ####  ##  ',
  '##  ######  ##  ##  ######      ##  ##  ##',
  '##          ##    ##    ##      ##    ##  ',
  '##############  ######  ##      ####  ####'
].join('\n');

const EXPECTED_V3 = [
  '##############    ##########  ##      ####  ##############',
  '##          ##    ##      ############  ##  ##          ##',
  '##  ######  ##  ########  ##  ####      ##  ##  ######  ##',
  '##  ######  ##  ##          ##    ##    ##  ##  ######  ##',
  '##  ######  ##  ##    ####      ##  ######  ##  ######  ##',
  '##          ##  ########      ####      ##  ##          ##',
  '##############  ##  ##  ##  ##  ##  ##  ##  ##############',
  '                ####        ##  ##    ####                ',
  '##  ##########      ######        ##  ##    ##########    ',
  '####  ##          ##  ########  ##    ####  ##  ##      ##',
  '##  ##  ######    ######  ############  ####  ####        ',
  '  ##            ####    ####        ##  ######  ####  ##  ',
  '  ##        ########  ####  ####  ##      ##  ##  ####    ',
  '      ####    ##  ########      ##  ######  ##  ##      ##',
  '        ######      ##  ##    ##  ####    ##  ##  ####    ',
  '####  ######    ####  ####  ##  ##    ####  ##  ##    ##  ',
  '  ########  ##  ##      ##        ##    ####      ####    ',
  '##  ####          ######  ####    ################  ##  ##',
  '##    ####  ##      ############  ##        ##      ##    ',
  '##  ##  ##    ####    ######  ####    ##  ####  ##    ##  ',
  '##  ############  ##  ####  ########    ##########  ######',
  '                ######  ##      ##########      ##########',
  '##############    ##  ####    ##  ##  ####  ##  ######    ',
  '##          ##  ##      ##  ##  ##  ######      ##    ##  ',
  '##  ######  ##  ##                ##    ##########  ##    ',
  '##  ######  ##  ##  ######  ##  ##    ##          ########',
  '##  ######  ##  ####  ##  ########    ##    ############  ',
  '##          ##        ##  ########  ##  ####  ######  ##  ',
  '##############  ####    ####  ##  ##  ##    ##  ##  ##    '
].join('\n');

const EXPECTED_V4 = [
  '##############    ####  ####      ##  ####    ##    ##############',
  '##          ##    ##  ##############    ######  ##  ##          ##',
  '##  ######  ##  ##  ##  ####  ########  ####        ##  ######  ##',
  '##  ######  ##  ####    ##  ######      ##  ##  ##  ##  ######  ##',
  '##  ######  ##  ######  ####  ##    ##        ##    ##  ######  ##',
  '##          ##  ##    ################  ##  ##  ##  ##          ##',
  '##############  ##  ##  ##  ##  ##  ##  ##  ##  ##  ##############',
  '                ##    ####    ##          ######                  ',
  '##  ##########      ##  ############        ######  ##########    ',
  '########  ##  ##  ########            ####    ##    ####  ########',
  '####  ########  ##            ##    ##    ##        ##  ##  ####  ',
  '          ##    ##    ####  ######      ######    ##    ######  ##',
  '##          ##    ####        ##    ##      ########  ######  ##  ',
  '  ####  ####  ######  ############      ##    ####  ##      ######',
  '      ####  ########  ##  ##          ##  ####    ######      ##  ',
  '  ####  ####  ##  ########  ##  ##  ##########  ########  ####    ',
  '  ##  ##    ##    ##  ########  ##########  ########  ####      ##',
  '  ####  ##        ##    ####      ########    ##########  ####  ##',
  '  ####  ##  ####    ####  ##  ######    ##  ##  ##########  ####  ',
  '##  ####  ##  ##  ##  ######      ####  ####  ####  ##########  ##',
  '    ##  ##  ##  ##    ############    ####  ##    ##    ####  ####',
  '##  ##    ##      ##  ##  ######  ####    ##  ##    ##    ####  ##',
  '##  ####  ######  ####    ##  ####      ####          ##########  ',
  '##  ########    ##  ######    ##          ######  ####  ######    ',
  '##  ####    ##  ########  ##  ########      ##  ##########        ',
  '                ######    ##          ##        ##      ##  ##  ##',
  '##############    ####        ##    ##        ####  ##  ##  ##    ',
  '##          ##  ##  ##  ####          ############      ########  ',
  '##  ######  ##  ##    ######  ##    ####  ##    ############      ',
  '##  ######  ##  ######    ##  ####      ##    ######    ##########',
  '##  ######  ##  ##  ##              ####  ##  ##########  ####    ',
  '##          ##      ####    ##  ##    ########    ##    ##  ##    ',
  '##############  ##  ##  ####    ########    ############      ##  '
].join('\n');

test('encodeQr matches qrencode reference matrix for V1 short URL', () => {
  const res = qr.encodeQr('https://a.co/1');
  assert.equal(res.version, 1);
  assert.equal(res.size, 21);
  assert.deepEqual(res.modules, parseAsciiMatrix(EXPECTED_V1));
});

test('encodeQr matches qrencode reference matrix for V3 serveo URL', () => {
  const res = qr.encodeQr('https://abc123.serveousercontent.com');
  assert.equal(res.version, 3);
  assert.equal(res.size, 29);
  assert.deepEqual(res.modules, parseAsciiMatrix(EXPECTED_V3));
});

test('encodeQr matches qrencode reference matrix for V4 pinggy URL (2-block RS interleave)', () => {
  const res = qr.encodeQr('https://sub-domain-test-12345.a.free.pinggy.link');
  assert.equal(res.version, 4);
  assert.equal(res.size, 33);
  assert.deepEqual(res.modules, parseAsciiMatrix(EXPECTED_V4));
});

test('encodeQr selects Versions 1..6 and handles up to 106 UTF-8 bytes', () => {
  assert.equal(qr.encodeQr('x'.repeat(14)).version, 1);
  assert.equal(qr.encodeQr('x'.repeat(15)).version, 2);
  assert.equal(qr.encodeQr('x'.repeat(26)).version, 2);
  assert.equal(qr.encodeQr('x'.repeat(27)).version, 3);
  assert.equal(qr.encodeQr('x'.repeat(42)).version, 3);
  assert.equal(qr.encodeQr('x'.repeat(43)).version, 4);
  assert.equal(qr.encodeQr('x'.repeat(62)).version, 4);
  assert.equal(qr.encodeQr('x'.repeat(63)).version, 5);
  assert.equal(qr.encodeQr('x'.repeat(84)).version, 5);
  assert.equal(qr.encodeQr('x'.repeat(85)).version, 6);
  const v6Max = qr.encodeQr('x'.repeat(106));
  assert.equal(v6Max.version, 6);
  assert.equal(v6Max.size, 41);
  assert.equal(v6Max.modules.length, 41);
  assert.equal(v6Max.modules[0].length, 41);
});

test('renderQrSvg outputs valid SVG with 4-module quiet zone and MASTER.md colors', () => {
  const svg = qr.renderQrSvg('https://a.co/1');
  assert.ok(svg.startsWith('<svg '));
  assert.ok(svg.includes('viewBox="0 0 29 29"'));
  assert.ok(svg.includes('role="img"'));
  assert.ok(svg.includes('aria-label="QR code for link"'));
  assert.ok(svg.includes('xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(svg.includes('<rect width="29" height="29" fill="#ffffff"/>'));
  assert.ok(svg.includes('fill="#0d0e10"'));
  assert.ok(svg.endsWith('</svg>'));

  const svgV4 = qr.renderQrSvg('https://sub-domain-test-12345.a.free.pinggy.link');
  assert.ok(svgV4.includes('viewBox="0 0 41 41"'));
});

test('rejects empty, non-string, and >106 UTF-8 byte inputs cleanly', () => {
  for (const bad of ['', null, undefined, 123, {}, 'x'.repeat(107), 'é'.repeat(54)]) {
    assert.throws(() => qr.encodeQr(bad));
    assert.throws(() => qr.renderQrSvg(bad));
  }
});

test('works as classic non-module browser script via globalThis.DistroQr and renderDistroQr', () => {
  const code = fs.readFileSync(new URL('../../ui/qr.js', import.meta.url), 'utf8');
  const sandbox = { TextEncoder };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  vm.runInNewContext(code, sandbox);

  assert.equal(typeof sandbox.DistroQr?.encodeQr, 'function');
  assert.equal(typeof sandbox.DistroQr?.renderQrSvg, 'function');
  assert.equal(typeof sandbox.renderDistroQr, 'function');

  // Lightweight DOM mock verifying createElementNS (zero innerHTML) and cleanup
  function makeNode(tag) {
    return {
      tag,
      attrs: {},
      children: [],
      get firstChild() { return this.children[0] || null; },
      setAttribute(k, v) { this.attrs[k] = v; },
      appendChild(child) { this.children.push(child); },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) this.children.splice(idx, 1);
      }
    };
  }
  const fakeDoc = { createElementNS: (_ns, tag) => makeNode(tag) };
  const container = makeNode('div');
  container.ownerDocument = fakeDoc;
  container.appendChild(makeNode('span')); // stale child should be cleared

  const ok = sandbox.renderDistroQr(container, 'https://a.co/1');
  assert.equal(ok, true);
  assert.equal(container.children.length, 1);
  const svgNode = container.children[0];
  assert.equal(svgNode.tag, 'svg');
  assert.equal(svgNode.attrs.viewBox, '0 0 29 29');
  assert.equal(svgNode.children.length, 2);
  assert.equal(svgNode.children[0].tag, 'rect');
  assert.equal(svgNode.children[0].attrs.fill, '#ffffff');
  assert.equal(svgNode.children[1].tag, 'path');
  assert.equal(svgNode.children[1].attrs.fill, '#0d0e10');

  // Invalid URL fails gracefully, clears container, and returns false
  assert.equal(sandbox.renderDistroQr(container, ''), false);
  assert.equal(container.children.length, 0);
  assert.equal(sandbox.renderDistroQr(container, 'x'.repeat(107)), false);
  assert.equal(sandbox.renderDistroQr(null, 'https://a.co/1'), false);
});
