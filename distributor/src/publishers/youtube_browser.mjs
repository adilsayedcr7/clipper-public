import fs from 'node:fs';
import path from 'node:path';
import { BasePublisher } from './base.mjs';
import { connectPage, isChromeRunning, launchChrome, getProfileDir } from '../browser/chrome.mjs';

/**
 * Automates publishing a YouTube Short directly to YouTube Studio via persistent Chrome session.
 * Zero Google API quota consumption (bypasses the 10,000 units/day Data API limit).
 */
const MAX_NEXT_CLICKS = 5;

// Shared in-page helper that also looks inside shadow roots.
const QUERY_DEEP = `function queryDeep(sel, root = document) {
          const direct = root.querySelector(sel);
          if (direct) return direct;
          for (const el of root.querySelectorAll('*')) {
            if (el.shadowRoot) {
              const found = queryDeep(sel, el.shadowRoot);
              if (found) return found;
            }
          }
          return null;
        }`;

export class YouTubeBrowserPublisher extends BasePublisher {
  constructor(options = {}) {
    super('youtube-browser');
    this.port = options.port || 9222;
    this.headless = options.headless !== undefined ? options.headless : true;
    this.dryRun = !!options.dryRun;
    // Test seams: default to the real Chrome helpers and real timers.
    this.chrome = options.chrome || { isChromeRunning, launchChrome, connectPage, getProfileDir };
    this.sleep = options.sleep || (ms => new Promise(r => setTimeout(r, ms)));
  }

  /**
   * Automates uploading and publishing a video Short to YouTube Studio.
   * @param {Object} post Database post joined with clip metadata
   */
  async publish(post) {
    if (this.dryRun || post.dryRun) {
      const mockId = `dryrun_${Math.random().toString(36).slice(2, 11)}`;
      return {
        ok: true,
        media_id: mockId,
        live_url: `https://youtube.com/shorts/${mockId}`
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

    // 2. Prepare title and description (ensure #shorts is present for YouTube algorithm)
    let title = (post.title || 'New Short').trim();
    if (!title.toLowerCase().includes('#shorts') && title.length <= 92) {
      title += ' #shorts';
    }
    title = title.slice(0, 100);

    let description = (post.description || '').trim();
    if (post.hashtags && !description.includes(post.hashtags)) {
      description += `\n\n${post.hashtags}`;
    }

    // 3. Ensure Chrome is running with persistent profile
    const running = await this.chrome.isChromeRunning(this.port);
    if (!running) {
      await this.chrome.launchChrome({
        port: this.port,
        headless: this.headless,
        userDataDir: this.chrome.getProfileDir(),
        url: 'https://studio.youtube.com/'
      });
    }

    // 4. Connect CDP to tab
    const page = await this.chrome.connectPage({
      port: this.port,
      targetUrl: 'studio.youtube.com'
    });

    try {
      await page.navigate('https://studio.youtube.com/');

      // Check if logged in
      const isLoggedOut = await page.evaluate(`(() => {
        const url = window.location.href;
        return url.includes('accounts.google.com') ||
               !!document.querySelector('input[type="email"]') ||
               !!document.querySelector('a[href*="accounts.google.com/signin"]');
      })()`);

      if (isLoggedOut) {
        throw new Error(
          'YouTube Studio is not logged in. Open "Chrome Session" in Distro to log into YouTube once, then retry.'
        );
      }

      // Check if channel URL is present or trigger upload directly
      const currentUrl = await page.evaluate('window.location.href');
      let uploadUrl = 'https://studio.youtube.com/channel/videos/upload?d=ud';
      if (currentUrl.includes('/channel/')) {
        const channelPart = currentUrl.split('/channel/')[1].split('/')[0].split('?')[0];
        uploadUrl = `https://studio.youtube.com/channel/${channelPart}/videos/upload?d=ud`;
      }

      await page.navigate(uploadUrl);
      await this.sleep(2500);

      // Wait for file input element in upload dialog
      await page.waitForFunction(`(() => {
        function queryDeep(sel, root = document) {
          const direct = root.querySelector(sel);
          if (direct) return direct;
          for (const el of root.querySelectorAll('*')) {
            if (el.shadowRoot) {
              const found = queryDeep(sel, el.shadowRoot);
              if (found) return found;
            }
          }
          return null;
        }
        return !!queryDeep('input[type="file"]');
      })()`, 15000, 500);

      // Ingest local video file directly via CDP DOM domain
      await page.setFileInput('input[type="file"]', videoPath);

      // Wait for details editor modal to render
      await this.sleep(4000);

      // Check if channel daily upload limit modal is displayed
      const isLimitReached = await page.evaluate(`(() => {
        function queryDeep(sel, root = document) {
          const direct = root.querySelector(sel);
          if (direct) return direct;
          for (const el of root.querySelectorAll('*')) {
            if (el.shadowRoot) {
              const found = queryDeep(sel, el.shadowRoot);
              if (found) return found;
            }
          }
          return null;
        }
        const text = document.body.innerText || '';
        return text.includes('Daily upload limit reached') ||
               text.includes('Daily Upload Limit Reached') ||
               text.includes('upload limit reached');
      })()`);

      if (isLimitReached) {
        throw new Error('YouTube channel daily upload limit reached (resets in 24h). Enable Advanced Features in YouTube Studio to increase upload capacity.');
      }


      // Set Title (must find the box, or nothing has been published yet and we stop)
      const titleOk = await page.evaluate(`((newTitle) => {
        ${QUERY_DEEP}
        const titleBox = queryDeep('#title-textarea #textbox') ||
          queryDeep('ytcp-mention-input#title-textarea div#textbox') ||
          queryDeep('div#textbox[aria-label*="title" i]') ||
          queryDeep('div#textbox[contenteditable="true"]');
        if (!titleBox) return false;
        titleBox.focus();
        document.execCommand('selectAll', false, null);
        document.execCommand('insertText', false, newTitle);
        titleBox.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })(${JSON.stringify(title)})`);
      if (titleOk !== true) {
        throw new Error('YouTube Studio: could not set the title (title box not found)');
      }

      await this.sleep(1000);

      // Set Description
      if (description) {
        const descOk = await page.evaluate(`((newDesc) => {
          ${QUERY_DEEP}
          const descBox = queryDeep('#description-textarea #textbox') ||
            queryDeep('ytcp-mention-input#description-textarea div#textbox') ||
            queryDeep('div#description-container div#textbox');
          if (!descBox) return false;
          descBox.focus();
          document.execCommand('selectAll', false, null);
          document.execCommand('insertText', false, newDesc);
          descBox.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })(${JSON.stringify(description)})`);
        if (descOk !== true) {
          throw new Error('YouTube Studio: could not set the description (description box not found)');
        }
      }

      await this.sleep(1000);

      // Set Made For Kids: "No, it's not made for kids" (required by YouTube before Next)
      const kidsOk = await page.evaluate(`(() => {
        ${QUERY_DEEP}
        const notMfkRadio = queryDeep('tp-yt-paper-radio-button[name="VIDEO_MADE_FOR_KIDS_NOT_MFK"]') ||
          queryDeep('tp-yt-paper-radio-button[name*="NOT_MFK"]') ||
          Array.from(document.querySelectorAll('tp-yt-paper-radio-button, div[role="radio"]')).find(el => el.innerText?.toLowerCase().includes('not made for kids'));
        if (!notMfkRadio) return false;
        notMfkRadio.click();
        return true;
      })()`);
      if (kidsOk !== true) {
        throw new Error('YouTube Studio: could not choose "not made for kids" (option not found)');
      }

      await this.sleep(1000);

      // Click Next until the Visibility step is showing (at most 5 clicks).
      let visibilityShown = false;
      for (let clicks = 0; clicks < MAX_NEXT_CLICKS; clicks++) {
        await page.evaluate(`(() => {
          ${QUERY_DEEP}
          const nextBtn = queryDeep('#next-button') ||
            queryDeep('ytcp-button#next-button') ||
            Array.from(document.querySelectorAll('ytcp-button, button')).find(el => el.innerText?.trim() === 'Next');
          if (nextBtn) nextBtn.click();
        })()`);
        await this.sleep(1800);

        // Visibility step: the privacy radio group / "Public" radio is rendered and on screen.
        visibilityShown = await page.evaluate(`(() => {
          ${QUERY_DEEP}
          // isVisibilityStepShowing
          const el = queryDeep('tp-yt-paper-radio-button[name="PUBLIC"]') ||
            queryDeep('#privacy-radios') ||
            Array.from(document.querySelectorAll('tp-yt-paper-radio-button, div[role="radio"]')).find(r => r.innerText?.trim().toLowerCase() === 'public');
          return !!el && el.getClientRects().length > 0;
        })()`) === true;
        if (visibilityShown) break;
      }
      if (!visibilityShown) {
        throw new Error('YouTube Studio: visibility step not reached');
      }

      // In Visibility tab: select Public
      const publicOk = await page.evaluate(`(() => {
        ${QUERY_DEEP}
        const publicRadio = queryDeep('tp-yt-paper-radio-button[name="PUBLIC"]') ||
          queryDeep('#first-container tp-yt-paper-radio-button[name="PUBLIC"]') ||
          Array.from(document.querySelectorAll('tp-yt-paper-radio-button, div[role="radio"]')).find(el => el.innerText?.trim().toLowerCase() === 'public');
        if (!publicRadio) return false;
        publicRadio.click();
        return true;
      })()`);
      if (publicOk !== true) {
        throw new Error('YouTube Studio: could not choose Public visibility');
      }

      await this.sleep(1500);

      // Click "Save" or "Publish" (#done-button)
      const clickedDone = await page.evaluate(`(() => {
        ${QUERY_DEEP}
        const doneBtn = queryDeep('#done-button') ||
          queryDeep('ytcp-button#done-button') ||
          Array.from(document.querySelectorAll('ytcp-button, button')).find(el => {
            const t = el.innerText?.trim()?.toLowerCase();
            return t === 'publish' || t === 'save';
          });
        if (doneBtn) {
          doneBtn.click();
          return true;
        }
        return false;
      })()`);

      if (!clickedDone) {
        throw new Error('Could not find the Publish / Save button in YouTube Studio visibility step');
      }

      // Wait for success share dialog to appear and extract video link
      const liveLink = await page.waitForFunction(`(() => {
        ${QUERY_DEEP}
        const linkEl = queryDeep('a.ytcp-video-info') ||
          queryDeep('a[href*="youtu.be/"]') ||
          queryDeep('a[href*="youtube.com/shorts/"]') ||
          Array.from(document.querySelectorAll('a')).find(a => a.href && (a.href.includes('youtu.be/') || a.href.includes('/shorts/')));
        if (linkEl && linkEl.href) return linkEl.href;
        return null;
      })()`, 40000, 1000).catch(() => null);

      let videoId = '';
      if (liveLink) {
        if (liveLink.includes('youtu.be/')) {
          videoId = liveLink.split('youtu.be/')[1].split('?')[0].split('/')[0];
        } else if (liveLink.includes('/shorts/')) {
          videoId = liveLink.split('/shorts/')[1].split('?')[0].split('/')[0];
        } else if (liveLink.includes('v=')) {
          videoId = liveLink.split('v=')[1].split('&')[0];
        }
      }

      if (!videoId) {
        // Publish was clicked but no link was seen: the video may be live. Do not invent a link or id;
        // the scheduler records this as "May have been published" and never retries.
        return { ok: true };
      }

      return {
        ok: true,
        media_id: videoId,
        live_url: `https://youtube.com/shorts/${videoId}`
      };
    } finally {
      await page.close().catch(() => {});
    }
  }
}
