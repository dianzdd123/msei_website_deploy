#!/usr/bin/env node
/**
 * Render the actual client-side SPA, follow navigation, and fail on blank
 * pages, duplicate Vue roots, obsolete layouts or broken script/data assets.
 * Run against a local HTTP server containing the public deployment snapshot.
 */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const base = process.env.MSEI_SMOKE_ORIGIN || 'http://127.0.0.1:8765';
const outDir = 'artifacts/browser-smoke';
await mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
async function checkPeopleCover() {
  const profileLinks = page.locator('a[href*="linkedin.com"], a[href*="scholar.google"], a[href*="twitter.com"]');
  assert.equal(await profileLinks.count(), 0, 'The People directory should omit social profiles');
  const profiles = page.locator('#phd article');
  assert.equal(await profiles.count(), 6);
  assert.equal(await profiles.locator('img').count(), 0);
  for (const profile of await profiles.all()) {
    assert.ok(await profile.locator('li').count() > 0, 'Each researcher should have research keywords');
  }
  assert.equal(await page.locator('#mres .lp-roster-names > li').count(), 72);
  const entries = page.locator('#leadership .lp-person, #phd article, #visitors .lp-person, #mres .lp-roster-names > li, #urop article, #alumni .lp-person');
  assert.equal(await entries.locator('.lp-member-publications').count(), await entries.count());
  for (const profile of await profiles.all()) {
    assert.ok(await profile.locator('.lp-publication-list a').count() > 0, 'Each doctoral profile should list accepted work');
  }
  const paperLinks = await page.locator('.lp-member-publications a').evaluateAll(links => links.map(link => link.href));
  assert.ok(paperLinks.length > 0 && paperLinks.every(url =>
    url.startsWith('https://') && !/arxiv\.org|10\.48550\/arxiv/i.test(url)
  ), 'Papers should link to the published or accepted venue record');
  const wang = page.locator('#person-yongchen-wang');
  await wang.locator('summary').click();
  assert.ok(await wang.getByText('Selected publications', {exact:true}).isVisible());
  assert.equal(await wang.locator('a[href*="11776345"]').count(), 1);
  await wang.locator('summary').click();
  assert.deepEqual(await page.locator('#urop article h3').allTextContents(), ['S. Ben Haj Hammouda', 'J. Kwok']);
  assert.equal(await page.locator('#person-qiming-liu h3').innerText(), 'Q. Liu');
  assert.equal(await page.locator('#person-qiming-liu img, #person-ziyuan-dong img, #person-qingzheng-cong img').count(), 0);
  assert.equal(await page.getByText(/\binterns?\b/i).count(), 0);
  const cover = page.locator('.lp-unified > .lp-team-hero');
  await cover.getByRole('heading', { name: 'The research team.', exact: true }).waitFor();
  assert.match(await cover.locator('.lp-lede').innerText(), /Multi-Scale Embodied Intelligence Lab/);
  for (const label of ['Research', 'Opportunities']) {
    const action = cover.getByRole('link', { name: label, exact: true });
    assert.equal(await action.getAttribute('href'), '/msei_website/' + label.toLowerCase());
  }
  const images = cover.getByRole('img', { name: /D\. Zhang/ });
  assert.equal(await images.count(), 2, 'Both cartoons should feature Dandan Zhang');
  await images.evaluateAll(elements => Promise.all(elements.map(image => image.decode())));
  assert.equal(await cover.getByText('AI-generated illustrations', { exact: true }).count(), 0);
  const coverBox = await cover.boundingBox();
  const profileBox = await page.locator('.lp-person').first().boundingBox();
  assert.ok(coverBox && profileBox && profileBox.y >= coverBox.y + coverBox.height,
    'The team profiles should follow the illustrated introduction');
}
const pageErrors = [];
const missing = [];
page.on('pageerror', error => pageErrors.push(error.message));
page.on('response', response => {
  if (response.status() >= 400 && /\.(?:js|css|json)(?:\?|$)/.test(response.url())) {
    missing.push(response.status() + ': ' + response.url());
  }
});
const routes = [
  { slug: '', title: /Multi-Scale Embodied Intelligence Lab/i, selector: '.lp-hero' },
  { slug: 'people/', title: /research team/i, selector: '.lp-person', count: 3, content: 'W. Fan' },
  { slug: 'team/', title: /research team/i, selector: '.lp-person', count: 3 },
  { slug: 'research/', title: /Experiments in dexterous manipulation/i, selector: '.lp-theme', count: 4 },
  { slug: 'research/microrobotics/', title: /microrobotics/i, selector: '.lp-research-work', count: 3 },
  { slug: 'research/dexterous-manipulation/', title: /Dexterous robotic manipulation/i, selector: '.lp-research-work', count: 3 },
  { slug: 'research/medical-robotics/', title: /medical robotics/i, selector: '.lp-research-work', count: 1 },
  { slug: 'research/scientific-instrumentation/', title: /scientific/i, selector: '.lp-research-work', count: 1 },
  { slug: 'projects/', title: /Research outcomes across scales/i, selector: '.lp-project', count: 12 },
  { slug: 'capabilities/', title: /Physical platforms/i, selector: '.lp-platform', count: 3 },
  { slug: 'impact/', title: /physical interaction/i, selector: '.lp-section', count: 3 },
  { slug: 'outputs/', title: /Evidence, publications/i, selector: '.lp-card', count: 3 },
  { slug: 'publications/', title: /Research outputs and evidence/i, selector: '.lp-pub', count: 30 },
  { slug: 'opportunities/', title: /Join the research/i, selector: '.lp-card', count: 3 },
  { slug: 'opportunities/phd/', title: /original research contribution/i, selector: '.lp-section', count: 4 },
  { slug: 'opportunities/mres/', title: /Build research skills/i, selector: '.lp-section', count: 4 },
  { slug: 'group-photo/', title: /Lab life/i, selector: '.lp-gallery-album', count: 2 },
  { slug: 'services/', title: /physical interaction/i, selector: '.lp-section', count: 3 },
  { slug: 'talks/', title: /talks/i, selector: '.lp-referral-head' },
  { slug: 'teaching/', title: /teaching/i, selector: '.lp-referral-head' },
  { slug: 'contact/', title: /research conversation/i, selector: '.lp-card', count: 4 }
];
let failures = 0;
for (const test of routes) {
  const label = test.slug || 'home';
  const url = base + '/msei_website/' + test.slug;
  const at = pageErrors.length, missingAt = missing.length;
  try {
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    assert.equal(response?.status(), 200, 'Direct URL should return HTTP 200');
    await page.locator('#app .global-main-content > .lp-site').waitFor({ timeout: 20000 });
    await page.locator('.lp-site h1').waitFor({ timeout: 20000 });
    const title = await page.locator('.lp-site h1').first().innerText();
    assert.match(title, test.title, 'Correct title should appear');
    await page.locator(test.selector).first().waitFor({ timeout: 12000 });
    if (test.count) {
      const count = await page.locator(test.selector).count();
      assert.ok(count >= test.count, test.selector + ' needs ' + test.count + ' items, found ' + count);
    }
    if (test.content) assert.ok((await page.locator('.lp-site').innerText()).includes(test.content), 'Expected real research team content');
    if (test.slug === 'research/') {
      const figures = page.locator('#directions figure img');
      assert.equal(await figures.count(), 3);
      for (const figure of await figures.all()) {
        await figure.scrollIntoViewIfNeeded();
        await figure.evaluate(image => image.decode());
      }
    }
    if (test.slug === 'people/' || test.slug === 'team/') await checkPeopleCover();
    assert.equal(await page.locator('#app .global-main-content > .lp-site').count(), 1, 'Exactly one unified page root');
    assert.equal(await page.locator('.lp-main-navbar').count(), 1, 'Exactly one main navigation bar');
    assert.equal(await page.locator('.rd-home, .tm-page, .rd-research').count(), 0, 'No legacy page layout roots');
    assert.deepEqual(pageErrors.slice(at), [], 'No uncaught browser JS errors');
    assert.deepEqual(missing.slice(missingAt), [], 'No missing JS/CSS/JSON assets');
    console.log('PASS', label, ':', title);
  } catch (error) {
    failures++;
    console.error('FAIL', label, ':', error.message);
    await page.screenshot({ path: outDir + '/' + label.replaceAll('/', '-') + '.png', fullPage: true }).catch(() => {});
    console.error('Page JS errors:', pageErrors.slice(at));
    console.error('Missing assets:', missing.slice(missingAt));
  }
}
// Cross-page transition: navigation must change the page without remounting a legacy application.
try {
  await page.goto(base + '/msei_website/opportunities/', { waitUntil: 'domcontentloaded' });
  await page.locator('nav.lp-main-navbar a.navbar-link[href="/msei_website/people"]').first().click();
  await page.locator('.lp-person').first().waitFor({ timeout: 20000 });
  await checkPeopleCover();
  await page.locator('nav.lp-main-navbar a.navbar-link[href="/msei_website/research"]').first().click();
  await page.locator('.lp-theme').first().waitFor({ timeout: 20000 });
  assert.match(await page.locator('.lp-site h1').first().innerText(), /Experiments in dexterous manipulation/i);
  assert.equal(await page.locator('.lp-main-navbar').count(), 1);
  console.log('PASS Opportunities → People → Research navigation');
} catch (error) {
  failures++;
  console.error('FAIL Opportunities → People → Research navigation:', error.message);
  await page.screenshot({ path: outDir + '/navigation.png', fullPage: true }).catch(() => {});
}
// Mobile check for the reported blank People route and navigation drawer.
try {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + '/msei_website/people/', { waitUntil: 'domcontentloaded' });
  await page.locator('.lp-person').first().waitFor({ timeout: 20000 });
  await checkPeopleCover();
  const menu=page.locator('button.hamburger-btn').first();
  await menu.click();
  assert.equal(await menu.getAttribute('aria-expanded'), 'true');
  await page.locator('#mobile-navigation .mobile-nav-link').first().waitFor();
  console.log('PASS Mobile People page and navigation');
} catch (error) {
  failures++;
  console.error('FAIL mobile behavior:', error.message);
  await page.screenshot({ path: outDir + '/mobile.png', fullPage: true }).catch(() => {});
}
await browser.close();
console.log('Browser smoke:', failures ? failures + ' failure(s)' : 'all checks passed');
process.exit(failures ? 1 : 0);
