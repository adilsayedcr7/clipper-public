import fs from 'node:fs';
import path from 'node:path';
import { BasePublisher } from './base.mjs';
import { connectPage, isChromeRunning, launchChrome, getProfileDir } from '../browser/chrome.mjs';

// English-only button labels. Update here if Instagram changes its wording.
const LABELS = {
  next: 'Next',
  share: 'Share',
  notices: ['OK', 'Got it']
};

const UPLOAD_WAIT_SECONDS = 60;
const STEP_WAIT_SECONDS = 20;
const SHARE_WAIT_SECONDS = 30;
const MAX_NEXT_CLICKS = 4;

const L = JSON.stringify(LABELS);

// Clicks only an exact-text OK / Got it button inside a dialog; nothing else in a dialog.
const DISMISS_NOTICE_SCRIPT = `(() => {
  // dismissNotice
  const labels = ${L};
  for (const dlg of document.querySelectorAll('[role="dialog"]')) {
    const btn = Array.from(dlg.querySelectorAll('button, div[role="button"]'))
      .find(el => labels.notices.includes(el.innerText?.trim()));
    if (btn) { btn.click(); return true; }
  }
  return false;
})()`;

const HAS_NEXT_SCRIPT = `(() => {
  // hasNext
  const labels = ${L};
  return Array.from(document.querySelectorAll('div[role="button"], button'))
    .some(el => el.innerText?.trim() === labels.next);
})()`;

const CLICK_NEXT_SCRIPT = `(() => {
  // clickNext
  const labels = ${L};
  const nextBtn = Array.from(document.querySelectorAll('div[role="button"], button'))
    .find(el => el.innerText?.trim() === labels.next);
  if (nextBtn) { nextBtn.click(); return true; }
  return false;
})()`;

const HAS_CAPTION_SCRIPT = `(() => {
  // hasCaption
  return !!(document.querySelector('div[aria-label="Write a caption..."]') ||
    document.querySelector('div[role="dialog"] div[role="textbox"]'));
})()`;

const CLICK_SHARE_SCRIPT = `(() => {
  // clickShare
  const labels = ${L};
  for (const dlg of document.querySelectorAll('[role="dialog"]')) {
    const btn = Array.from(dlg.querySelectorAll('div[role="button"], button')).find(el =>
      el.innerText?.trim() === labels.share &&
      !el.disabled && el.getAttribute('aria-disabled') !== 'true');
    if (btn) { btn.click(); return true; }
  }
  return false;
})()`;

export class InstagramBrowserPublisher extends BasePublisher {
  constructor(options = {}) {
    super('instagram-browser');
    this.port = options.port || 9222;
    this.headless = options.headless !== undefined ? options.headless : true;
    this.dryRun = !!options.dryRun;
    // Test seams: default to the real Chrome helpers and real timers.
    this.chrome = options.chrome || { isChromeRunning, launchChrome, connectPage, getProfileDir };
    this.sleep = options.sleep || (ms => new Promise(r => setTimeout(r, ms)));
  }

  /**
   * Automates publishing a video Reel directly to Instagram via Chrome session.
   * @param {Object} post Database post joined with clip metadata
   */
  async publish(post) {
    if (this.dryRun || post.dryRun) {
      const mockShortcode = Math.random().toString(36).slice(2, 11);
      return {
        ok: true,
        media_id: `ig_browser_${mockShortcode}`,
        live_url: `https://www.instagram.com/reel/${mockShortcode}/`
      };
    }

    // 1. Locate video file on disk
    if (!post.folder_path || !fs.existsSync(post.folder_path)) {
      throw new Error(`Clip folder path does not exist: ${post.folder_path}`);
    }

    const videoCandidates = [
      path.join(post.folder_path, 'reel-9x16.mp4'),
      path.join(post.folder_path, 'reel.mp4'),
      path.join(post.folder_path, 'source.mp4')
    ];

    let videoPath = null;
    for (const cand of videoCandidates) {
      if (fs.existsSync(cand)) {
        videoPath = cand;
        break;
      }
    }

    if (!videoPath) {
      throw new Error(`No valid reel video found in ${post.folder_path}`);
    }

    // 2. Prepare caption
    let captionText = post.caption || post.title || '';
    if (post.hashtags && !captionText.includes(post.hashtags)) {
      captionText += `\n\n${post.hashtags}`;
    }

    // 3. Ensure Chrome is running with the persistent profile
    const running = await this.chrome.isChromeRunning(this.port);
    if (!running) {
      await this.chrome.launchChrome({
        port: this.port,
        headless: this.headless,
        userDataDir: this.chrome.getProfileDir(),
        url: 'https://www.instagram.com/'
      });
    }

    // 4. Connect CDP to tab
    const page = await this.chrome.connectPage({
      port: this.port,
      targetUrl: 'instagram.com'
    });

    try {
      await page.navigate('https://www.instagram.com/');

      // Check if logged in
      const isLoggedOut = await page.evaluate(`(() => {
        return !!document.querySelector('input[name="username"]') ||
          window.location.pathname.includes('/accounts/login') ||
          document.body.innerText.includes('Log In');
      })()`);

      if (isLoggedOut) {
        throw new Error(
          'Instagram is not logged in. Open "Launch Chrome Session" in Distro to log in once, then retry.'
        );
      }

      // Click "Create" (+) navigation button
      const openedModal = await page.evaluate(`(() => {
        const createBtn = document.querySelector('svg[aria-label="New post"], svg[aria-label="Create"]')?.closest('a, button, div[role="button"]') ||
          Array.from(document.querySelectorAll('a, button, div[role="button"]')).find(el => el.innerText?.trim() === 'Create');
        if (createBtn) {
          createBtn.click();
          return true;
        }
        return false;
      })()`);

      if (!openedModal) {
        throw new Error('Could not find the Create button on Instagram navigation bar');
      }

      // Wait for file input element in modal
      await page.waitForSelector('input[type="file"]', 10000);

      // Ingest local video file directly via CDP DOM domain
      await page.setFileInput('input[type="file"]', videoPath);

      // Wait (up to 60 s) for the Next button, dismissing known notice dialogs on the way.
      let nextReady = false;
      for (let i = 0; i < UPLOAD_WAIT_SECONDS && !nextReady; i++) {
        await this.sleep(1000);
        await page.evaluate(DISMISS_NOTICE_SCRIPT);
        nextReady = (await page.evaluate(HAS_NEXT_SCRIPT)) === true;
      }
      if (!nextReady) {
        throw new Error(`Instagram: Next button not found after upload (waited ${UPLOAD_WAIT_SECONDS} s)`);
      }

      // Handle crop / ratio step (Select 9:16)
      await page.evaluate(`(() => {
        // cropStep
        const cropBtn = document.querySelector('svg[aria-label="Select crop"]')?.closest('button, div[role="button"]');
        if (cropBtn) {
          cropBtn.click();
          setTimeout(() => {
            const ratio916 = Array.from(document.querySelectorAll('button, div[role="button"]')).find(el => el.innerText?.includes('9:16'));
            if (ratio916) ratio916.click();
          }, 300);
        }
      })()`);
      await this.sleep(1000);

      // Click Next until the caption editor shows (at most 4 clicks, up to 20 s to find Next each time).
      let captionShown = (await page.evaluate(HAS_CAPTION_SCRIPT)) === true;
      for (let clicks = 1; !captionShown && clicks <= MAX_NEXT_CLICKS; clicks++) {
        let clicked = false;
        for (let w = 0; w < STEP_WAIT_SECONDS && !clicked; w++) {
          await page.evaluate(DISMISS_NOTICE_SCRIPT);
          clicked = (await page.evaluate(CLICK_NEXT_SCRIPT)) === true;
          if (!clicked) await this.sleep(1000);
        }
        if (!clicked) {
          throw new Error(`Instagram: Next button not found on step ${clicks} (waited ${STEP_WAIT_SECONDS} s)`);
        }
        await this.sleep(2000);
        captionShown = (await page.evaluate(HAS_CAPTION_SCRIPT)) === true;
      }
      if (!captionShown) {
        throw new Error('Instagram: caption step not reached');
      }

      // Insert caption (must succeed, or nothing is shared)
      const captionOk = await page.evaluate(`((caption) => {
        // insertCaption
        const editor = document.querySelector('div[aria-label="Write a caption..."]') ||
          document.querySelector('div[role="dialog"] div[role="textbox"]');
        if (!editor) return false;
        editor.focus();
        document.execCommand('insertText', false, caption);
        return true;
      })(${JSON.stringify(captionText)})`);
      if (captionOk !== true) {
        throw new Error('Instagram: could not insert the caption (caption box not found)');
      }

      await this.sleep(1000);

      // Click "Share": wait up to 30 s for an enabled button inside the dialog
      let clickedShare = false;
      for (let i = 0; i < SHARE_WAIT_SECONDS && !clickedShare; i++) {
        clickedShare = (await page.evaluate(CLICK_SHARE_SCRIPT)) === true;
        if (!clickedShare) await this.sleep(1000);
      }
      if (!clickedShare) {
        throw new Error('Could not find the "Share" button to finalize Instagram post');
      }

      // From here on nothing may throw: Share was clicked, so a retry could post twice.
      // The confirmation wait (up to 90 s for encoding) is only informative.
      await page.waitForFunction(`() => {
        const text = document.body.innerText || '';
        return text.includes('Your reel has been shared') ||
               text.includes('Your post has been shared') ||
               text.includes('Reel shared');
      }`, 90000, 2000).catch(() => null);

      // Do not invent a link or id. The scheduler records a result without live_url as
      // "May have been published" and never retries.
      return { ok: true };
    } finally {
      await page.close().catch(() => {});
    }
  }
}
