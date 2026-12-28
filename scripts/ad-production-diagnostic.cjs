const fs = require('node:fs');
const puppeteer = require('puppeteer-core');
const candidates = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
const executablePath = candidates.find((p) => fs.existsSync(p));
if (!executablePath) throw new Error('No Chrome executable found');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isAd = (url) => /ad-frame\.html|bancadeltempoidea\.org|profitableratecpmnetwork\.com|highrevenueformat\.com|revenuecpmgate\.com/i.test(url || '');
const clean = (value) => String(value || '')
  .replace(/(bancadeltempoidea\.org\/22\/)[^/?&\s]+/gi, '$1[redacted]')
  .replace(/([?&](?:key|token)=)[^&\s]+/gi, '$1[redacted]');
const results = [];
(async () => {
  const browser = await puppeteer.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] });
  const targets = [
    ['vercel-privacy', 'https://minexustv.vercel.app/privacy-policy.html?addebug=1'],
    ['firebase-privacy', 'https://minexustvs.web.app/privacy-policy.html?addebug=1'],
    ['vercel-home-mobile', 'https://minexustv.vercel.app/?addebug=1']
  ];
  for (const [name, url] of targets) {
    const page = await browser.newPage();
    await page.setViewport({ width: name.endsWith('mobile') ? 390 : 1280, height: 800 });
    await page.setUserAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
    const cdp = await page.createCDPSession();
    const adRequests = new Map();
    const events = { requests: [], responses: [], failed: [], bodies: [], console: [], pageErrors: [] };
    cdp.on('Network.requestWillBeSent', (event) => {
      if (!isAd(event.request.url)) return;
      adRequests.set(event.requestId, clean(event.request.url));
      events.requests.push({ url: clean(event.request.url), method: event.request.method, referer: clean(event.request.headers?.referer || '') });
    });
    cdp.on('Network.responseReceived', (event) => {
      if (!isAd(event.response.url)) return;
      adRequests.set(event.requestId, clean(event.response.url));
      events.responses.push({ url: clean(event.response.url), status: event.response.status, mime: event.response.mimeType, contentType: event.response.headers?.['content-type'] || '', frameAncestors: event.response.headers?.['content-security-policy'] || '' });
    });
    cdp.on('Network.loadingFailed', (event) => {
      const requestUrl = adRequests.get(event.requestId);
      if (!requestUrl) return;
      events.failed.push({ url: requestUrl, error: event.errorText, type: event.type });
    });
    cdp.on('Network.loadingFinished', async (event) => {
      const requestUrl = adRequests.get(event.requestId);
      if (!requestUrl) return;
      try {
        const response = await cdp.send('Network.getResponseBody', { requestId: event.requestId });
        const text = response.base64Encoded ? Buffer.from(response.body, 'base64').toString('utf8') : response.body;
        events.bodies.push({ url: requestUrl, length: text.length, head: clean(text.slice(0, 240)) });
      } catch (error) { events.bodies.push({ url: requestUrl, error: String(error).slice(0, 200) }); }
    });
    page.on('console', (message) => {
      const text = clean(message.text());
      if (/adsterra|minexus ads|failed to load resource|iframe|sandbox/i.test(text)) events.console.push(text.slice(0, 500));
    });
    page.on('pageerror', (error) => events.pageErrors.push(clean(String(error)).slice(0, 500)));
    await cdp.send('Network.enable');
    let navigation = 'ok';
    try { await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }); }
    catch (error) { navigation = clean(String(error)).slice(0, 500); }
    await sleep(12000);
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => window.scrollBy(0, window.innerHeight)).catch(() => {});
      await sleep(1800);
    }
    await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
    await sleep(1500);
    const main = await page.evaluate(() => {
      const selector = '[data-mx-ad-controller], .ad-banner-slot, .ad-slot-adsterra, .ad-banner-slot-728x90, .ad-banner-slot-300x250';
      const slots = [...new Set(document.querySelectorAll(selector))].map((el) => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return { id: el.id || '', state: el.getAttribute('data-ad-state') || '', error: el.getAttribute('data-ad-error') || '', diagnostic: el.getAttribute('data-ad-diagnostic') || '', display: style.display, visibility: style.visibility, width: Math.round(rect.width), height: Math.round(rect.height), frame: el.querySelector('iframe')?.getAttribute('src') || '' };
      });
      return { url: location.href, title: document.title, slots, report: window.MinexusAdController?.slotReport?.() || [] };
    }).catch((error) => ({ evaluationError: String(error) }));
    const frames = [];
    for (const frame of page.frames()) {
      if (!isAd(frame.url())) continue;
      try {
        frames.push(await frame.evaluate(() => ({
          url: location.href,
          text: (document.body?.innerText || '').trim().slice(0, 500),
          html: (document.body?.innerHTML || '').slice(0, 700),
          elements: [...document.body.querySelectorAll('iframe,img,a,div,span')].slice(0, 20).map((el) => {
            const rect = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            return { tag: el.tagName, src: el.getAttribute('src') || el.getAttribute('href') || '', text: (el.innerText || '').trim().slice(0, 100), width: Math.round(rect.width), height: Math.round(rect.height), display: style.display, visibility: style.visibility };
          })
        })));
      } catch (error) { frames.push({ url: clean(frame.url()), evaluationError: String(error).slice(0, 200) }); }
    }
    const screenshot = `ad-probe-${name}.png`;
    await page.screenshot({ path: screenshot, fullPage: false }).catch(() => {});
    const result = { name, url, navigation, main: { ...main, slots: (main.slots || []).map((slot) => ({ ...slot, frame: clean(slot.frame) })), report: (main.report || []).map((slot) => ({ ...slot, frame: clean(slot.frame) })) }, frames: frames.map((frame) => ({ ...frame, url: clean(frame.url), html: clean(frame.html), elements: (frame.elements || []).map((el) => ({ ...el, src: clean(el.src) })) })), events };
    results.push(result);
    console.log('PROBE_RESULT ' + JSON.stringify(result));
    await page.close();
  }
  await browser.close();
  fs.writeFileSync('ad-probe-results.json', JSON.stringify(results, null, 2));
})().catch((error) => {
  fs.writeFileSync('ad-probe-results.json', JSON.stringify({ fatal: String(error), stack: String(error.stack || '') }, null, 2));
  console.error(error);
  process.exitCode = 1;
});
