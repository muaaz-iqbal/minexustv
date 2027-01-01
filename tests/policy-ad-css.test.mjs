// Advertising is retired site-wide. The policy pages used to carry sized ad
// shells (970x250, banner pairs); these tests now prove the shells are gone so
// no empty "Sponsored" box can ever reserve space again.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

for (const file of ['privacy-policy.html', 'terms-of-service.html', 'disclaimer.html', 'dmca.html', 'contact.html']) {
  test(`${file}: no ad shell, no sponsored label, no ad runtime`, () => {
    const html = fs.readFileSync(file, 'utf8');
    for (const retired of ['ad-banner-slot', 'ad-slot-policy', 'data-mz-ads', 'mizanora-ads.js', 'mizanora-ads.css', 'Sponsored', 'Advertisement']) {
      assert.ok(!html.includes(retired), `${file} carries no "${retired}"`);
    }
  });
}

test('policy pages keep their real content and the shared shell', () => {
  const html = fs.readFileSync('privacy-policy.html', 'utf8');
  assert.ok(html.length > 4000, 'the policy text is still there');
  assert.ok(/<h1|<h2/.test(html), 'headings survived the cleanup');
});
