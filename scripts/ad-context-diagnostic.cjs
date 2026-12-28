const fs = require('node:fs');
const puppeteer = require('puppeteer-core');
const candidates = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
const executablePath = candidates.find((p) => fs.existsSync(p));
if (!executablePath) throw new Error('No Chrome executable found');
const KEYS = [
  '87c2f8aa611209b7c6e20d4dfae3a21d',
  '8645818a5f872c61d5265f93ac8f02a7',
  'da649fb6d77fd596c1d6ed49cc6295ae',
  'b31223d548aa6672f72c2733179792f6',
  '0a6d2096c22915f0f992169cd34920ea'
];
const ORIGINS = ['https://minexustvs.web.app'];
const variants = [
  { name: 'current-src-strict', mode: 'src', sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups', policy: 'strict-origin-when-cross-origin' },
  { name: 'srcdoc-same-origin-full', mode: 'srcdoc', sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups', policy: 'no-referrer-when-downgrade' },
  { name: 'srcdoc-opaque-full', mode: 'srcdoc', sandbox: 'allow-scripts allow-forms allow-popups', policy: 'no-referrer-when-downgrade' }
];
const clean = (value) => String(value || '')
  .replace(/(bancadeltempoidea\.org\/22\/)[^/?&\s]+/gi, '$1[redacted]')
  .replace(/([?&](?:key|token)=)[^&\s]+/gi, '$1[redacted]');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
(async () => {
  const browser = await puppeteer.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] });
  const results = [];
  for (const origin of ORIGINS) {
    for (const key of KEYS) {
    for (const variant of variants) {
      const page = await browser.newPage();
      await page.setViewport({ width: 1000, height: 700 });
      const cdp = await page.createCDPSession();
      const requestUrls = new Map();
      const pendingHeaders = new Map();
      const responseStatuses = new Map();
      const events = [];
      await cdp.send('Network.enable');
      cdp.on('Network.requestWillBeSent', (event) => {
        if (!event.request.url.includes('bancadeltempoidea.org')) return;
        requestUrls.set(event.requestId, event.request.url);
        events.push({ kind: 'request', id: event.requestId, url: clean(event.request.url), headers: pendingHeaders.get(event.requestId) || event.request.headers || {} });
      });
      cdp.on('Network.requestWillBeSentExtraInfo', (event) => {
        pendingHeaders.set(event.requestId, event.headers || {});
        const url = requestUrls.get(event.requestId);
        if (url) events.push({ kind: 'request-headers', id: event.requestId, url: clean(url), headers: event.headers || {} });
      });
      cdp.on('Network.responseReceived', (event) => {
        if (!event.response.url.includes('bancadeltempoidea.org')) return;
        responseStatuses.set(event.requestId, event.response.status);
        events.push({ kind: 'response', id: event.requestId, url: clean(event.response.url), status: event.response.status, headers: event.response.headers || {} });
      });
      cdp.on('Network.loadingFinished', async (event) => {
        const url = requestUrls.get(event.requestId);
        if (!url || !responseStatuses.has(event.requestId)) return;
        try {
          const body = await cdp.send('Network.getResponseBody', { requestId: event.requestId });
          const text = body.base64Encoded ? Buffer.from(body.body, 'base64').toString('utf8') : body.body;
          events.push({ kind: 'body', id: event.requestId, url: clean(url), length: text.length, head: clean(text.slice(0, 500)) });
        } catch (error) { events.push({ kind: 'body-error', id: event.requestId, url: clean(url), error: String(error).slice(0, 200) }); }
      });
      page.on('console', (message) => events.push({ kind: 'console', text: clean(message.text()).slice(0, 500) }));
      page.on('pageerror', (error) => events.push({ kind: 'pageerror', text: clean(String(error)).slice(0, 500) }));
      let navigation = 'ok';
      try {
        await page.goto(origin + '/manifest.json', { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.setContent('<!doctype html><html><head><meta name="referrer" content="no-referrer-when-downgrade"></head><body><div id="host"></div></body></html>', { waitUntil: 'domcontentloaded' });
        await page.evaluate(({ variant, key, origin }) => {
          const frame = document.createElement('iframe');
          frame.id = 'context-probe';
          frame.width = '320'; frame.height = '50';
          frame.setAttribute('sandbox', variant.sandbox);
          frame.setAttribute('referrerpolicy', variant.policy);
          if (variant.mode === 'src') {
            frame.src = origin + '/ad-frame.html?key=' + encodeURIComponent(key) + '&unit=context-probe&token=context-token&width=320&height=50';
          } else {
            const options = { key, format: 'iframe', width: 320, height: 50, params: {} };
            const providerOpen = '<script src="https://bancadeltempoidea.org/22/' + key + '" data-cfasync="false">';
            frame.srcdoc = '<!doctype html><html><head><meta name="referrer" content="' + variant.policy + '"></head><body>' +
              '<script>window.atOptions=' + JSON.stringify(options) + ';document.write(' + JSON.stringify(providerOpen) + ' + "<" + "/script>");</script>' +
              '</body></html>';
          }
          document.getElementById('host').appendChild(frame);
        }, { variant, key: KEY, origin });
      } catch (error) { navigation = clean(String(error)).slice(0, 500); }
      await sleep(6000);
      const frames = [];
      for (const frame of page.frames()) {
        if (frame === page.mainFrame() || (!frame.url().includes('ad-frame') && !frame.url().includes('srcdoc'))) continue;
        try { frames.push(await frame.evaluate(() => ({ url: location.href, text: (document.body?.innerText || '').trim().slice(0, 500), html: (document.body?.innerHTML || '').slice(0, 700) }))); }
        catch (error) { frames.push({ url: clean(frame.url()), error: String(error).slice(0, 200) }); }
      }
      results.push({ origin, keyIndex: KEYS.indexOf(key), name: variant.name, navigation, events, frames });
      console.log('CONTEXT_RESULT ' + JSON.stringify({ origin, keyIndex: KEYS.indexOf(key), name: variant.name, navigation, statuses: events.filter((e) => e.kind === 'response').map((e) => e.status), bodies: events.filter((e) => e.kind === 'body').map((e) => e.length), headers: events.filter((e) => e.kind === 'request-headers').map((e) => e.headers) }));
      await page.close();
    }
    }
  }
  await browser.close();
  fs.writeFileSync('ad-probe-results.json', JSON.stringify(results, null, 2));
})().catch((error) => {
  fs.writeFileSync('ad-probe-results.json', JSON.stringify({ fatal: String(error), stack: String(error.stack || '') }, null, 2));
  console.error(error);
  process.exitCode = 1;
});
