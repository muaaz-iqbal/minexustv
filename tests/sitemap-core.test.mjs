// Offline core sitemap generation (api/sitemap.js -> buildCoreSitemapXmls).
// Regression guard for the web.app failure: the Firebase build MUST always
// produce valid sitemap files even with zero network access, so that
// minexustvs.web.app never deploys without fetchable sitemaps again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildCoreSitemapXmls } from '../api/sitemap.js';

const SITE = 'https://minexustvs.web.app';
const xmls = buildCoreSitemapXmls(SITE, '2026-12-24');

test('core sitemaps: all five families are valid XML', () => {
  for (const key of ['full', 'index', 'blog', 'movies', 'actors']) {
    const xml = xmls[key];
    assert.equal(typeof xml, 'string', `${key} missing`);
    assert.ok(xml.includes('<loc>'), `${key} has no <loc>`);
    assert.ok(
      xml.includes('<urlset') || xml.includes('<sitemapindex'),
      `${key} is neither urlset nor sitemapindex`
    );
  }
});

test('core index references all four child sitemaps on the given host', () => {
  for (const child of ['sitemap.xml', 'sitemap-movies.xml', 'sitemap-actors.xml', 'sitemap-blog.xml']) {
    assert.ok(xmls.index.includes(`${SITE}/${child}`), `index missing ${child}`);
  }
});

test('core full sitemap contains legal + new blog routes', () => {
  for (const route of [
    '/privacy-policy', '/terms-of-service', '/contact', '/disclaimer', '/dmca',
    '/about', '/blog', '/blog/muaaz-iqbal-full-profile',
    '/blog/mizanora-org-ecosystem-guide', '/blog/muaaz-iqbal'
  ]) {
    assert.ok(xmls.full.includes(`${SITE}${route}`), `full sitemap missing ${route}`);
  }
});

test('core blog sitemap only contains /blog routes', () => {
  assert.ok(xmls.blog.includes(`${SITE}/blog`));
  assert.ok(!xmls.blog.includes(`${SITE}/privacy-policy`));
  assert.ok(!xmls.blog.includes(`${SITE}/about<`));
});

test('repo robots.txt declares sitemaps for BOTH production domains', () => {
  const robots = fs.readFileSync(new URL('../robots.txt', import.meta.url), 'utf8');
  for (const host of ['https://minexustvs.web.app', 'https://minexustv.vercel.app']) {
    for (const file of ['sitemap.xml', 'sitemap-index.xml', 'sitemap-movies.xml', 'sitemap-actors.xml', 'sitemap-blog.xml']) {
      assert.ok(robots.includes(`${host}/${file}`), `robots.txt missing ${host}/${file}`);
    }
  }
});

test('firebase build generates local sitemaps before any live overlay', () => {
  const buildSrc = fs.readFileSync(new URL('../scripts/build-firebase.mjs', import.meta.url), 'utf8');
  assert.ok(buildSrc.includes('buildCoreSitemapXmls'), 'build must import the core generator');
  const localIdx = buildSrc.indexOf('Generated local');
  const liveIdx = buildSrc.indexOf('Synced live');
  assert.ok(localIdx > -1 && liveIdx > -1, 'build must write local files then optionally overlay live ones');
  assert.ok(localIdx < liveIdx, 'local generation must happen before the live overlay');
});
