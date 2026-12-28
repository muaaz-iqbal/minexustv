const fs = require('node:fs');
const puppeteer = require('puppeteer-core');
const candidates = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
const executablePath = candidates.find((p) => fs.existsSync(p));
if (!executablePath) throw new Error('No Chrome executable found');
const KEY = 'b31223d548aa6672f72c2733179792f6';
const ORIGIN = 'https://minexustvs.web.app';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clean = (value) => String(value || '')
  .replace(/(bancadeltempoidea\.org\/22\/)[^/?&\s]+/gi, '$1[redacted]')
  .replace(/([?&](?:key|token)=)[^&\s]+/gi, '$1[redacted]');
(async () => {
  const browser = await puppeteer.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1000, height: 700 });
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    if (request.url().includes('/js/ad-controller.js')) request.abort();
    else request.continue();
  });
  const cdp = await page.createCDPSession();
  const requests = new Map();
  const events = [];
  await cdp.send('Network.enable');
  cdp.on('Network.requestWillBeSent', (event) => {
    if (!/bancadeltempoidea\.org|profitableratecpmnetwork\.com|highrevenueformat\.com|revenuecpmgate\.com/i.test(event.request.url)) return;
    requests.set(event.requestId, event.request.url);
    events.push({ kind: 'request', id: event.requestId, url: clean(event.request.url), headers: event.request.headers || {} });
  });
  cdp.on('Network.requestWillBeSentExtraInfo', (event) => {
    const url = requests.get(event.requestId);
    if (url) events.push({ kind: 'headers', id: event.requestId, url: clean(url), headers: event.headers || {} });
  });
  cdp.on('Network.responseReceived', (event) => {
    if (!/bancadeltempoidea\.org|profitableratecpmnetwork\.com|highrevenueformat\.com|revenuecpmgate\.com/i.test(event.response.url)) return;
    requests.set(event.requestId, event.response.url);
    events.push({ kind: 'response', id: event.requestId, url: clean(event.response.url), status: event.response.status, headers: event.response.headers || {} });
  });
  cdp.on('Network.loadingFinished', async (event) => {
    const url = requests.get(event.requestId);
    if (!url) return;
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
    await page.goto(ORIGIN + '/privacy-policy.html?addebug=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
    const options = { key: KEY, format: 'iframe', height: 50, width: 320, params: {} };
    const html = '<!doctype html><html><head><meta name="referrer" content="no-referrer-when-downgrade"></head><body>' +
      '<div id="ad-host" style="width:320px;height:50px"></div>' +
      '<script>window.atOptions=' + JSON.stringify(options) + ';</script>' +
      '<script src="https://bancadeltempoidea.org/22/' + KEY + '" data-cfasync="false"></script>' +
      '</body></html>';
    await page.setContent(html, { waitUntil: 'domcontentloaded' });
  } catch (error) { navigation = clean(String(error)).slice(0, 500); }
  await sleep(12000);
  const dom = await page.evaluate(() => ({
    url: location.href,
    text: (document.body?.innerText || '').trim().slice(0, 1000),
    html: (document.body?.innerHTML || '').slice(0, 2000),
    elements: [...document.querySelectorAll('iframe,img,a,div,span')].map((el) => {
      const rect = el.getBoundingClientRect();
      return { tag: el.tagName, src: el.getAttribute('src') || el.getAttribute('href') || '', text: (el.innerText || '').trim().slice(0, 150), width: Math.round(rect.width), height: Math.round(rect.height), display: getComputedStyle(el).display, visibility: getComputedStyle(el).visibility };
    })
  })).catch((error) => ({ error: String(error).slice(0, 300) }));
  await page.screenshot({ path: 'ad-direct-probe.png' }).catch(() => {});
  const result = { name: 'direct-main-document', origin: ORIGIN, navigation, events, dom };
  fs.writeFileSync('ad-probe-results.json', JSON.stringify(result, null, 2));
  console.log('DIRECT_RESULT ' + JSON.stringify({ navigation, statuses: events.filter((e) => e.kind === 'response').map((e) => e.status), bodies: events.filter((e) => e.kind === 'body').map((e) => e.length), dom }));
  await browser.close();
})().catch((error) => {
  fs.writeFileSync('ad-probe-results.json', JSON.stringify({ fatal: String(error), stack: String(error.stack || '') }, null, 2));
  console.error(error);
  process.exitCode = 1;
});
