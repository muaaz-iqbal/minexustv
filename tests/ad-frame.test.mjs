import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

let JSDOM = null;
try { ({ JSDOM } = await import('jsdom')); } catch { /* optional dev dependency */ }
const test = JSDOM ? nodeTest : (name) => nodeTest(name, (t) => t.skip('jsdom unavailable — run: npm ci'));
const html = fs.readFileSync('ad-frame.html', 'utf8');
const KEY = '0a6d2096c22915f0f992169cd34920ea';

function frameDom(t, query = `key=${KEY}&unit=mx-ad-test&token=test-token&width=468&height=60`) {
  const messages = [];
  const dom = new JSDOM(html, {
    url: `https://minexustvs.web.app/ad-frame.html?${query}`,
    runScripts: 'dangerously',
    beforeParse(window) {
      window.parent = { postMessage: (message) => messages.push(message) };
    }
  });
  t.after(() => dom.window.close());
  return { dom, window: dom.window, messages };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 30));

test('frame declares the current Adsterra atOptions contract and parser-order provider URL', (t) => {
  const { window } = frameDom(t);
  assert.equal(window.atOptions.key, KEY);
  assert.equal(Object.getOwnPropertyDescriptor(window, 'atOptions').configurable, true, 'provider can delete and recreate atOptions');
  assert.equal(window.atOptions.format, 'iframe');
  assert.equal(window.atOptions.width, 468);
  assert.equal(window.atOptions.height, 60);
  const provider = [...window.document.scripts].find((script) => script.src.includes('bancadeltempoidea.org'));
  assert.ok(provider);
  assert.equal(provider.src, `https://bancadeltempoidea.org/22/${KEY}`);
  assert.equal(provider.getAttribute('data-cfasync'), 'false');
  assert.ok(html.includes('document.write('), 'provider remains parser-inserted for iframe-sync loaders');
  assert.ok(!html.includes('appendChild(provider)'), 'no post-load dynamic provider append');
});

test('a loaded nested creative sends a correlated v2 confirmation', async (t) => {
  const { window, messages } = frameDom(t);
  await tick();
  const creative = window.document.createElement('iframe');
  creative.src = 'https://creative.test/banner';
  window.document.body.appendChild(creative);
  creative.dispatchEvent(new window.Event('load'));
  await tick();
  const filled = messages.filter((message) => message.type === 'filled');
  assert.equal(filled.length, 1);
  assert.equal(filled[0].source, 'mizanflix-adsterra-v2');
  assert.equal(filled[0].unitId, 'mx-ad-test');
  assert.equal(filled[0].token, 'test-token');
  assert.equal(filled[0].confirmed, true);
});

test('placeholder wrappers do not confirm, but a late real iframe does', async (t) => {
  const { window, messages } = frameDom(t);
  await tick();
  const placeholder = window.document.createElement('div');
  placeholder.textContent = 'Advertisement';
  window.document.body.appendChild(placeholder);
  window.__mxAdsterraNotify();
  assert.equal(messages.filter((message) => message.type === 'filled').length, 0);
  const creative = window.document.createElement('iframe');
  creative.src = 'https://creative.test/late-banner';
  window.document.body.appendChild(creative);
  creative.dispatchEvent(new window.Event('load'));
  await tick();
  assert.equal(messages.filter((message) => message.type === 'filled').length, 1);
});

test('provider error text is not mistaken for a visible creative', async (t) => {
  const { window, messages } = frameDom(t);
  await tick();
  const error = window.document.createElement('div');
  error.textContent = 'Invalid publisher key';
  window.document.body.appendChild(error);
  window.__mxAdsterraNotify();
  assert.equal(messages.filter((message) => message.type === 'filled').length, 0);
  const link = window.document.createElement('a');
  link.href = 'https://advertiser.test/landing';
  link.textContent = 'Visit the offer';
  window.document.body.appendChild(link);
  window.__mxAdsterraNotify();
  assert.equal(messages.filter((message) => message.type === 'filled').length, 1);
});

test('a legitimate text-only banner confirms instead of timing out and disappearing', async (t) => {
  const { window, messages } = frameDom(t);
  await tick();
  const creative = window.document.createElement('div');
  creative.textContent = 'Special offer today';
  window.document.body.appendChild(creative);
  window.__mxAdsterraNotify();
  const filled = messages.filter((message) => message.type === 'filled');
  assert.equal(filled.length, 1);
  assert.equal(filled[0].unitId, 'mx-ad-test');
  assert.equal(filled[0].token, 'test-token');
});

test('srcdoc placeholders do not confirm, while loaded media does', async (t) => {
  const { window, messages } = frameDom(t);
  await tick();
  const placeholderFrame = window.document.createElement('iframe');
  placeholderFrame.srcdoc = '<p>Advertisement</p>';
  window.document.body.appendChild(placeholderFrame);
  placeholderFrame.dispatchEvent(new window.Event('load'));
  await tick();
  assert.equal(messages.filter((message) => message.type === 'filled').length, 0);
  const creativeFrame = window.document.createElement('iframe');
  creativeFrame.srcdoc = '<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" alt="offer">';
  window.document.body.appendChild(creativeFrame);
  creativeFrame.dispatchEvent(new window.Event('load'));
  await tick();
  assert.equal(messages.filter((message) => message.type === 'filled').length, 1);
});

test('invalid keys never inject a provider script', (t) => {
  const { window } = frameDom(t, 'key=bad%20key&unit=mx-ad-test&token=test-token');
  assert.equal(window.atOptions, undefined);
  assert.equal([...window.document.scripts].some((script) => script.src.includes('bancadeltempoidea.org')), false);
});
