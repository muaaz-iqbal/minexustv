import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

let JSDOM = null;
try { ({ JSDOM } = await import('jsdom')); } catch { /* optional dev dependency */ }

const source = fs.readFileSync('js/affiliate.js', 'utf8');

function loadApi() {
  const ctx = { URL, console };
  ctx.globalThis = ctx;
  vm.runInNewContext(source, ctx, { filename: 'js/affiliate.js' });
  return ctx.MizanflixAffiliate;
}

const api = loadApi();

nodeTest('affiliate module is separate from the Adsterra controller', () => {
  assert.equal(typeof api.init, 'function');
  assert.equal(typeof api.render, 'function');
  assert.ok(!source.includes('bancadeltempoidea'));
  assert.ok(!source.includes('ad-frame.html'));
  assert.ok(!source.includes('<iframe'));
});

nodeTest('normalizeConfig defaults to disabled with no fabricated products', () => {
  const cfg = api.normalizeConfig(null);
  assert.equal(cfg.enabled, false);
  assert.equal(cfg.disclosure, api.DEFAULT_DISCLOSURE);
  assert.equal(cfg.products.length, 0);
  assert.deepEqual(api.normalizeConfig({ enabled: 'true', products: [{ title: 'x' }] }).products, []);
});

nodeTest('validateProduct accepts only HTTPS links on allowed store hosts', () => {
  const daraz = api.validateProduct({
    network: 'daraz',
    title: '  Budget earbuds  ',
    url: 'https://www.daraz.pk/catalog/?q=earbuds&aff_id=123'
  });
  assert.equal(daraz.network, 'daraz');
  assert.equal(daraz.title, 'Budget earbuds');

  const ali = api.validateProduct({
    network: 'aliexpress',
    title: 'Phone holder',
    url: 'https://s.aliexpress.com/abc123?aff_fcid=xyz'
  });
  assert.equal(ali.network, 'aliexpress');

  const admitad = api.validateProduct({
    network: 'aliexpress',
    title: 'Smart watch',
    url: 'https://ad.admitad.com/g/123456/'
  });
  assert.equal(admitad.network, 'aliexpress');

  assert.equal(api.validateProduct({ network: 'daraz', title: 'Fake', url: 'https://evil.example/daraz' }), null);
  assert.equal(api.validateProduct({ network: 'daraz', title: 'HTTP', url: 'http://www.daraz.pk/x' }), null);
  assert.equal(api.validateProduct({ network: 'aliexpress', title: 'Wrong store', url: 'https://www.daraz.pk/x' }), null);
  assert.equal(api.validateProduct({ network: 'daraz', title: 'JS', url: 'javascript:alert(1)' }), null);
  assert.equal(api.validateProduct({ network: 'daraz', title: '', url: 'https://www.daraz.pk/x' }), null);
});

nodeTest('normalizeConfig reads both array and Firebase push-key product maps and caps at MAX_PRODUCTS', () => {
  const cfg = api.normalizeConfig({
    enabled: true,
    disclosure: 'Paid links',
    products: {
      '-A': { network: 'daraz', title: 'One', url: 'https://www.daraz.pk/1' },
      '-B': { network: 'aliexpress', title: 'Two', url: 'https://s.aliexpress.com/2' },
      '-C': { network: 'mizanora', title: 'Bad host', url: 'https://evil.example/3' }
    }
  });
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.disclosure, 'Paid links');
  assert.equal(cfg.products.length, 2);

  const many = Array.from({ length: 40 }, (_, i) => ({
    network: 'daraz', title: 'Deal ' + i, url: 'https://www.daraz.pk/' + i
  }));
  assert.equal(api.normalizeConfig({ enabled: true, products: many }).products.length, api.MAX_PRODUCTS);
});

const renderTest = JSDOM ? nodeTest : (name) => nodeTest(name, (t) => t.skip('jsdom unavailable — run: npm ci'));
renderTest('render emits sponsored, nofollow, noopener links with disclosure and escapes text', (t) => {
  const dom = new JSDOM('<!doctype html><body><div id="affiliateGrid"></div></body>', {
    url: 'https://minexustvs.web.app/deals'
  });
  const { window } = dom;
  t.after(() => window.close());
  const container = window.document.getElementById('affiliateGrid');
  api.render(container, {
    enabled: true,
    products: [{
      network: 'daraz',
      title: '<img src=x onerror=alert(1)>',
      url: 'https://www.daraz.pk/item?aff_id=abc',
      badge: 'Hot deal'
    }]
  });
  const link = container.querySelector('a.mx-aff-link');
  assert.ok(link);
  assert.equal(link.target, '_blank');
  assert.equal(link.rel, 'sponsored nofollow noopener noreferrer');
  assert.equal(link.getAttribute('data-affiliate-network'), null);
  assert.equal(container.querySelector('.mx-aff-card').getAttribute('data-affiliate-network'), 'daraz');
  assert.equal(link.querySelector('h3').textContent, '<img src=x onerror=alert(1)>');
  assert.equal(link.querySelector('img'), null);
  assert.ok(container.querySelector('.mx-aff-disclosure').textContent.includes('affiliate'));
});

renderTest('render shows empty state when disabled or no products', (t) => {
  const dom = new JSDOM('<!doctype html><body><div id="affiliateGrid"></div></body>', {
    url: 'https://minexustvs.web.app/deals'
  });
  const { window } = dom;
  t.after(() => window.close());
  const container = window.document.getElementById('affiliateGrid');
  api.render(container, { enabled: false, products: [{ network: 'daraz', title: 'Hidden', url: 'https://www.daraz.pk/x' }] });
  assert.equal(container.querySelector('a'), null);
  assert.equal(container.getAttribute('data-affiliate-state'), 'empty');
  assert.ok(container.querySelector('.mx-aff-empty'));
});

nodeTest('deals route, build list, admin manager and site links are wired', () => {
  const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  const firebase = JSON.parse(fs.readFileSync('firebase.json', 'utf8'));
  const build = fs.readFileSync('scripts/build-firebase.mjs', 'utf8');
  const admin = fs.readFileSync('admin.html', 'utf8');
  const deals = fs.readFileSync('deals.html', 'utf8');
  const index = fs.readFileSync('index.html', 'utf8');

  assert.ok(vercel.rewrites.some(r => r.source === '/deals' && r.destination === '/deals.html'));
  assert.ok(firebase.hosting.rewrites.some(r => r.source === '/deals' && r.destination === '/deals.html'));
  assert.ok(build.includes("'deals.html'"));
  assert.ok(admin.includes("db.ref('app_config/affiliate/products').push(product)"));
  assert.ok(admin.includes('_affiliateUrlAllowed'));
  assert.ok(admin.includes('id="affiliateProductForm"'));
  assert.ok(deals.includes('/js/affiliate.js') && deals.includes('Affiliate disclosure'));
  assert.ok(index.includes('href="/deals"'));
});
