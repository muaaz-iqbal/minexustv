import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { MXCinemaDownloads as downloads } from '../js/cinema-downloads.js';

test('offline library settings default safely and can be disabled', () => {
  const initial = downloads.getSettings();
  assert.equal(initial.enabled, true);
  assert.equal(initial.deviceDownload, true);
  assert.equal(initial.maxBytes, 120 * 1024 * 1024);
  const updated = downloads.setSettings({ enabled: false, deviceDownload: false, maxMb: 32, quality: '720p', audio: 'hi', subtitles: 'ur', format: 'webm' });
  assert.equal(updated.enabled, false);
  assert.equal(updated.deviceDownload, false);
  assert.equal(updated.maxMb, 32);
  assert.equal(updated.quality, '720p');
  assert.equal(updated.audio, 'hi');
  assert.equal(updated.subtitles, 'ur');
  assert.equal(updated.format, 'webm');
  downloads.setSettings(initial);
});

test('offline queue rejects disabled and non-direct sources before storage', async () => {
  downloads.setSettings({ enabled: false });
  await assert.rejects(
    downloads.queue({ id: 'tt1234567', title: 'Authorized movie' }, { type: 'mp4', url: 'https://cdn.example.com/movie.mp4' }),
    /downloads_disabled/
  );
  downloads.setSettings({ enabled: true });
  await assert.rejects(
    downloads.queue({ id: 'tt1234567', title: 'Embed' }, { type: 'hls', url: 'https://cdn.example.com/master.m3u8' }),
    /unsupported_source/
  );
  await assert.rejects(
    downloads.queue({ id: 'tt1234567', title: 'Download page' }, { type: 'mp4', url: 'https://cdn.example.com/download/movie/123' }),
    /unsupported_source/
  );
});

test('offline saves reject HTML blobs even when the source looks like MP4', async () => {
  await assert.rejects(
    downloads.saveBlob(
      { id: 'tt1234567', title: 'Not media' },
      { type: 'mp4', url: 'https://cdn.example.com/movie.mp4' },
      new Blob(['<html>not a video</html>'], { type: 'text/html' })
    ),
    /not_media/
  );
});

test('player and admin expose the offline library and subtitle controls', () => {
  const index = fs.readFileSync('index.html', 'utf8');
  const admin = fs.readFileSync('admin.html', 'utf8');
  const upgrade = fs.readFileSync('js/cinema-upgrade.js', 'utf8');
  assert.ok(index.includes('id="playerOfflineBtn"'));
  assert.ok(index.includes('type="module" src="/js/cinema-downloads.js'));
  assert.ok(index.includes('id="nativeSubtitleSel"'));
  assert.ok(index.includes('/css/cinema-downloads.css'));
  assert.ok(index.includes('saveCurrent(S.activeItem, src, blob)'));
  assert.ok(admin.includes('id="cinemaDownloadsForm"'));
  for (const id of ['dlEnabled', 'dlDeviceDownload', 'dlMaxMb', 'dlQuality', 'dlFormat', 'dlAudio', 'dlSubtitles']) {
    assert.ok(admin.includes(`id="${id}"`), `admin download setting ${id}`);
  }
  assert.ok(admin.includes("app_config/cinema_downloads"));
  assert.ok(upgrade.includes('updateNativeSubtitleOptions'));
  assert.ok(upgrade.includes('subtitleDisplay'));
  assert.ok(upgrade.includes('downloadSettings.quality'));
});

test('new download pipeline does not contain the requested third-party downloader', () => {
  const browser = fs.readFileSync('js/cinema-downloads.js', 'utf8');
  const proxy = fs.readFileSync('api/download.js', 'utf8');
  assert.ok(!browser.includes('dl.vidsrc.party'));
  assert.ok(!browser.includes('example.com/download'));
  assert.ok(proxy.includes('isDirectMediaPath'));
  assert.ok(proxy.includes("error: 'not_media'"));
});
