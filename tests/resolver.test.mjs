import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyMedia, sanitizeCandidates, sanitizeCandidate, default as resolver } from '../api/resolver.js';

/* Unit + handler tests for the edge resolver (api/resolver.js).
   Everything here runs WITHOUT network access: classification and candidate
   validation are pure, and the handler tests only exercise rejected inputs
   (400s) or hosts that the SSRF guard refuses before any socket is opened. */

function fakeRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(o) { this.body = o; return this; },
    end() { return this; }
  };
}

test('classifyMedia recognizes HLS, DASH, MP4, and WebM by header and by sniffing', () => {
  assert.equal(classifyMedia('application/vnd.apple.mpegurl', null), 'hls');
  assert.equal(classifyMedia('application/x-mpegurl; charset=utf-8', null), 'hls');
  assert.equal(classifyMedia('application/dash+xml', null), 'dash');
  assert.equal(classifyMedia('video/mp4', null), 'mp4');
  assert.equal(classifyMedia('video/webm', null), 'webm');

  // Generic content types → body sniff
  assert.equal(classifyMedia('', Buffer.from('#EXTM3U\n#EXT-X-VERSION:3\n')), 'hls');
  assert.equal(classifyMedia('application/octet-stream', Buffer.from('<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011">')), 'dash');
  const ftyp = Buffer.alloc(16);
  ftyp.writeUInt32BE(24, 0);
  ftyp.write('ftyp', 4, 'latin1');
  assert.equal(classifyMedia('application/octet-stream', ftyp), 'mp4');
  const ebml = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x00, 0x00]);
  assert.equal(classifyMedia('application/octet-stream', ebml), 'webm');

  // Never classify text/html or JSON as playable media
  assert.equal(classifyMedia('text/html; charset=utf-8', Buffer.from('<!doctype html>')), null);
  assert.equal(classifyMedia('application/json', Buffer.from('{"a":1}')), null);
  assert.equal(classifyMedia('text/html', Buffer.from('#EXTM3U')), null);
  assert.equal(classifyMedia('', Buffer.from('<html>nope</html>')), null);
});

test('sanitizeCandidate enforces scheme, size, and credential rules', () => {
  assert.ok(sanitizeCandidate({ url: 'https://cdn.example.com/a.m3u8', server: 'MIZANFLIX PRO', key: 'pro' }));
  assert.equal(sanitizeCandidate({ url: 'file:///etc/passwd' }), null);
  assert.equal(sanitizeCandidate({ url: 'ftp://x.example.com/a' }), null);
  assert.equal(sanitizeCandidate({ url: 'https://user:pass@x.example.com/a' }), null);
  assert.equal(sanitizeCandidate({ url: 'https://' + 'a'.repeat(700) + '.com/x' }), null);
  assert.equal(sanitizeCandidate('not-an-object'), null);
  // Output fields are length-capped and key-sanitized
  const c = sanitizeCandidate({ url: 'https://x.example.com/a.m3u8', server: 'S'.repeat(200), key: 'bad key!!' });
  assert.equal(c.server.length, 60);
  assert.equal(c.key, 'badkey'); // non [a-zA-Z0-9_-] stripped
});

test('sanitizeCandidates caps the list and accepts JSON strings (GET mode)', () => {
  const ok = sanitizeCandidates([{ url: 'https://a.example.com/x.m3u8' }, { url: 'https://b.example.com/y.mp4' }]);
  assert.equal(ok.ok, true);
  assert.equal(ok.list.length, 2);

  const viaString = sanitizeCandidates('[{"url":"https://a.example.com/x.m3u8"}]');
  assert.equal(viaString.ok, true);

  assert.equal(sanitizeCandidates('not json').ok, false);
  assert.equal(sanitizeCandidates([]).ok, false);
  assert.equal(sanitizeCandidates(null).ok, false);
  const tooMany = Array.from({ length: 9 }, () => ({ url: 'https://a.example.com/x.m3u8' }));
  assert.equal(sanitizeCandidates(tooMany).reason, 'too_many_candidates');
  assert.equal(sanitizeCandidates([{ url: 'http://127.0.0.1/x.m3u8' }]).ok, true); // shape ok; guard runs at probe
});

test('handler rejects bad methods and bad candidate lists with 400/405', async () => {
  let res = fakeRes();
  await resolver({ method: 'DELETE', headers: {} }, res);
  assert.equal(res.statusCode, 405);

  res = fakeRes();
  await resolver({ method: 'GET', headers: {}, query: {} }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'cands_required');

  res = fakeRes();
  await resolver({ method: 'POST', headers: {}, body: { cands: [{ url: 'file:///etc/passwd' }] } }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'invalid_candidate');
});

test('handler answers OPTIONS with CORS preflight and never probes on it', async () => {
  const res = fakeRes();
  await resolver({ method: 'OPTIONS', headers: {} }, res);
  assert.equal(res.statusCode, 204);
  assert.equal(res.headers['Access-Control-Allow-Origin'], '*');
});

test('SSRF guard: loopback/IP-literal candidates come back as embed fallback, not a probe', async () => {
  const res = fakeRes();
  await resolver({
    method: 'POST',
    headers: {},
    body: { cands: [{ url: 'http://127.0.0.1:8080/secret.m3u8', server: 'evil', key: 'e' }] }
  }, res);
  // assertPublicHostname refuses IP literals before any fetch happens
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, false);
  assert.equal(res.body.embed, true);
  assert.equal(res.body.reason, 'no_playable_source');
  assert.equal(res.body.tried, 1);
});
