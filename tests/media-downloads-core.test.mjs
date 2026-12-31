import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DOWNLOAD_SETTINGS,
  MAX_DIRECT_DOWNLOAD_BYTES,
  buildDownloadPath,
  expandMediaPattern,
  formatBytes,
  isDirectFileSource,
  makeDownloadId,
  normalizeDownloadSettings,
  normalizeLanguage,
  sanitizeDownloadFilename
} from '../js/media-downloads-core.mjs';

test('download settings have safe defaults and bounded values', () => {
  const defaults = normalizeDownloadSettings();
  assert.equal(defaults.enabled, true);
  assert.equal(defaults.deviceDownload, true);
  assert.equal(defaults.maxBytes, MAX_DIRECT_DOWNLOAD_BYTES);
  assert.equal(defaults.quality, 'auto');
  assert.equal(defaults.audio, 'auto');
  assert.equal(defaults.subtitles, 'off');

  const custom = normalizeDownloadSettings({
    enabled: false,
    deviceDownload: 'false',
    maxMb: 999,
    quality: '1080p',
    audio: 'HI',
    subtitles: 'ur',
    format: 'webm'
  });
  assert.equal(custom.enabled, false);
  assert.equal(custom.deviceDownload, false);
  assert.equal(custom.maxMb, 120);
  assert.equal(custom.quality, '1080p');
  assert.equal(custom.audio, 'hi');
  assert.equal(custom.subtitles, 'ur');
  assert.equal(custom.format, 'webm');
  assert.equal(normalizeDownloadSettings({ maxMb: -10 }).maxMb, 1);
  assert.equal(normalizeDownloadSettings({ quality: 'not-a-quality' }).quality, 'auto');
  assert.equal(normalizeDownloadSettings({ quality: '1080' }).quality, '1080');
  assert.equal(normalizeDownloadSettings({ quality: ' 480 ' }).quality, '480');
  assert.equal(normalizeDownloadSettings({ format: 'html' }).format, 'auto');
  assert.equal(DEFAULT_DOWNLOAD_SETTINGS.maxMb, 120);
});

test('language normalization accepts codes and rejects arbitrary text', () => {
  assert.equal(normalizeLanguage(' EN_us ', 'auto'), 'en-us');
  assert.equal(normalizeLanguage('urdu', 'auto'), 'auto');
  assert.equal(normalizeLanguage('none', 'auto'), 'off');
  assert.equal(normalizeLanguage('', 'off'), 'off');
});

test('movie patterns expand every supported placeholder safely', () => {
  const url = expandMediaPattern(
    'https://cdn.example.com/movie/{id}/{quality}/{lang}/{format}?sub={subtitles}',
    { id: 'tt1234567', type: 'movie' },
    { quality: '1080p', lang: 'hi', format: 'mp4', sub: 'en' }
  );
  assert.equal(url, 'https://cdn.example.com/movie/tt1234567/1080p/hi/mp4?sub=en');

  const series = expandMediaPattern(
    'https://cdn.example.com/tv/{tmdb}/{s}/{e}?quality={quality}&lang={lang}',
    { id: 'tmdb-tv-123', tmdbId: 123, type: 'series', season: 2, episode: 7 },
    { idType: 'tmdb', quality: '720p', lang: 'ur' }
  );
  assert.equal(series, 'https://cdn.example.com/tv/123/2/7?quality=720p&lang=ur');
  assert.equal(
    expandMediaPattern('https://cdn.example.com/{tmdb}/{id}', { id: 'tmdb-456' }, { idType: 'tmdb' }),
    'https://cdn.example.com/456/456'
  );
  assert.equal(
    expandMediaPattern('https://cdn.example.com/{id}/{s}/{e}/{quality}/{lang}', { id: 'tmdb-tv-123', type: 'series', season: 2, episode: 7 }, { quality: '1080', lang: 'hi' }),
    'https://cdn.example.com/123/2/7/1080/hi'
  );
  assert.equal(
    expandMediaPattern('https://cdn.example.com/{imdb}/{id}', { id: 'imdb-tt1234567' }),
    'https://cdn.example.com/tt1234567/tt1234567'
  );
});

test('pattern expansion rejects unresolved, unsafe, and credentialed URLs', () => {
  assert.throws(() => expandMediaPattern('https://cdn.example.com/{unknown}', { id: 'x' }), /unresolved_placeholder/);
  assert.throws(() => expandMediaPattern('javascript:alert(1)', { id: 'x' }), /invalid_scheme/);
  assert.throws(() => expandMediaPattern('https://user:pass@cdn.example.com/{id}', { id: 'x' }), /invalid_url/);
  assert.throws(() => expandMediaPattern('https://localhost/{id}', { id: 'x' }), /invalid_host/);
});

test('download ids are stable and distinguish episodes and sources', () => {
  const item = { id: 'tt1234567', type: 'series', season: 1, episode: 2 };
  const source = { url: 'https://cdn.example.com/one.mp4', quality: '1080p', language: 'hi' };
  const id = makeDownloadId(item, source);
  assert.equal(id, makeDownloadId(item, source));
  assert.notEqual(id, makeDownloadId({ ...item, episode: 3 }, source));
  assert.notEqual(id, makeDownloadId(item, { ...source, url: 'https://cdn.example.com/two.mp4' }));
  assert.ok(id.length <= 240);
});

test('only verified direct file sources can enter the download pipeline', () => {
  assert.equal(isDirectFileSource({ type: 'mp4', url: 'https://cdn.example.com/movie.mp4' }), true);
  assert.equal(isDirectFileSource({ type: 'webm', url: 'https://cdn.example.com/movie.webm' }), true);
  for (const source of [
    { type: 'hls', url: 'https://cdn.example.com/master.m3u8' },
    { type: 'mp4', url: 'https://example.com/download/movie/123' },
    { type: 'mp4', url: 'https://example.com/download/movie.mp4' },
    { type: 'webm', url: 'https://example.com/watch/movie.webm' },
    { type: 'mp4', url: 'https://example.com/embed/movie.mp4' },
    { type: 'mp4', url: 'https://example.com/play/movie.mp4' },
    { type: 'mp4', url: 'file:///etc/passwd' },
    { type: 'mp4', url: 'https://user:pass@cdn.example.com/movie.mp4' },
    { type: 'mp4', url: 'https://localhost/movie.mp4' },
    { type: 'mp4', url: 'blob:https://example.com/id' }
  ]) assert.equal(isDirectFileSource(source), false, source.url);
});

test('download paths and filenames are encoded and attachment-safe', () => {
  const source = { type: 'mp4', url: 'https://cdn.example.com/a movie.mp4?x=1&y=2' };
  const path = buildDownloadPath(source, 'My Movie: 2026');
  assert.ok(path.startsWith('/api/download?'));
  const params = new URL(path, 'https://app.example').searchParams;
  assert.equal(params.get('url'), source.url);
  assert.equal(params.get('filename'), 'My Movie 2026.mp4');
  assert.equal(buildDownloadPath({ type: 'hls', url: source.url }, 'x'), null);
  assert.equal(sanitizeDownloadFilename('../../bad/name', { type: 'webm' }), 'badname.webm');
  assert.equal(sanitizeDownloadFilename('Movie.webm', { type: 'mp4' }), 'Movie.mp4');
  assert.equal(sanitizeDownloadFilename('Movie', { type: 'webm' }), 'Movie.webm');
  assert.equal(formatBytes(1024 * 1024), '1.0 MB');
});
