import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

function extractInlineScripts(htmlPath) {
  const html = fs.readFileSync(htmlPath, 'utf8');
  const scripts = [];
  const re = /<script(?![^>]*\bsrc=)(?![^>]*type="application\/ld\+json")[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    if (m[1].trim()) scripts.push(m[1]);
  }
  return scripts;
}

test('all inline <script> blocks in index.html, admin.html, and admin-recover.html parse cleanly', () => {
  for (const file of ['index.html', 'admin.html', 'admin-recover.html']) {
    const scripts = extractInlineScripts(file);
    assert.ok(scripts.length > 0, `Expected inline scripts in ${file}`);
    for (let i = 0; i < scripts.length; i++) {
      assert.doesNotThrow(() => new Function(scripts[i]), `Syntax error in ${file} inline script #${i + 1}`);
    }
  }
});

test('all API, lib, client js, and script modules pass node --check', () => {
  const files = [
    'lib/security.js',
    'lib/calendar.js',
    'lib/domain.js',
    'lib/preview-page.js',
    'lib/metadata.js',
    'api/stream.js',
    'api/releases.js',
    'api/music.js',
    'api/youtube.js',
    'api/sitemap.js',
    'api/seo-verify.js',
    'api/title-page.js',
    'api/watch.js',
    'api/actor.js',
    'api/share.js',
    'api/resolver.js',
    'api/download.js',
    'js/calendar-ui.js',
    'js/seasonal-events.js',
    'js/cinema-upgrade.js',
    'mx-domain.js',
    'sw.js',
    'scripts/build-firebase.mjs'
  ];
  for (const f of files) {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
  }
});

test('Mizanflix Cinema branding is applied cleanly without fabricated 4K claims or misleading fallbacks', () => {
  const idx = fs.readFileSync('index.html', 'utf8');
  const adm = fs.readFileSync('admin.html', 'utf8');
  const man = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));

  assert.ok(idx.includes('Mizanflix Cinema'), 'index.html should feature Mizanflix Cinema brand');
  assert.ok(adm.includes('Mizanflix Cinema'), 'admin.html should feature Mizanflix Cinema brand');
  assert.equal(man.short_name, 'Mizanflix Cinema');

  assert.equal(/\b4K\b/i.test(idx), false, 'index.html must not contain unverified 4K claims');
  assert.equal(/\b4K\b/i.test(JSON.stringify(man)), false, 'manifest.json must not contain unverified 4K claims');
  assert.equal(idx.includes("return this.catalog(type, 'top', 'Romance'"), false, 'regional() must not silently fall back to Romance');

  // Verify Cinematic Red & White Sci-Fi Tech Splash Screen ("MI" + typing "ZANFLIX") & 6-Theme Switcher
  assert.ok(idx.includes('id="mxCinemaSplash"'), 'index.html should include Cinematic Splash Screen');
  assert.ok(idx.includes('id="mxSplashCanvas"'), 'splash screen should include 60fps HTML5 canvas tech backdrop');
  assert.ok(idx.includes('mx-splash-mi') && idx.includes('id="mxSplashNexusText"'), 'splash screen should render Red MI + letter-by-letter White ZANFLIX');
  assert.ok(idx.includes("var WORD = 'ZANFLIX';"), 'splash typing word must be ZANFLIX so the lockup reads MIZANFLIX');
  assert.ok(idx.includes("if (nexusEl) nexusEl.textContent = 'ZANFLIX';"), 'reduced-motion splash must show the full ZANFLIX word');
  assert.ok(!idx.includes("sessionStorage.getItem('mx_splash_seen')"), 'splash screen must not use a sessionStorage block');
  assert.ok(idx.includes("splashParams.get('splash') === '1'"), 'canvas intro is explicit opt-in, not a first-paint blocker');
  assert.ok(idx.includes('id="mxSplashSkipBtn"'), 'index.html splash screen should include Skip Intro button');
  assert.ok(idx.includes('prefers-reduced-motion:reduce') || idx.includes('prefers-reduced-motion: reduce'), 'splash screen must respect prefers-reduced-motion');
  assert.ok(!idx.includes('mx-cal-btn'), 'index.html must not contain stale .mx-cal-btn class references');
  for (const themeId of ['crimson', 'obsidian', 'daylight', 'sapphire', 'emerald', 'oled']) {
    assert.ok(idx.includes(`data-mx-theme="${themeId}"`), `index.html should define CSS palette for theme: ${themeId}`);
  }

  // Verify Home Release Calendar feed reads srv.sections + opens Release Detail Modal for unreleased titles
  assert.ok(idx.includes('srv.sections || srv'), 'Home getReleases() must read srv.sections from /api/releases?action=home');
  assert.ok(idx.includes('MX_CALENDAR.openDetail'), 'Unreleased cards must open Release Detail Modal instead of empty player');
  assert.ok(idx.includes('id="homeRelSwitch"'), 'Home releases row should include All/Released/Upcoming switch');
  assert.ok(!idx.includes('user-scalable=no') && !idx.includes('maximum-scale='), 'mobile viewport must allow accessible pinch zoom');
  assert.ok(idx.includes('font-size:16px!important'), 'iOS input 16px guard must be present');
  assert.ok(!idx.includes('html,body{\n  max-width:100vw;overflow-x:hidden'), 'Never trap vertical scrolling via overflow-x:hidden on html,body');
  assert.ok(!idx.includes("document.addEventListener('touchend'"), 'Never hijack passive vertical touch scrolling with document touchend preventDefault');
  assert.ok(idx.includes('mxLatestTrailerModal') && idx.includes('mxLatestTrailerBar') && idx.includes('applyLatestTrailerConfig'), 'Web app must support admin-managed autoplaying Latest Trailer spotlight modal & Home bar');
  assert.ok(adm.includes('tab-trailer') && adm.includes('app_config/latestTrailer') && adm.includes('_parseAdminYouTubeId'), 'Admin Panel must include Latest Trailer YouTube manager synced to app_config/latestTrailer');
  assert.ok(!idx.includes('kriss424did.com') && !idx.includes('multiembed.mov') && !idx.includes('vidsrc.cc'), 'Legacy hardcoded movie servers must be removed from index.html (Firebase custom_servers only)');
  assert.ok(!adm.includes('const SERVER_NAMES'), 'Legacy hardcoded SERVER_NAMES list must be removed from admin.html');
  assert.ok(!idx.includes('loadStream('), 'reloadActiveStream must call playStream, never undefined loadStream');
  const legacyBackup = JSON.parse(fs.readFileSync('backups/legacy-builtin-servers-backup.json', 'utf8'));
  assert.equal(Object.keys(legacyBackup.custom_servers || {}).length, 29, 'All 29 removed built-in servers must be safely archived in backups/legacy-builtin-servers-backup.json');

  // Verify Hybrid Domain Bridge: minexustvs.web.app frontend <-> mizanflix.vercel.app backend
  const domainJs = fs.readFileSync('mx-domain.js', 'utf8');
  assert.ok(domainJs.includes("DEFAULT_PRIMARY = 'https://minexustvs.web.app'"), 'primary frontend domain must be minexustvs.web.app');
  assert.ok(domainJs.includes("DEFAULT_BACKEND = 'https://mizanflix.vercel.app'"), 'backend API domain must be mizanflix.vercel.app');
  assert.ok(domainJs.includes('isProductionVercelHost'), 'domain bridge must preserve PR preview URLs while bridging production Vercel host');

  // Verify ALL critical .mc-* Release Calendar UI classes from js/calendar-ui.js are styled in index.html
  const calJs = fs.readFileSync('js/calendar-ui.js', 'utf8');
  const requiredCalClasses = [
    'mc-cal-toolbar', 'mc-cal-filters', 'mc-cal-input', 'mc-cal-select', 'mc-cal-notice',
    'mc-cal-day-heading', 'mc-cal-cards', 'mc-cal-item', 'mc-cal-poster', 'mc-cal-badges',
    'mc-badge-released', 'mc-badge-upcoming', 'mc-month-grid', 'mc-grid-cell',
    'mc-modal-backdrop', 'mc-modal-sheet', 'mc-trailer-frame'
  ];
  for (const cls of requiredCalClasses) {
    assert.ok(calJs.includes(cls), `Expected ${cls} in js/calendar-ui.js`);
    assert.ok(idx.includes('.' + cls), `Missing CSS rule for .${cls} in index.html`);
  }
});

test('Firebase Hosting static build succeeds, includes all required static assets, and contains zero leaked secrets', () => {
  execFileSync(process.execPath, ['scripts/build-firebase.mjs'], { stdio: 'pipe' });

  const requiredFiles = [
    'firebase-dist/index.html',
    'firebase-dist/admin.html',
    'firebase-dist/admin-recover.html',
    'firebase-dist/sw.js',
    'firebase-dist/manifest.json',
    'firebase-dist/js/calendar-ui.js',
    'firebase-dist/js/seasonal-events.js',
    'firebase-dist/google9110e6d939bb6342.html',
    'firebase-dist/robots.txt',
    'firebase-dist/about.html',
    'firebase-dist/privacy-policy.html',
    'firebase-dist/terms-of-service.html'
  ];
  for (const f of requiredFiles) {
    assert.equal(fs.existsSync(f), true, `Missing required Firebase build artifact: ${f}`);
  }

  const secretPatterns = [
    /-----BEGIN PRIVATE KEY-----/,
    /FCM_SERVICE_ACCOUNT_JSON\s*=\s*\{/,
    /TMDB_API_KEY\s*=\s*["'][a-f0-9]{20,}/i
  ];
  for (const f of ['firebase-dist/index.html', 'firebase-dist/admin.html', 'firebase-dist/js/calendar-ui.js', 'firebase-dist/js/seasonal-events.js']) {
    const body = fs.readFileSync(f, 'utf8');
    for (const pat of secretPatterns) {
      assert.equal(pat.test(body), false, `Potential leaked secret matched ${pat} in ${f}`);
    }
  }
});

test('flagship upgrade layer is wired: cinema-grade CSS, upgrade module, palette, theater, live fallback', () => {
  const idx = fs.readFileSync('index.html', 'utf8');
  assert.ok(idx.includes('/css/cinema-grade.css'), 'index.html should load the cinema-grade stylesheet');
  assert.ok(idx.includes('/js/cinema-upgrade.js'), 'index.html should load the flagship upgrade module');
  assert.ok(fs.existsSync('css/cinema-grade.css'), 'css/cinema-grade.css must exist');
  assert.ok(fs.existsSync('js/cinema-upgrade.js'), 'js/cinema-upgrade.js must exist');

  const css = fs.readFileSync('css/cinema-grade.css', 'utf8');
  assert.ok(css.includes('prefers-reduced-motion'), 'upgrade CSS must respect prefers-reduced-motion');
  assert.ok(css.includes('mx-count-badge') && css.includes('card-preview-drawer'), 'cards need countdown badges + quick-preview drawer styles');
  assert.ok(css.includes('mx-palette-overlay') && css.includes('mx-theater-overlay'), 'palette + theater overlays must be styled');

  const js = fs.readFileSync('js/cinema-upgrade.js', 'utf8');
  for (const marker of ['mxPaletteOverlay', 'mxTheaterOverlay', 'mxFloatingDock', 'renderLiveFallback', 'recordWatch', 'youtube-nocookie.com', 'setHeroAmbient']) {
    assert.ok(js.includes(marker), `upgrade module should include ${marker}`);
  }

  assert.ok(idx.includes('id="continueWatchingSection"'), 'Home must include the Continue Watching rail');
  assert.ok(idx.includes('id="mxMusicPills"'), 'Music view must include category pills');
  assert.ok(idx.includes('heroTrailerBtn'), 'Hero must include the Trailer action');
  assert.ok(idx.includes('id="mxShortsSection"'), 'Home must include the vertical Shorts rail');
  assert.ok(idx.includes('pwaBannerCloseBtn'), 'PWA banner needs a dismiss button wired to localStorage');
  assert.ok(idx.includes('mxReleaseCountdown'), 'buildCard must compute honest countdown badges');

  // --- Upgrade v2 wiring ---
  assert.ok(idx.includes('id="mxFeedsSection"'), 'Home must include the YouTube feeds rail');
  assert.ok(idx.includes('id="playerMiniBtn"'), 'Player needs the Mini dock button');
  assert.ok(idx.includes('id="playerReportBtn"'), 'Player needs the broken-stream Report button');
  assert.ok(idx.includes('id="liveSpeedSelect"') && idx.includes('id="liveAudioSelect"'), 'Live player needs speed + audio/dub controls');
  assert.ok(idx.includes('id="liveSearchInput"') && idx.includes('id="liveFavToggle"'), 'Live TV hub needs channel search + pinned filter');
  assert.ok(idx.includes('setLeaderboardPeriod'), 'Leaderboard needs Today/Week/All-Time period filters');
  assert.ok(idx.includes('id="accExportBtn"') && idx.includes('id="accImportBtn"') && idx.includes('id="accShareWlBtn"'), 'Account settings need JSON export/import + shareable watchlist link');
  assert.ok(idx.includes('id="playerDubRow"'), 'Player needs the Audio & Dubs chip row');
  assert.ok(idx.includes('MXFX.applyAppConfig'), 'index.html must forward app_config into the MXFX config bridge');

  const css2 = fs.readFileSync('css/cinema-grade.css', 'utf8');
  for (const m of ['mx-feeds-tab', 'mx-leader-period', 'mx-spotlight-chip', 'mx-dock-dragging', 'mx-dub-chip', 'mx-live-tools']) {
    assert.ok(css2.includes(m), `cinema-grade.css should style ${m}`);
  }

  const adm2 = fs.readFileSync('admin.html', 'utf8');
  for (const m of ['serverTogglesList', 'langMatrixRows', 'spotItemId', 'streamReportList', 'spotlight_schedule', 'server_toggles', 'language_matrix']) {
    assert.ok(adm2.includes(m), `admin.html control matrix should include ${m}`);
  }

  const js2 = fs.readFileSync('js/cinema-upgrade.js', 'utf8');
  for (const m of ['dockCinema', 'onMainPlayerOpen', 'applyAppConfig', 'serverEnabled', 'reportBrokenStream', 'initHomeFeeds', 'initLiveHub', 'initAccountBackup', 'server_toggles', 'language_matrix', 'spotlight_schedule']) {
    assert.ok(js2.includes(m), `upgrade module should include ${m}`);
  }

  const rules = JSON.parse(fs.readFileSync('database.rules.json', 'utf8'));
  assert.ok(rules.rules.stream_reports, 'database.rules.json must expose the stream_reports queue');
});

test('streaming & admin server-control layer: resolver, native player, per-server On/Off binding', () => {
  const idx = fs.readFileSync('index.html', 'utf8');
  const adm = fs.readFileSync('admin.html', 'utf8');
  const js = fs.readFileSync('js/cinema-upgrade.js', 'utf8');
  const css = fs.readFileSync('css/cinema-grade.css', 'utf8');
  const resolver = fs.readFileSync('api/resolver.js', 'utf8');

  // --- Edge resolver endpoint + client binding ---
  assert.ok(idx.includes('tryDirectSource({ item, serverKey, embedUrl: url })'), 'playStream must probe the resolver with the built embed URL');
  assert.ok(js.includes('/api/resolver'), 'MXFX must call the /api/resolver endpoint');
  assert.ok(idx.includes('tryDirectSource') && idx.includes('mountNativePlayer'), 'index must bind resolver sources into the native player');
  assert.ok(idx.includes('nativeSpeedSel') && idx.includes('nativeQualitySel'), 'native speed + quality controls must live in the player pro bar');
  assert.ok(idx.includes('directMovie') && idx.includes('directSeries'), 'mergeCustomServers must carry direct-source patterns');
  assert.ok(idx.includes('noResolver'), 'embed fallback path must be able to skip the resolver');
  assert.ok(js.includes('buildDirectCandidates') && js.includes('tryDirectSource'), 'MXFX must build resolver candidates from enabled servers');
  assert.ok(js.includes('teardownNative') && js.includes('nativeFailed'), 'MXFX must own the native player lifecycle + embed hand-back');
  assert.ok(js.includes('serverEnabled(k)'), 'candidate building must re-check per-server On/Off');
  assert.ok(resolver.includes('assertPublicHostname'), 'resolver must keep the SSRF guard on every hop');
  assert.ok(resolver.includes('classifyMedia'), 'resolver must classify HLS/MP4/DASH');
  assert.ok(resolver.includes('MAX_CANDIDATES'), 'resolver must cap candidate lists');

  // --- Admin: direct-source fields ---
  assert.ok(adm.includes('id="csDirectMovie"') && adm.includes('id="csDirectSeries"'), 'admin form must offer direct source pattern fields');
  assert.ok(adm.includes('directMovie, directSeries'), 'admin must persist directMovie/directSeries on save');

  // --- Admin: per-server On/Off bound directly to the saved server list ---
  assert.ok(adm.includes('data-srv-onoff'), 'every saved-server row must carry its own On/Off switch');
  assert.ok(adm.includes('toggleFirebaseServerKey'), 'rows and matrix must share ONE toggle writer');
  assert.ok(adm.includes('_customServersSeen'), 'empty-state must wait for the first custom_servers snapshot');
  assert.ok(adm.includes('Loading Firebase servers'), 'pre-snapshot state must say Loading, not "No servers yet"');
  assert.ok(adm.includes('renderCustomServerList(); } catch (_) {}') || adm.includes('try { renderCustomServerList(); } catch (_) {}'), 'matrix snapshots must re-render the saved-server rows');

  // --- Native player CSS + docked video support ---
  assert.ok(css.includes('body.mx-native-on'), 'CSS must reveal native controls only while mounted');
  assert.ok(css.includes('.mx-dock-frame video'), 'the Mini dock must style a docked <video> too');
});
