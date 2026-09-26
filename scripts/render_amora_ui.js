#!/usr/bin/env node
/**
 * Render the Amora mobile UI HTML as a high-resolution PNG (4K-class).
 * Strategy:
 *  - Use a 2x device scale factor for crisp rendering.
 *  - Use a viewport that's exactly 390px wide (matches the HTML), but
 *    tall enough so the entire mobile screen fits in a single screenshot.
 *  - Screenshot the .phone element (full element, no clipping).
 *  - deviceScaleFactor=2 doubles the output pixels (e.g., 390x844 -> 780x1688),
 *    then we scale up to ~4K vertical (3840px wide target) via screenshot scaling.
 */
const { chromium } = require('playwright');
const path = require('path');

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 5, // 5x for true 4K-class crispness: 390*5=1950 wide
  });
  const page = await context.newPage();

  const htmlPath = path.resolve(__dirname, 'amora_ui.html');
  await page.goto('file://' + htmlPath, { waitUntil: 'networkidle' });
  // Wait for images to fully load
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(800);

  const phoneEl = await page.$('.phone');
  const outPath = path.resolve(__dirname, '../download/amora_crowdfunding_ui.png');

  // Element screenshot — captures full element regardless of viewport
  await phoneEl.screenshot({
    path: outPath,
    type: 'png',
    omitBackground: false,
  });

  console.log('Saved:', outPath);

  // Get the actual rendered size for verification
  const box = await phoneEl.boundingBox();
  console.log('CSS size:', Math.round(box.width), 'x', Math.round(box.height));
  console.log('Pixel size (with 5x scale):', Math.round(box.width * 5), 'x', Math.round(box.height * 5));

  await browser.close();
})();
