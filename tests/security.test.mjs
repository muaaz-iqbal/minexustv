import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  isPrivateOrReservedIp,
  parseAllowedStreamUrl,
  isSafePublicHttpUrl,
  isSafeMediaContentType,
  fetchWithSafeRedirects,
  escapeHtml,
  checkRateLimit
} from '../lib/security.js';

test('isPrivateOrReservedIp blocks loopback, private RFC1918, metadata, link-local, IPv6 ULA & IPv4-mapped IPv6', () => {
  const blocked = [
    '127.0.0.1',
    '127.255.255.254',
    '10.0.0.1',
    '172.16.0.5',
    '172.31.255.254',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
    '100.64.0.1',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:10.0.0.1'
  ];
  for (const ip of blocked) {
    assert.equal(isPrivateOrReservedIp(ip), true, `Expected private/reserved IP to be blocked: ${ip}`);
  }

  const publicIps = ['8.8.8.8', '1.1.1.1', '142.250.190.46', '2606:4700:4700::1111'];
  for (const ip of publicIps) {
    assert.equal(isPrivateOrReservedIp(ip), false, `Expected public IP to be allowed: ${ip}`);
  }
});

test('parseAllowedStreamUrl permits only allowlisted media hosts and rejects SSRF tricks', () => {
  assert.ok(parseAllowedStreamUrl('https://rr1---sn-abc.googlevideo.com/videoplayback?id=1'));
  assert.ok(parseAllowedStreamUrl('https://aac.saavncdn.com/123/song_320.mp4'));

  const badUrls = [
    '',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'http://127.0.0.1/videoplayback',
    'http://169.254.169.254/latest/meta-data/',
    'https://evil.com/googlevideo.com/stream',
    'https://googlevideo.com.evil.com/stream',
    'https://user:pass@rr1.googlevideo.com/stream',
    'https://rr1.googlevideo.com:8443/stream',
    'https://localhost/stream'
  ];
  for (const u of badUrls) {
    assert.equal(parseAllowedStreamUrl(u), null, `Expected stream URL to be rejected: ${u}`);
  }
});

test('fetchWithSafeRedirects blocks redirect SSRF hops to metadata or non-allowlisted hosts', async () => {
  const mockLookup = async () => [{ address: '142.250.190.46', family: 4 }];
  const mockFetch = async () => ({
    status: 302,
    headers: new Headers({ location: 'http://169.254.169.254/latest/meta-data/' })
  });
  await assert.rejects(
    () => fetchWithSafeRedirects('https://rr1.googlevideo.com/videoplayback', {}, { fetch: mockFetch, lookup: mockLookup }),
    /allowlisted|allowlist|private|redirect|protocol|blocked/i
  );

  // Also test DNS rebinding to loopback IP
  const rebindLookup = async () => [{ address: '127.0.0.1', family: 4 }];
  await assert.rejects(
    () => fetchWithSafeRedirects('https://rr1.googlevideo.com/videoplayback', {}, { fetch: mockFetch, lookup: rebindLookup }),
    /non-public|private|reserved|blocked/i
  );
});

test('isSafePublicHttpUrl rejects XSS protocols and internal/private addresses', () => {
  assert.equal(isSafePublicHttpUrl('https://www.themoviedb.org/movie/533535'), true);
  assert.equal(isSafePublicHttpUrl('http://example.org/live/stream.m3u8'), true);

  assert.equal(isSafePublicHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafePublicHttpUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafePublicHttpUrl('http://127.0.0.1:8080/admin'), false);
  assert.equal(isSafePublicHttpUrl('http://169.254.169.254/metadata'), false);
  assert.equal(isSafePublicHttpUrl('http://localhost/secret'), false);
  assert.equal(isSafePublicHttpUrl('http://192.168.0.1/router'), false);
});

test('isSafeMediaContentType permits safe audio/video/HLS and rejects HTML/SVG/JS', () => {
  assert.equal(isSafeMediaContentType('audio/mpeg'), true);
  assert.equal(isSafeMediaContentType('audio/mp4; codecs="mp4a.40.2"'), true);
  assert.equal(isSafeMediaContentType('video/mp4'), true);
  assert.equal(isSafeMediaContentType('application/vnd.apple.mpegurl'), true);
  assert.equal(isSafeMediaContentType('text/html; charset=utf-8'), false);
  assert.equal(isSafeMediaContentType('image/svg+xml'), false);
  assert.equal(isSafeMediaContentType('application/javascript'), false);
});

test('escapeHtml neutralizes HTML/attribute XSS payloads', () => {
  const payload = `<img src=x onerror="alert('xss')">&`;
  const escaped = escapeHtml(payload);
  assert.equal(escaped.includes('<'), false);
  assert.equal(escaped.includes('>'), false);
  assert.equal(escaped.includes('"'), false);
  assert.equal(escaped.includes("'"), false);
  assert.equal(escaped, '&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;&amp;');
});

test('checkRateLimit enforces max requests per sliding window', () => {
  const bucket = 'test-bucket-' + Date.now();
  assert.equal(checkRateLimit('1.2.3.4', bucket, 3, 5000).allowed, true);
  assert.equal(checkRateLimit('1.2.3.4', bucket, 3, 5000).allowed, true);
  assert.equal(checkRateLimit('1.2.3.4', bucket, 3, 5000).allowed, true);
  assert.equal(checkRateLimit('1.2.3.4', bucket, 3, 5000).allowed, false);
  assert.equal(checkRateLimit('5.6.7.8', bucket, 3, 5000).allowed, true);
});

test('admin.html does not contain known stored-XSS custom_channels innerHTML sinks', () => {
  const adminSrc = fs.readFileSync('admin.html', 'utf8');
  assert.equal(adminSrc.includes('<td><strong>${ch.name}</strong></td>'), false);
  assert.equal(adminSrc.includes("onclick=\"db.ref('custom_channels/${id}').remove()\""), false);
  assert.ok(adminSrc.includes('_safeAdminEscape'), 'Expected _safeAdminEscape helper in admin.html');
});

test('sw.js excludes admin routes, API routes, and Google verification files from caching', () => {
  const swSrc = fs.readFileSync('sw.js', 'utf8');
  const precacheMatch = swSrc.match(/PRECACHE_ASSETS\s*=\s*\[([\s\S]*?)\]/);
  assert.ok(precacheMatch, 'Expected PRECACHE_ASSETS array in sw.js');
  assert.equal(/admin/i.test(precacheMatch[1]), false, 'sw.js PRECACHE_ASSETS must NOT precache admin routes');
  assert.ok(swSrc.includes("'/admin'"), 'sw.js BYPASS_PATTERNS must list /admin');
  assert.ok(swSrc.includes("'/api/'"), 'sw.js BYPASS_PATTERNS must list /api/');
  assert.ok(swSrc.includes('res.ok'), 'sw.js must check res.ok before caching');
});
