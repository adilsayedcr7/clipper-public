// Clipper Distro Web Client
let activeTab = 'queue';
let currentFolderInfo = null;
let automationEnabled = false;
let queuePlatformFilter = 'all';
let currentNetworkStatus = null;
let currentTunnelStatus = null;

function setQueuePlatformFilter(filter) {
  queuePlatformFilter = filter;
  loadCurrentTab();
}

const ICONS = {
  play: 'M7 4.5v15l12-7.5z',
  pause: 'M8 5v14M16 5v14',
  folder: 'M3 7h6l2 2h10v9H3z',
  refresh: 'M4 12a8 8 0 0 1 14-5l2 2M20 4v5h-5M20 12a8 8 0 0 1-14 5l-2-2M4 20v-5h5',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  external: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3',
  calendar: 'M19 4h-1V2h-2v2H8V2H6v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 16H5V10h14v10zm0-12H5V6h14v2z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  chevron: 'M9 6l6 6-6 6',
  chevronDown: 'M6 9l6 6 6-6',
  youtube: 'M4 7.5A2.5 2.5 0 0 1 6.5 5h11A2.5 2.5 0 0 1 20 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5zM10.5 9.5v5l4-2.5z',
  tiktok: 'M14 4v10.5a3.5 3.5 0 1 1-3.5-3.5M14 4c0 2.5 2 4.5 5 4.5',
  instagram: 'M7.5 4h9A3.5 3.5 0 0 1 20 7.5v9a3.5 3.5 0 0 1-3.5 3.5h-9A3.5 3.5 0 0 1 4 16.5v-9A3.5 3.5 0 0 1 7.5 4zM12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM16.5 7.5h.01',
  cross: 'M18 6L6 18M6 6l12 12',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18',
  monitor: 'M3 5h18v11H3zM8 20h8M12 16v4',
  trophy: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H4v2a3 3 0 0 0 4 3M16 6h4v2a3 3 0 0 1-4 3M12 13v4M8 20h8M10 17h4',
  warning: 'M12 4l9 16H3zM12 10v4M12 17h.01',
  bolt: 'M13 3L5 14h6l-1 7 8-11h-6z'
};

// Result and status boxes: the colour comes from a state class, not inline style.
function setBoxState(el, state) {
  el.classList.remove('is-ok', 'is-bad', 'is-info', 'is-neutral');
  el.classList.add('is-' + state);
}

// Toast (MASTER Components): one light pill that replaces blocking dialogs.
// kind: 'ok' and 'info' are announced politely, 'error' is announced at once and stays longer.
function showToast(message, kind = 'info', duration = 0) {
  let region = document.getElementById('toast-region');
  if (!region) {
    region = document.createElement('div');
    region.id = 'toast-region';
    region.className = 'toast-region';
    document.body.appendChild(region);
  }
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  toast.textContent = String(message || '');
  region.appendChild(toast);
  while (region.children.length > 3) region.firstElementChild.remove();
  const ms = duration || (kind === 'error' ? 8000 : 4000);
  setTimeout(() => {
    toast.classList.add('is-leaving');
    setTimeout(() => toast.remove(), 220);
  }, ms);
}

// Error toast: say what failed and what to do; keep the server's own message after it.
function showError(message, detail) {
  const extra = String(detail || '').trim();
  showToast(extra && extra !== message ? `${message} Details: ${extra}` : message, 'error');
}

// ---- One modal helper (MASTER Components: Distro modal) ----
// Every dialog goes through mountModal (create, hidden), showModal (label, focus in, Escape) and hideModal (focus back).
const modalStack = [];

function modalCloseButton(handler) {
  return `<button type="button" class="btn-icon modal-close" aria-label="Close" onclick="${handler}">${iconSvg('cross')}</button>`;
}

function mountModal(id, { className = 'modal-overlay' } = {}) {
  const old = document.getElementById(id);
  let opener = null;
  if (old) {
    const i = modalStack.findIndex(m => m.el === old);
    if (i >= 0) opener = modalStack.splice(i, 1)[0].opener; // a modal that re-opens itself keeps its first opener
    old.remove();
  }
  const modal = document.createElement('div');
  modal.openerEl = opener;
  modal.id = id;
  modal.className = className;
  modal.hidden = true;
  document.body.appendChild(modal);
  return modal;
}

// Safe to call again after a modal rewrites its own HTML: it re-labels and puts focus back inside.
function decorateModal(modal) {
  const dialog = modal && modal.querySelector('.modal-dialog, .video-modal-dialog');
  if (!dialog) return;
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.tabIndex = -1;
  const title = dialog.querySelector('.modal-header h3, .video-modal-title');
  if (title) {
    if (!title.id) title.id = `${modal.id}-title`;
    dialog.setAttribute('aria-labelledby', title.id);
  }
  if (!modal.hidden && !modal.contains(document.activeElement)) dialog.focus({ preventScroll: true });
}

function showModal(modal, close) {
  if (!modal) return;
  const known = modalStack.find(m => m.el === modal);
  if (!known) {
    const opener = modal.openerEl || (document.activeElement && document.activeElement !== document.body ? document.activeElement : null);
    modalStack.push({ el: modal, close, opener });
  }
  modal.hidden = false;
  decorateModal(modal);
}

function hideModal(modal, remove = false) {
  if (!modal) return;
  const i = modalStack.findIndex(m => m.el === modal);
  const entry = i >= 0 ? modalStack.splice(i, 1)[0] : null;
  if (remove) modal.remove(); else modal.hidden = true;
  if (!entry) return;
  // The opener may have been re-rendered away: fall back to the active rail tab.
  const target = entry.opener && entry.opener.isConnected ? entry.opener : document.querySelector('nav.rail-nav button.active');
  if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
}

document.addEventListener('keydown', (e) => {
  while (modalStack.length && (!modalStack[modalStack.length - 1].el.isConnected || modalStack[modalStack.length - 1].el.hidden)) modalStack.pop();
  const top = modalStack[modalStack.length - 1];
  if (!top) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    top.close();
  } else if (e.key === 'Tab') {
    const items = [...top.el.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, video[controls], [tabindex]:not([tabindex="-1"])')]
      .filter(el => el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || !top.el.contains(document.activeElement) || document.activeElement.getAttribute('role') === 'dialog')) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault(); first.focus();
    }
  }
});

const PLATFORM_LABELS = { youtube: 'YouTube', instagram: 'Instagram', tiktok: 'TikTok' };
function platformLabel(key) {
  const k = String(key || '').toLowerCase();
  return PLATFORM_LABELS[k] || (k ? k.charAt(0).toUpperCase() + k.slice(1) : '');
}

// One place that marks the active rail tab, for the class and for assistive tech.
function setActiveRailTab(btn) {
  document.querySelectorAll('nav.rail-nav button').forEach(b => {
    b.classList.remove('active');
    b.removeAttribute('aria-current');
  });
  if (btn) {
    btn.classList.add('active');
    btn.setAttribute('aria-current', 'page');
  }
}

function iconSvg(name) {
  const path = ICONS[name] || ICONS.check;
  return `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" d="${path}"/></svg>`;
}

async function updateAutomationStatus() {
  const data = await fetchJson('/api/automation');
  if (data && typeof data.enabled === 'boolean') {
    automationEnabled = data.enabled;
    const dot = document.getElementById('automation-dot');
    const state = document.getElementById('automation-state');
    const btn = document.getElementById('btn-toggle-automation');
    if (dot && state) {
      dot.className = automationEnabled ? 'switch-track on' : 'switch-track';
      state.textContent = automationEnabled ? 'On' : 'Paused';
      btn?.setAttribute('aria-checked', automationEnabled ? 'true' : 'false');
      btn?.setAttribute('title', automationEnabled
        ? 'Automation is on. Click to pause automatic publishing.'
        : 'Automation is paused. Click to resume automatic publishing.');
    }
  }
}

async function toggleAutomation(forcedState = null) {
  const payload = typeof forcedState === 'boolean' ? { enabled: forcedState } : {};
  const res = await fetchJson('/api/automation/toggle', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (res && res.ok) {
    await updateAutomationStatus();
    loadCurrentTab();
  }
}

async function updateFolderStatus() {
  const data = await fetchJson('/api/settings/folder');
  if (data) {
    currentFolderInfo = data;
    const btnLabel = document.getElementById('label-folder');
    if (btnLabel) {
      const parts = (data.currentPath || '').split(/[\/\\]/).filter(Boolean);
      const shortName = parts.length > 1 ? parts.slice(-2).join('/') : (parts[0] || 'out/');
      btnLabel.textContent = shortName;
      document.getElementById('btn-folder')?.setAttribute('title', `Watching: ${data.currentPath} (${data.clipCount} clips)`);
    }
  }
}

async function fetchJson(endpoint, options = {}) {
  try {
    const res = await fetch(endpoint, options);
    return await res.json();
  } catch (err) {
    console.error(`Fetch error on ${endpoint}:`, err);
    return null;
  }
}

const MAYBE_PUBLISHED_PREFIX = 'May have been published: check the platform before retrying. ';
const INTERRUPTED_PREFIX = 'Interrupted during upload';
function isMaybePublishedMsg(status, msg) {
  const m = msg || '';
  return status === 'failed' && (m.startsWith(MAYBE_PUBLISHED_PREFIX) || m.startsWith(INTERRUPTED_PREFIX));
}

// YouTube's own verdict on a published post, from the 6-hour check. Empty when there is nothing to say.
function ytStateText(post) {
  if (!post || post.platform !== 'youtube') return '';
  if (post.yt_state === 'removed') return 'Removed by YouTube';
  if (post.yt_state === 'processing') return 'Processing on YouTube';
  return '';
}

// Campaign comment state: 'posted, pin manually' (Graph API has no pin call) or 'manual' (copy it yourself).
function commentBadge(post) {
  if (!post || !post.comment_status || !post.comment_text) return '';
  const t = escapeHtml(post.comment_text);
  if (post.comment_status === 'manual') {
    return `<button class="btn btn-sm btn-mini" data-text="${t}" onclick="copyToClipboard(this.dataset.text, this)" title="Post this comment yourself: ${t}">Copy comment</button>`;
  }
  if (post.comment_status === 'posted and pinned') {
    return `<span class="btn btn-sm btn-mini" title="Comment posted and pinned: ${t}">Comment pinned</span>`;
  }
  return `<a class="btn btn-sm btn-mini" href="${escapeHtml(post.live_url || '#')}" target="_blank" rel="noopener noreferrer" title="Comment posted: ${t}. Open the post and pin it.">Pin this comment</a>`;
}

function renderPlatformDestination(post, platformName, platformKey, clipId) {
  if (post && post.live_url) {
    const ytText = ytStateText(post);
    const ytBadge = ytText ? `<span class="platform-dest ${post.yt_state === 'removed' ? 'failed' : 'warn'}" title="${escapeHtml(ytText)}">${escapeHtml(ytText)}</span>` : '';
    let bountyBadge = '';
    if (post.bounty) {
      if (post.bounty.status === 'submitted') {
        bountyBadge = `
          <span class="badge bounty-submitted" title="Submitted to ${escapeHtml(post.bounty.campaign_name || 'Content Rewards')}${post.bounty.external_id ? ' (ID: ' + escapeHtml(post.bounty.external_id) + ')' : ''}">
            ${iconSvg('trophy')} Submitted
          </span>
        `;
      } else if (post.bounty.status === 'failed') {
        bountyBadge = `
          <button class="btn btn-sm btn-mini-bad" onclick="retryBountyPost('${escapeHtml(post.post_id || post.id)}', this)" title="Submission failed: Click to retry bounty submission">
            ${iconSvg('warning')} Retry Bounty
          </button>
        `;
      }
    } else {
      bountyBadge = `
        <button class="btn btn-sm btn-mini" onclick="retryBountyPost('${escapeHtml(post.post_id || post.id)}', this)" title="Submit live reel to reward campaigns">
          ${iconSvg('trophy')} Submit Bounty
        </button>
      `;
    }

    return `
      <div class="inline-row-wrap">
        <a href="${escapeHtml(post.live_url)}" target="_blank" rel="noopener noreferrer" class="platform-dest ${platformKey}" title="Open live ${platformName} post in new tab">
          ${iconSvg(platformKey)} ${platformName}
        </a>
        ${ytBadge}
        <button class="btn btn-sm btn-mini" onclick="copyToClipboard('${escapeHtml(post.live_url)}', this)" title="Copy ${platformName} link">Copy</button>
        ${bountyBadge}
        ${commentBadge(post)}
      </div>
    `;
  }

  if (post) {
    const errMsg = post.error_message || '';
    if (isMaybePublishedMsg(post.status, errMsg)) {
      return `
        <span class="platform-dest warn clickable" onclick="openFailedPostModal('${post.id || ''}', '${escapeHtml(clipId || '')}', '${platformKey}', '${escapeHtml(errMsg)}')" title="This post may already be live. Click to check the platform.">
          ${iconSvg(platformKey)} ${platformName}: Check platform ${iconSvg('warning')}
        </span>
      `;
    }
    const isTokenExpired = errMsg.includes('expired') || errMsg.includes('OAuthException') || errMsg.includes('Error validating access token');
    if (isTokenExpired) {
      return `
        <span class="platform-dest warn clickable" onclick="openFailedPostModal('${post.id || ''}', '${escapeHtml(clipId || '')}', '${platformKey}', '${escapeHtml(errMsg)}')" title="Token issue. Click to retry or reschedule.">
          ${iconSvg(platformKey)} ${platformName}: Token expired ${iconSvg('warning')}
        </span>
      `;
    }

    const isUploadLimit = platformKey === 'youtube' && (
      errMsg.includes('uploadLimitExceeded') ||
      errMsg.includes('daily upload limit reached') ||
      errMsg.includes('Daily upload limit reached') ||
      errMsg.includes('Daily Upload Limit Reached') ||
      errMsg.includes('exceeded the number of videos')
    );
    const isQuotaExceeded = platformKey === 'youtube' && (
      errMsg.includes('quotaExceeded') ||
      errMsg.includes('daily quota units exceeded') ||
      errMsg.includes('quota units exceeded')
    );
    if (isUploadLimit) {
      return `
        <span class="platform-dest warn clickable" onclick="openFailedPostModal('${post.id || ''}', '${escapeHtml(clipId || '')}', '${platformKey}', '${escapeHtml(errMsg)}')" title="Daily Upload Limit Reached: YouTube limits new and standard channels to ~5-10 uploads/day until Advanced Features are verified in YouTube Studio. Resets within 24 hours.">
          ${iconSvg(platformKey)} ${platformName}: Daily Upload Limit Reached ${iconSvg('warning')}
        </span>
      `;
    }
    if (isQuotaExceeded) {
      return `
        <span class="platform-dest warn clickable" onclick="openFailedPostModal('${post.id || ''}', '${escapeHtml(clipId || '')}', '${platformKey}', '${escapeHtml(errMsg)}')" title="YouTube API 10,000 daily quota units exceeded (resets midnight PT). Next uploads will resume after reset.">
          ${iconSvg(platformKey)} ${platformName}: Quota Exceeded ${iconSvg('warning')}
        </span>
      `;
    }

    if (post.status === 'failed') {
      return `
        <span class="platform-dest failed clickable" onclick="openFailedPostModal('${post.id || ''}', '${escapeHtml(clipId || '')}', '${platformKey}', '${escapeHtml(errMsg)}')" title="Failed: Click to retry or reschedule.">
          ${iconSvg(platformKey)} ${platformName}: Failed ${iconSvg('warning')}
        </span>
      `;
    }
    if (post.status === 'uploading') {
      return `
        <span class="platform-dest ${platformKey}" title="${platformName}: Uploading">
          ${iconSvg(platformKey)} ${platformName}: Uploading
        </span>
      `;
    }
    if (post.status === 'paused') {
      return `
        <span class="platform-dest paused clickable" onclick="resumeClip('${escapeHtml(clipId || '')}')" title="${platformName}: Paused (Click to resume upload)">
          ${iconSvg(platformKey)} ${platformName}: Paused
        </span>
      `;
    }
    if (post.status === 'scheduled') {
      return `
        <span class="platform-dest disabled clickable" onclick="openRescheduleModal('${escapeHtml(clipId || '')}', '${post.id || ''}', '${platformKey}')" title="${platformName}: Scheduled (Click to reschedule)">
          ${iconSvg(platformKey)} ${platformName}: Scheduled
        </span>
      `;
    }
    if (post.status === 'deleted') {
      return `
        <span class="platform-dest disabled" title="${platformName}: Removed">
          ${iconSvg(platformKey)} ${platformName}: Removed
        </span>
      `;
    }
  }

  return `
    <span class="platform-dest disabled" title="${platformName}: Not live">
      ${iconSvg(platformKey)} ${platformName}: Not live
    </span>
  `;
}

async function renderQueue(container, renderId) {
  const data = await fetchJson('/api/queue');
  if (renderId && renderId !== currentTabRenderId) return;
  if (activeTab !== 'queue') return;

  await updateAutomationStatus();
  if (renderId && renderId !== currentTabRenderId) return;
  if (activeTab !== 'queue') return;

  await updateFolderStatus();
  if (renderId && renderId !== currentTabRenderId) return;
  if (activeTab !== 'queue') return;

  const automationNotice = automationEnabled ? '' : `
    <p class="warn-line">${iconSvg('warning')}<span>Automation is paused. Scheduled reels will not upload.</span></p>
  `;

  const hasQueueItems = !!(data && data.items && data.items.length);
  const folderBanner = currentFolderInfo ? `
    <div class="folder-banner">
      <div class="folder-banner-path">
        <span class="dim">Watching folder:</span>
        <code>${escapeHtml(currentFolderInfo.currentPath)}</code>
        <span class="badge ${currentFolderInfo.exists ? 'published' : 'failed'}">
          ${currentFolderInfo.exists ? `${currentFolderInfo.clipCount} clips detected` : 'Directory not found'}
        </span>
      </div>
      <div class="folder-banner-actions">
        ${hasQueueItems ? '<button class="btn btn-sm" id="btn-scan" onclick="triggerScan()">Scan folder</button>' : ''}
        <button class="btn btn-sm" onclick="openFolderModal()">Change folder</button>
      </div>
    </div>
  ` : '';

  if (!data || !data.items || data.items.length === 0) {
    container.innerHTML = `
      ${automationNotice}
      ${folderBanner}
      <div class="well">
        <h3>Queue is empty</h3>
        <p class="empty-state-p">No clips are currently scheduled. Clips detected in the active folder can be scheduled automatically.</p>
        <button class="btn primary" id="btn-scan-empty" onclick="triggerScan()">Scan folder</button>
      </div>
    `;
    return;
  }

  const clipMap = new Map();
  for (const item of (data.items || [])) {
    const cid = item.clip_id || item.id;
    if (!clipMap.has(cid)) {
      const folderName = item.folder_path ? item.folder_path.split(/[/\\]/).filter(Boolean).pop() : cid;
      clipMap.set(cid, {
        clip_id: cid,
        clip_name: item.clip_name || folderName,
        title: item.title || 'Untitled Clip',
        streamer: item.streamer || 'Creator',
        topic: item.topic || '',
        folder_path: item.folder_path || '',
        scheduled_at: item.scheduled_at || null,
        overall_status: item.overall_status || 'scheduled',
        platforms: item.platforms || {},
        rerendered_after_posting: Boolean(item.rerendered_after_posting),
        posts: [],
      });
    }
    const clip = clipMap.get(cid);
    if (item.rerendered_after_posting) clip.rerendered_after_posting = true;

    if (item.platforms && typeof item.platforms === 'object') {
      for (const [platformKey, pData] of Object.entries(item.platforms)) {
        if (pData && !clip.posts.some(p => p.platform === platformKey)) {
          clip.posts.push({
            ...pData,
            platform: platformKey,
            id: pData.post_id || pData.id
          });
        }
      }
    } else if (item.platform) {
      clip.posts.push(item);
    }
    if (item.title && clip.title === 'Untitled Clip') {
      clip.title = item.title;
    }
  }

  const allClips = Array.from(clipMap.values()).map(clip => {
    // Scheduled time: earliest pending post scheduled_at, or earliest overall
    const sortedPosts = [...clip.posts].sort((a, b) => new Date(a.scheduled_at || 0) - new Date(b.scheduled_at || 0));
    const pendingPosts = sortedPosts.filter(p => p.status === 'scheduled' || p.status === 'uploading');
    const scheduled_at = clip.scheduled_at || (pendingPosts.length > 0 ? pendingPosts[0].scheduled_at : (sortedPosts[0]?.scheduled_at || null));

    // Compute overall status
    const publishedCount = clip.posts.filter(p => p.status === 'published' || !!p.live_url).length;
    const uploadingCount = clip.posts.filter(p => p.status === 'uploading').length;
    const failedCount = clip.posts.filter(p => p.status === 'failed').length;
    const deletedCount = clip.posts.filter(p => p.status === 'deleted').length;
    const scheduledCount = clip.posts.filter(p => p.status === 'scheduled').length;
    const pausedCount = clip.posts.filter(p => p.status === 'paused').length;

    const ytRemovedCount = clip.posts.filter(p => p.platform === 'youtube' && p.yt_state === 'removed').length;
    const ytProcessingCount = clip.posts.filter(p => p.platform === 'youtube' && p.yt_state === 'processing').length;
    let overall_status = clip.overall_status || 'scheduled';
    let status_label = 'Scheduled';

    if (publishedCount === clip.posts.length && clip.posts.length > 0) {
      overall_status = 'published';
      status_label = 'Published';
    } else if (pausedCount > 0 && (publishedCount + pausedCount + deletedCount === clip.posts.length)) {
      overall_status = 'paused';
      status_label = publishedCount > 0 ? `${publishedCount}/${clip.posts.length} Live (Paused)` : 'Paused';
    } else if (publishedCount > 0) {
      overall_status = 'partial';
      status_label = `${publishedCount}/${clip.posts.length} Live`;
    } else if (uploadingCount > 0) {
      overall_status = 'uploading';
      status_label = 'Uploading';
    } else if (pausedCount === clip.posts.length && clip.posts.length > 0) {
      overall_status = 'paused';
      status_label = 'Paused';
    } else if (scheduledCount > 0) {
      overall_status = 'scheduled';
      status_label = 'Scheduled';
    } else if (deletedCount === clip.posts.length && clip.posts.length > 0) {
      overall_status = 'deleted';
      status_label = 'Removed';
    } else if (failedCount > 0) {
      const ytFailed = clip.posts.find(p => p.platform === 'youtube' && (p.status === 'failed' || (p.error_message && !p.live_url)));
      const ytErrMsg = ytFailed?.error_message || '';
      const isUploadLimit = ytErrMsg.includes('uploadLimitExceeded') ||
        ytErrMsg.includes('daily upload limit reached') ||
        ytErrMsg.includes('Daily upload limit reached') ||
        ytErrMsg.includes('Daily Upload Limit Reached') ||
        ytErrMsg.includes('exceeded the number of videos');
      const isQuotaExceeded = ytErrMsg.includes('quotaExceeded') ||
        ytErrMsg.includes('daily quota units exceeded') ||
        ytErrMsg.includes('quota units exceeded');

      if (isUploadLimit) {
        overall_status = 'warn';
        status_label = 'Daily Upload Limit Reached';
      } else if (isQuotaExceeded) {
        overall_status = 'warn';
        status_label = 'Quota Exceeded';
      } else {
        overall_status = 'failed';
        status_label = 'Failed';
      }
    }

    if (publishedCount > 0 && ytRemovedCount > 0) status_label += ' · Removed by YouTube';
    else if (publishedCount > 0 && ytProcessingCount > 0) status_label += ' · Processing on YouTube';

    return {
      ...clip,
      scheduled_at,
      overall_status,
      status_label,
      publishedCount,
    };
  });

  window.lastQueueClips = allClips;

  const ytClipsCount = allClips.filter(c => c.posts.some(p => p.platform === 'youtube')).length;
  const igClipsCount = allClips.filter(c => c.posts.some(p => p.platform === 'instagram')).length;

  // Filter out the actively publishing clip from table so it lives in the publishing card above
  const queueClips = window.activePublishingClip
    ? allClips.filter(c => c.clip_id !== window.activePublishingClip.clipId && c.clip_name !== window.activePublishingClip.clipName)
    : allClips;

  const displayItems = queuePlatformFilter === 'all'
    ? queueClips
    : queueClips.filter(c => c.posts.some(p => p.platform === queuePlatformFilter));

  window.lastQueueDisplayItems = displayItems;
  if (!window.selectedQueueClipIds) window.selectedQueueClipIds = new Set();
  const allVisibleSelected = displayItems.length > 0 && displayItems.every(c => window.selectedQueueClipIds.has(c.clip_id));

  const publishingCardHtml = window.activePublishingClip ? renderPublishingCard(window.activePublishingClip) : '';

  const selectionBarHtml = window.selectedQueueClipIds.size > 0 ? `
    <div class="queue-selection-bar" id="queue-selection-bar">
      <div class="selection-info">
        <span class="selection-badge">${window.selectedQueueClipIds.size}</span>
        <span class="selection-text"><strong>${window.selectedQueueClipIds.size}</strong> video${window.selectedQueueClipIds.size > 1 ? 's' : ''} selected</span>
      </div>
      <div class="selection-actions">
        <button class="btn btn-sm btn-pause" onclick="batchPauseSelectedClips()" title="Pause uploading all selected videos">
          Pause selected
        </button>
        <button class="btn btn-sm btn-resume" onclick="batchResumeSelectedClips()" title="Resume uploading all selected videos">
          Resume selected
        </button>
        <button class="btn btn-sm primary" onclick="openBatchRescheduleModal()" title="Reschedule all selected videos">
          ${iconSvg('calendar')} Reschedule selected
        </button>
        <button class="btn btn-sm secondary" onclick="clearQueueSelection()" title="Clear selection">
          Deselect all
        </button>
      </div>
    </div>
  ` : '';

  const filterBar = `
    <div class="bar-between-wrap">
      <div class="dim text-xs-top2">${displayItems.length} ${displayItems.length === 1 ? 'clip' : 'clips'} in the queue</div>
      <div class="btn-group">
        <button class="btn ${queuePlatformFilter === 'all' ? 'active' : ''}" onclick="setQueuePlatformFilter('all')">All (${allClips.length})</button>
        <button class="btn ${queuePlatformFilter === 'youtube' ? 'active' : ''}" onclick="setQueuePlatformFilter('youtube')">YouTube (${ytClipsCount})</button>
        <button class="btn ${queuePlatformFilter === 'instagram' ? 'active' : ''}" onclick="setQueuePlatformFilter('instagram')">Instagram (${igClipsCount})</button>
      </div>
    </div>
  `;

  let queueRowCounter = 0;
  const rows = displayItems.map(item => {
    const ytPost = item.posts.find(p => p.platform === 'youtube');
    const igPost = item.posts.find(p => p.platform === 'instagram');
    const ytHtml = renderPlatformDestination(ytPost, 'YouTube', 'youtube', item.clip_id);
    // TikTok has no queue column; its comment still shows here to copy.
    const ttPost = item.posts.find(p => p.platform === 'tiktok' && p.comment_status && p.comment_text);
    const igHtml = renderPlatformDestination(igPost, 'Instagram', 'instagram', item.clip_id) + (ttPost ? `<div class="inline-row-wrap"><span class="text-dim-xs">TikTok:</span> ${commentBadge(ttPost)}</div>` : '');

    const dual = formatDualTime(item.scheduled_at, 'America/New_York');

    const hasFailed = item.posts.some(p => p.status === 'failed' || (p.error_message && !p.live_url && p.status !== 'published'));
    const isAllPublished = item.posts.length > 0 && item.posts.every(p => p.status === 'published' || !!p.live_url);
    const isUploading = item.posts.some(p => p.status === 'uploading');
    const isPaused = item.posts.some(p => p.status === 'paused');

    // One visible action per row (Reschedule: safe and the most common). Everything else lives in the row's More menu.
    const rowIdx = queueRowCounter++;
    const cid = escapeHtml(item.clip_id);
    const pauseResumeItem = isPaused
      ? `<button type="button" class="menu-item" role="menuitem" onclick="closeAccountMenus(true); resumeClip('${cid}')">Resume uploading</button>`
      : (!isAllPublished ? `<button type="button" class="menu-item" role="menuitem" title="Pause uploading this video without pausing global automation" onclick="closeAccountMenus(true); pauseClip('${cid}')">Pause uploading</button>` : '');
    const postNowItem = hasFailed
      ? `<button type="button" class="menu-item" role="menuitem" title="Asks first, then retries the failed platforms now" onclick="closeAccountMenus(true); openPublishConfirmModal('${cid}')">Retry failed...</button>`
      : `<button type="button" class="menu-item" role="menuitem" title="Asks first, then posts now" onclick="closeAccountMenus(true); publishClipNow('${cid}')">Publish now...</button>`;

    let actionButtonsHtml = '';
    if (isUploading) {
      actionButtonsHtml = `<span class="pub-uploading-tag text-xs"><span class="status-dot live tally-pulse"></span> Uploading</span>`;
    } else if (!isAllPublished) {
      actionButtonsHtml = `
        <div class="row-actions">
          <button type="button" class="btn btn-sm" onclick="openRescheduleModal('${cid}')" title="Schedule for another day or prime slot">
            ${iconSvg('calendar')} Reschedule
          </button>
          <div class="menu-wrap">
            <button type="button" class="btn btn-sm" id="q-more-${rowIdx}" aria-haspopup="menu" aria-expanded="false" aria-controls="q-menu-${rowIdx}"
                    aria-label="More actions for ${escapeHtml(item.title)}" onclick="toggleQueueMenu(${rowIdx})">More ${iconSvg('chevronDown')}</button>
            <div class="menu-list menu-list-fixed" id="q-menu-${rowIdx}" role="menu" aria-labelledby="q-more-${rowIdx}" hidden>
              ${pauseResumeItem}
              ${pauseResumeItem ? '<div class="menu-rule" role="separator"></div>' : ''}
              ${postNowItem}
            </div>
          </div>
        </div>
      `;
    }

    const ytErrMsg = ytPost?.error_message || '';
    const isYtUploadLimit = ytErrMsg.includes('uploadLimitExceeded') ||
      ytErrMsg.includes('daily upload limit reached') ||
      ytErrMsg.includes('Daily upload limit reached') ||
      ytErrMsg.includes('Daily Upload Limit Reached') ||
      ytErrMsg.includes('exceeded the number of videos');
    const isYtQuota = ytErrMsg.includes('quotaExceeded') ||
      ytErrMsg.includes('daily quota units exceeded') ||
      ytErrMsg.includes('quota units exceeded');

    let badgeTitle = '';
    if (isYtUploadLimit) {
      badgeTitle = 'YouTube limits new and standard channels to ~5-10 uploads/day until Advanced Features are verified in YouTube Studio.';
    } else if (isYtQuota) {
      badgeTitle = 'YouTube API 10,000 daily quota units exceeded (resets midnight PT). Next uploads will resume after reset.';
    }

    const statusBadge = `<span class="badge ${item.overall_status}" ${badgeTitle ? `title="${escapeHtml(badgeTitle)}"` : ''}>${item.status_label}</span>`;
    const rerenderBadge = item.rerendered_after_posting
      ? `<span class="badge warn" title="Re-rendered in Clipper after a post was already published">re-rendered after posting</span>`
      : '';
    const isSelected = window.selectedQueueClipIds && window.selectedQueueClipIds.has(item.clip_id);

    return `
      <tr class="${isSelected ? 'row-selected' : ''}">
        <td class="col-cb">
          <input type="checkbox"
                 class="distro-cb queue-cb"
                 data-clip-id="${escapeHtml(item.clip_id)}"
                 ${isSelected ? 'checked' : ''}
                 onchange="toggleQueueClipSelection('${escapeHtml(item.clip_id)}', this.checked)"
                 aria-label="Select ${escapeHtml(item.title)}">
        </td>
        <td>
          <div class="clip-title-cell">
            <img src="/api/thumb?clip=${encodeURIComponent(item.clip_name)}&clip_id=${encodeURIComponent(item.clip_id)}"
                 alt=""
                 class="clip-thumb clickable-thumb"
                 title="Click to play clip"
                 loading="lazy"
                 onclick="openVideoPlayer('${escapeHtml(item.clip_name)}', '${escapeHtml(item.title)}', '${escapeHtml(item.streamer)}', '${escapeHtml(item.clip_id)}')"
                 onerror="this.hidden=true" />
            <div class="clip-title-info">
              <div class="clip-title-heading">
                <strong class="clip-title-link" title="Click to play clip" onclick="openVideoPlayer('${escapeHtml(item.clip_name)}', '${escapeHtml(item.title)}', '${escapeHtml(item.streamer)}', '${escapeHtml(item.clip_id)}')">${escapeHtml(item.title)}</strong>
                ${item.bounty_status === 'submitted' ? `<span class="bounty-pill-title submitted" title="${item.bounty_count || 1} campaign submission(s) active on Content Rewards">${iconSvg('trophy')} Bounty Submitted</span>` : (item.bounty_status === 'failed' ? `<span class="bounty-pill-title failed" onclick="retryBountyClip('${escapeHtml(item.clip_id)}', this)" title="Bounty submission failed: click to retry">${iconSvg('warning')} Bounty Failed</span>` : '')}
                <button class="btn-icon reveal-icon-btn" title="Show in Finder" onclick="revealClipFolder(event, '${escapeHtml(item.clip_id)}', '${escapeHtml(item.clip_name)}')">
                  ${iconSvg('folder')}
                </button>
              </div>
              <span class="clip-name-sub">${escapeHtml(item.clip_name)}</span>
            </div>
          </div>
        </td>
        <td>${statusBadge}${rerenderBadge ? ` ${rerenderBadge}` : ''}</td>
        <td class="num clickable-time" onclick="openRescheduleModal('${escapeHtml(item.clip_id)}')" title="Click to reschedule">
          <div>${formatTime(item.scheduled_at)}</div>
          ${item.scheduled_at ? `<div class="queue-us-time hint-faint">${dual.targetWithZone}</div>` : ''}
        </td>
        <td>
          <div class="row-center-wrap">
            ${ytHtml}
            ${igHtml}
          </div>
        </td>
        <td class="col-actions">${actionButtonsHtml}</td>
      </tr>
    `;
  }).join('');

  container.innerHTML = `
    ${automationNotice}
    ${folderBanner}
    ${publishingCardHtml}
    ${selectionBarHtml}
    ${filterBar}
    <table class="table-view">
      <thead>
        <tr>
          <th class="col-cb">
            <input type="checkbox"
                   id="queue-select-all"
                   class="distro-cb queue-cb"
                   ${allVisibleSelected ? 'checked' : ''}
                   onchange="toggleSelectAllQueue(this.checked)"
                   title="Select all"
                   aria-label="Select all visible clips">
          </th>
          <th>Clip / title</th>
          <th>Status</th>
          <th>Scheduled time</th>
          <th>Destinations and links</th>
          <th class="col-actions">Actions</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
  `;

  const anyVisibleSelected = displayItems.length > 0 && displayItems.some(c => window.selectedQueueClipIds && window.selectedQueueClipIds.has(c.clip_id));
  const selectAllEl = container.querySelector('#queue-select-all');
  if (selectAllEl) {
    selectAllEl.indeterminate = anyVisibleSelected && !allVisibleSelected;
  }
}

// Where each platform's login page opens in the Clipper Chrome session.
const ACCOUNT_LOGIN_URLS = {
  youtube: 'https://studio.youtube.com/',
  instagram: 'https://www.instagram.com/',
  tiktok: 'https://www.tiktok.com/login'
};

// One status line in plain words; colour sits only on the small dot.
function accountStatusLine(acc) {
  const isBrowserMode = acc.upload_mode === 'browser';
  let via = 'the browser session';
  if (acc.platform === 'youtube') via = 'the YouTube API';
  else if (acc.platform === 'instagram') via = isBrowserMode ? 'the browser session' : 'Graph API';
  if (acc.status === 'active') return { tone: 'live', text: `Active · posts through ${via}` };
  if (acc.status === 'token_expired') return { tone: 'warn', text: 'Token expired · reels will not post until you update it' };
  return { tone: 'failed', text: `Needs attention · status is ${String(acc.status || 'unknown').replace(/_/g, ' ')}` };
}

function closeAccountMenus(returnFocus = false) {
  document.querySelectorAll('.menu-wrap .menu-list:not([hidden])').forEach(menu => {
    menu.hidden = true;
    const trigger = document.getElementById(menu.getAttribute('aria-labelledby'));
    if (trigger) {
      trigger.setAttribute('aria-expanded', 'false');
      if (returnFocus) trigger.focus({ preventScroll: true });
    }
  });
}

function toggleAccountMenu(id) {
  const menu = document.getElementById(`acc-menu-${id}`);
  const trigger = document.getElementById(`acc-more-${id}`);
  if (!menu || !trigger) return;
  const opening = menu.hidden;
  closeAccountMenus();
  if (!opening) return;
  menu.hidden = false;
  trigger.setAttribute('aria-expanded', 'true');
  const first = menu.querySelector('[role="menuitem"]');
  if (first) first.focus({ preventScroll: true });
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('.menu-wrap')) closeAccountMenus();
});
document.addEventListener('focusin', (e) => {
  if (!e.target.closest('.menu-wrap')) closeAccountMenus();
});
document.addEventListener('keydown', (e) => {
  const open = document.querySelector('.menu-wrap .menu-list:not([hidden])');
  if (!open) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closeAccountMenus(true);
    return;
  }
  const items = [...open.querySelectorAll('[role="menuitem"]')];
  const at = items.indexOf(document.activeElement);
  let next = -1;
  if (e.key === 'ArrowDown') next = (at + 1) % items.length;
  else if (e.key === 'ArrowUp') next = (at - 1 + items.length) % items.length;
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = items.length - 1;
  if (next >= 0) {
    e.preventDefault();
    items[next].focus({ preventScroll: true });
  }
}, true);

// Queue row More menu: same menu pattern as Accounts (closeAccountMenus, Escape, outside click, arrow keys).
// The table scrolls inside its own box on phones, so the list is fixed to the viewport and placed from the trigger.
function toggleQueueMenu(idx) {
  const menu = document.getElementById(`q-menu-${idx}`);
  const trigger = document.getElementById(`q-more-${idx}`);
  if (!menu || !trigger) return;
  const opening = menu.hidden;
  closeAccountMenus();
  if (!opening) return;
  menu.hidden = false;
  trigger.setAttribute('aria-expanded', 'true');
  const gap = 4, edge = 8;
  const r = trigger.getBoundingClientRect();
  const w = menu.offsetWidth, h = menu.offsetHeight;
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  const left = Math.max(edge, Math.min(r.right - w, vw - w - edge));
  let top = r.bottom + gap;
  if (top + h > vh - edge) top = Math.max(edge, r.top - h - gap);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  const first = menu.querySelector('[role="menuitem"]');
  if (first) first.focus({ preventScroll: true });
}
window.toggleQueueMenu = toggleQueueMenu;

// A fixed menu would drift away from its row, so it closes when the page or the table scrolls or resizes.
function closeQueueMenusOnMove(e) {
  if (e && e.target && e.target.closest && e.target.closest('.menu-list')) return;
  if (document.querySelector('.menu-list-fixed:not([hidden])')) closeAccountMenus();
}
window.addEventListener('scroll', closeQueueMenusOnMove, true);
window.addEventListener('resize', closeQueueMenusOnMove);

// One confirmation dialog for bulk changes (MASTER: Distro dialog). Resolves true on confirm, false on Cancel, Close or Escape.
function confirmDialog({ title, lines, confirmLabel }) {
  return new Promise(resolve => {
    const modal = mountModal('confirm-modal');
    modal.innerHTML = `
      <div class="modal-dialog maxw-520">
        <div class="modal-header">
          <h3 class="value-md">${escapeHtml(title)}</h3>
          ${modalCloseButton('')}
        </div>
        <div class="modal-body col-gap3">
          ${lines.map(l => `<p>${escapeHtml(l)}</p>`).join('')}
        </div>
        <div class="modal-footer row-end-gap2">
          <button type="button" class="btn" data-confirm="no">Cancel</button>
          <button type="button" class="btn primary" data-confirm="yes">${escapeHtml(confirmLabel)}</button>
        </div>
      </div>
    `;
    let settled = false;
    const finish = (answer) => {
      if (settled) return;
      settled = true;
      hideModal(modal, true);
      resolve(answer);
    };
    modal.querySelector('.modal-close').onclick = () => finish(false);
    modal.querySelector('[data-confirm="no"]').onclick = () => finish(false);
    modal.querySelector('[data-confirm="yes"]').onclick = () => finish(true);
    showModal(modal, () => finish(false));
  });
}

// Scheduled posts the server's optimiser would move (it only touches status "scheduled").
function countScheduledPosts(items) {
  let n = 0;
  for (const raw of (items || [])) {
    if (raw.platforms && typeof raw.platforms === 'object') {
      n += Object.values(raw.platforms).filter(p => p && p.status === 'scheduled').length;
    } else if (raw.status === 'scheduled') {
      n += 1;
    }
  }
  return n;
}

async function renderAccounts(container, renderId) {
  const data = await fetchJson('/api/accounts');
  if (renderId && renderId !== currentTabRenderId) return;
  if (activeTab !== 'accounts') return;
  const accounts = data?.accounts || [];
  const fallbackData = await fetchJson('/api/settings/youtube-fallback');
  if (renderId && renderId !== currentTabRenderId) return;
  const fallbackOn = fallbackData?.enabled === true;

  const topRow = `
    <div class="page-head">
      <p class="page-head-desc">Where Clipper posts your reels. Each account has its own daily limit and creators.</p>
      <button class="btn primary" onclick="openConnectModal()">Connect account</button>
    </div>
  `;

  if (accounts.length === 0) {
    container.innerHTML = `
      ${topRow}
      <div class="well">
        <h3>No social accounts connected</h3>
        <p class="note-centered">
          Connect YouTube Shorts or Instagram profiles to begin automated distribution. Clipper clips in <code>out/</code> will be scheduled across your connected channels automatically.
        </p>
        <div class="actions-center">
          <button class="btn primary" onclick="openConnectModal()">+ Connect Real Account</button>
          <button class="btn" onclick="connectTestAccount('youtube')">Add test YouTube channel</button>
          <button class="btn" onclick="connectTestAccount('instagram')">Add test Instagram account</button>
        </div>
      </div>
    `;
    return;
  }

  let fallbackShown = false;
  const cards = accounts.map(acc => {
    const isBrowserMode = acc.upload_mode === 'browser';
    const status = accountStatusLine(acc);
    const platform = platformLabel(acc.platform);
    const loginUrl = ACCOUNT_LOGIN_URLS[acc.platform] || ACCOUNT_LOGIN_URLS.instagram;
    const dailyLimit = acc.daily_post_limit || 4;
    const creators = acc.streamer_filter || 'All creators';
    const showToken = acc.platform === 'instagram' && !isBrowserMode;
    const showFallback = acc.platform === 'youtube' && !fallbackShown;
    if (showFallback) fallbackShown = true;

    const methodField = acc.platform === 'instagram' ? `
      <div class="field-block">
        <span class="field-label" id="acc-method-${acc.id}">Upload method</span>
        <div class="seg-group" role="group" aria-labelledby="acc-method-${acc.id}">
          <button type="button" class="seg-option" aria-pressed="${!isBrowserMode}" ${isBrowserMode ? `onclick="toggleAccountUploadMode('${acc.id}', '${acc.upload_mode || 'graph'}')"` : ''}>Graph API</button>
          <button type="button" class="seg-option" aria-pressed="${isBrowserMode}" ${isBrowserMode ? '' : `onclick="toggleAccountUploadMode('${acc.id}', '${acc.upload_mode || 'graph'}')"`}>Browser session</button>
        </div>
        <span class="hint-faint">Graph API uses your access token. Browser session posts through your signed-in Chrome.</span>
      </div>
    ` : '';

    const fallbackField = showFallback ? `
      <div class="field-block">
        <label class="switch-row" for="yt-browser-fallback">
          <input type="checkbox" role="switch" id="yt-browser-fallback" class="switch-input" ${fallbackOn ? 'checked' : ''}
                 onchange="toggleYoutubeFallback(this.checked)">
          <span class="switch-track" aria-hidden="true"></span>
          <span>Browser fallback after API quota</span>
        </label>
        <span class="hint-faint">When the API quota runs out, upload through Chrome instead. Needs a signed-in Chrome session.</span>
      </div>
    ` : '';

    return `
    <article class="account-card" aria-labelledby="acc-title-${acc.id}">
      <header class="account-head">
        <h3 class="heading-card account-title" id="acc-title-${acc.id}">${iconSvg(acc.platform)}<span>${escapeHtml(platform)}</span></h3>
        <p class="text-dim-xs">${escapeHtml(acc.handle)}</p>
      </header>
      <p class="account-status"><span class="status-dot ${status.tone}"></span><span>${escapeHtml(status.text)}</span></p>
      <dl class="detail-list">
        <div class="detail-row"><dt>Daily limit</dt><dd><span class="num">${dailyLimit}</span> posts a day</dd></div>
        <div class="detail-row"><dt>Creators</dt><dd>${escapeHtml(creators)}</dd></div>
        ${showToken ? `<div class="detail-row"><dt>Access token</dt><dd>${acc.permanent ? 'Permanent' : 'Standard'}</dd></div>` : ''}
      </dl>
      ${methodField}
      ${fallbackField}
      <div class="card-actions">
        <button type="button" class="btn" data-id="${acc.id}" data-handle="${escapeHtml(acc.handle)}" data-limit="${dailyLimit}" data-filter="${escapeHtml(acc.streamer_filter || '')}"
                onclick="openEditAccountModal(this.dataset.id, this.dataset.handle, Number(this.dataset.limit), this.dataset.filter)">Edit limits</button>
        <div class="menu-wrap">
          <button type="button" class="btn" id="acc-more-${acc.id}" aria-haspopup="menu" aria-expanded="false" aria-controls="acc-menu-${acc.id}"
                  onclick="toggleAccountMenu('${acc.id}')">More ${iconSvg('chevronDown')}</button>
          <div class="menu-list" id="acc-menu-${acc.id}" role="menu" aria-labelledby="acc-more-${acc.id}" hidden>
            ${showToken ? `<button type="button" class="menu-item" role="menuitem" onclick="closeAccountMenus(true); openUpdateInstagramTokenModal(undefined, '${acc.id}')">Update token</button>` : ''}
            <button type="button" class="menu-item" role="menuitem" title="Opens Chrome with your Clipper session profile. You log in yourself." onclick="closeAccountMenus(true); launchBrowserSession('${loginUrl}')">Open in Chrome</button>
            <div class="menu-rule" role="separator"></div>
            <button type="button" class="menu-item menu-item-danger" role="menuitem" data-id="${acc.id}" data-handle="${escapeHtml(acc.handle)}" onclick="closeAccountMenus(true); deleteAccount(this.dataset.id, this.dataset.handle)">Disconnect</button>
          </div>
        </div>
      </div>
    </article>
  `}).join('');

  container.innerHTML = `
    ${topRow}
    <div class="accounts-grid">${cards}</div>
  `;
}

function openEditAccountModal(id, handle, dailyLimit, streamerFilter) {
  const modal = mountModal('edit-account-modal');
  modal.innerHTML = `
    <div class="modal-dialog">
      <div class="modal-header">
        <h3>Edit account · ${escapeHtml(handle)}</h3>
        ${modalCloseButton('closeEditAccountModal()')}
      </div>
      <div class="modal-body">
        <div class="col-gap3">
          <div class="form-group">
            <label for="edit-daily-limit">Daily upload limit (posts per day)</label>
            <input type="number" id="edit-daily-limit" value="${dailyLimit || 4}" min="1" max="50">
            <span class="hint-faint">Adjust based on your quota (e.g. 6 to 12+ for active channels).</span>
          </div>
          <div class="form-group">
            <label for="edit-streamer-filter">Streamer routing filter</label>
            <input type="text" id="edit-streamer-filter" value="${escapeHtml(streamerFilter || '')}" placeholder="e.g. kaicenat, ishowspeed (leave blank for all)">
            <span class="hint-faint">Leave blank to automatically route all clips from all streamers.</span>
          </div>
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn" onclick="closeEditAccountModal()">Cancel</button>
        <button class="btn primary" onclick="saveAccountEdit('${id}')">Save changes</button>
      </div>
    </div>
  `;
  showModal(modal, closeEditAccountModal);
}

function closeEditAccountModal() {
  hideModal(document.getElementById('edit-account-modal'));
}

async function saveAccountEdit(id) {
  const daily_post_limit = Number(document.getElementById('edit-daily-limit').value) || 4;
  const streamer_filter = document.getElementById('edit-streamer-filter').value.trim() || null;

  const res = await fetchJson('/api/accounts/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id,
      daily_post_limit,
      streamer_filter
    })
  });

  if (res && res.ok) {
    closeEditAccountModal();
    renderAccounts(document.getElementById('main-content'));
  } else {
    showError('Could not update the account. Check the details and try again.', res?.error);
  }
}

async function toggleAccountUploadMode(accountId, currentMode) {
  const newMode = currentMode === 'browser' ? 'graph' : 'browser';
  const res = await fetchJson('/api/accounts/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: accountId, upload_mode: newMode })
  });
  if (res && res.ok) {
    renderAccounts(document.getElementById('main-content'));
  } else {
    showError('Could not change the publishing mode. Try again.', res?.error);
  }
}

async function toggleYoutubeFallback(enabled) {
  const res = await fetchJson('/api/settings/youtube-fallback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: !!enabled })
  });
  if (!res || res.ok !== true) {
    showError('Could not save the YouTube browser fallback setting. Try again.', res?.error);
    const box = document.getElementById('yt-browser-fallback');
    if (box) box.checked = !enabled;
  }
}

async function launchBrowserSession(url = 'https://www.instagram.com/') {
  const isYoutube = String(url).includes('studio.youtube.com');
  const isTiktok = String(url).includes('tiktok.com');
  const res = await fetchJson('/api/browser/launch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url })
  });
  if (res && res.ok) {
    const site = isYoutube ? 'YouTube Studio' : (isTiktok ? 'TikTok' : 'Instagram');
    showToast(`Chrome is open with your Clipper session profile. Log in to ${site} in that window yourself.`, 'info', 10000);
  } else {
    showError('Could not open the Chrome session. Check that Google Chrome is installed and try again.', res?.error);
  }
}

// Modal State and Handlers
let modalPlatform = 'youtube';

function openConnectModal() {
  const modal = mountModal('connect-modal');
  renderModalContent();
  showModal(modal, closeConnectModal);
}

function closeConnectModal() {
  hideModal(document.getElementById('connect-modal'));
}

function switchModalPlatform(platform) {
  modalPlatform = platform;
  renderModalContent();
}

function renderModalContent() {
  const modal = document.getElementById('connect-modal');
  if (!modal) return;

  modal.innerHTML = `
    <div class="modal-dialog">
      <div class="modal-header">
        <h3>Connect account</h3>
        ${modalCloseButton('closeConnectModal()')}
      </div>
      <div class="modal-body">
        <div class="platform-pill-group">
          <button class="platform-pill ${modalPlatform === 'youtube' ? 'active' : ''}" onclick="switchModalPlatform('youtube')">YouTube Shorts</button>
          <button class="platform-pill ${modalPlatform === 'instagram' ? 'active' : ''}" onclick="switchModalPlatform('instagram')">Instagram Reels</button>
        </div>

        ${modalPlatform === 'youtube' ? `
          <!-- YouTube Connection -->
          <div class="col-gap3">
            <div class="callout-spike">
              <strong class="tone-spike">Option 1: sign in with Google</strong><br>
              Enter your Google Cloud OAuth Client ID & Secret to authorize with Google directly.
            </div>
            <div class="form-group">
              <label for="yt-client-id">Client ID</label>
              <input type="text" id="yt-client-id" placeholder="e.g. 123456789.apps.googleusercontent.com">
            </div>
            <div class="form-group">
              <label for="yt-client-secret">Client secret</label>
              <input type="password" id="yt-client-secret" placeholder="Your Google OAuth Client Secret">
            </div>
            <button class="btn primary" onclick="startYouTubeOAuth()">Authorize with Google</button>

            <div class="or-divider">— OR USE TEST SANDBOX —</div>

            <button class="btn" onclick="connectTestAccount('youtube')">Connect One-Click Test YouTube Channel</button>
          </div>
        ` : `
          <!-- Instagram Connection -->
          <div class="col-gap3">
            <div class="callout-guest">
              <strong class="tone-guest">Meta Graph API (Creator / Business)</strong><br>
              Connect using your Instagram User ID and Long-Lived Access Token.
            </div>
            <div class="form-group">
              <label for="ig-handle">Instagram handle</label>
              <input type="text" id="ig-handle" placeholder="@myreelschannel">
            </div>
            <div class="form-group">
              <label for="ig-user-id">Instagram user ID</label>
              <input type="text" id="ig-user-id" placeholder="e.g. 17841400000000000">
            </div>
            <div class="form-group">
              <label for="ig-access-token">Page access token</label>
              <input type="password" id="ig-access-token" placeholder="EAABwz...">
            </div>
            <button class="btn primary" onclick="submitInstagramAccount()">Connect Instagram account</button>

            <div class="or-divider">— OR USE TEST SANDBOX —</div>

            <button class="btn" onclick="connectTestAccount('instagram')">Connect test Instagram account</button>
          </div>
        `}

        <div class="section-top-rule">
          <div class="form-group">
            <label for="acc-streamer-filter">Streamer routing filter (optional)</label>
            <input type="text" id="acc-streamer-filter" placeholder="e.g. kaicenat, ishowspeed (leave blank for all)">
            <span class="hint-faint">Only clips from these streamers will be routed to this account.</span>
          </div>
          <div class="form-group">
            <label for="acc-daily-limit">Daily upload limit</label>
            <input type="number" id="acc-daily-limit" value="4" min="1" max="12">
          </div>
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn" onclick="closeConnectModal()">Cancel</button>
      </div>
    </div>
  `;
  decorateModal(modal);
}

async function startYouTubeOAuth() {
  const clientId = document.getElementById('yt-client-id').value.trim();
  const clientSecret = document.getElementById('yt-client-secret').value.trim();

  if (!clientId || !clientSecret) {
    showError('Enter both the Google client ID and client secret.');
    return;
  }

  const res = await fetchJson('/api/accounts/oauth/youtube', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId, clientSecret })
  });

  if (res && res.authUrl) {
    window.location.href = res.authUrl;
  } else {
    showError('Could not create the Google authorization link. Check the client ID and secret and try again.', res?.error);
  }
}

async function submitInstagramAccount() {
  const handle = document.getElementById('ig-handle').value.trim();
  const igUserId = document.getElementById('ig-user-id').value.trim();
  const accessToken = document.getElementById('ig-access-token').value.trim();
  const streamerFilter = document.getElementById('acc-streamer-filter')?.value.trim() || null;
  const dailyLimit = Number(document.getElementById('acc-daily-limit')?.value) || 4;

  if (!handle || !igUserId || !accessToken) {
    showError('Enter the handle, Instagram user ID and access token.');
    return;
  }

  const res = await fetchJson('/api/accounts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      platform: 'instagram',
      handle: handle.startsWith('@') ? handle : `@${handle}`,
      account_name: handle,
      streamer_filter: streamerFilter,
      daily_post_limit: dailyLimit,
      credentials: { igUserId, accessToken }
    })
  });

  if (res && res.ok) {
    closeConnectModal();
    renderAccounts(document.getElementById('main-content'));
  } else {
    showError('Could not connect the Instagram account. Check the token and try again.', res?.error);
  }
}

async function connectTestAccount(platform) {
  const randomSuffix = Math.floor(100 + Math.random() * 900);
  const handle = platform === 'youtube' ? `@ClipperTestYT_${randomSuffix}` : `@ClipperReels_${randomSuffix}`;
  const streamerFilter = document.getElementById('acc-streamer-filter')?.value.trim() || null;
  const dailyLimit = Number(document.getElementById('acc-daily-limit')?.value) || 4;

  const res = await fetchJson('/api/accounts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      platform,
      handle,
      account_name: `${platform === 'youtube' ? 'YouTube' : 'Instagram'} Sandbox account`,
      streamer_filter: streamerFilter,
      daily_post_limit: dailyLimit,
      credentials: { dryRun: true }
    })
  });

  if (res && res.ok) {
    closeConnectModal();
    if (activeTab === 'accounts') {
      renderAccounts(document.getElementById('main-content'));
    } else {
      loadCurrentTab();
    }
  } else {
    showError('Could not connect the test account. Try again.', res?.error);
  }
}

async function deleteAccount(id, handle) {
  if (!confirm(`Disconnect ${handle}?`)) return;
  const res = await fetchJson('/api/accounts/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id })
  });

  if (res && res.ok) {
    renderAccounts(document.getElementById('main-content'));
  } else {
    showError('Could not disconnect the account. Try again.', res?.error);
  }
}


async function renderBounties(container, renderId) {
  const data = await fetchJson('/api/campaigns');
  if (renderId && renderId !== currentTabRenderId) return;
  if (activeTab !== 'bounties') return;
  const campaigns = data?.campaigns || [];
  window._campaignsCache = campaigns;
  try { window._accountsCache = ((await fetchJson('/api/accounts')) || {}).accounts || []; } catch {}

  const sessionStatus = data?.crLoginExpired ? `
    <div class="banner-spike">
      <div class="row-center">
        <span class="dot-spike"></span>
        <span class="status-text-spike">Content Rewards: login expired</span>
        <span class="text-dim-xs">• The last submission was refused (401). Sign in to Content Rewards in Antigravity's browser, then sync.</span>
      </div>
      <button class="btn primary btn-slim-xs" onclick="syncContentRewardsSession(event)">Sync from browser</button>
    </div>
  ` : data?.crSessionActive ? `
    <div class="banner-ok">
      <div class="row-center">
        <span class="dot-ok"></span>
        <span class="status-text-ok">Content Rewards: connected</span>
        <span class="text-dim-xs">• Clips are submitted automatically within 30 minutes</span>
      </div>
      <div class="row-gap2">
        <button class="btn btn-slim-xs" onclick="testContentRewardsConnection(event)">Test connection</button>
        <button class="btn btn-slim-xs" title="Refreshes the saved Content Rewards login" onclick="syncContentRewardsSession(event)">Refresh login</button>
      </div>
    </div>
  ` : `
    <div class="banner-spike">
      <div class="row-center">
        <span class="dot-spike"></span>
        <span class="status-text-spike">Content Rewards: sign-in needed</span>
        <span class="text-dim-xs">• Link your browser session to submit clips automatically</span>
      </div>
      <button class="btn primary btn-slim-xs" onclick="syncContentRewardsSession(event)">Sync from browser</button>
    </div>
  `;

  const topRow = `
    <div class="bar-between-mb4">
      <div>
        <h3 class="heading-section">Campaigns (${campaigns.length})</h3>
        <p class="text-dim-xs">Submit published clips to Discord, Whop and Content Rewards automatically.</p>
      </div>
      <div class="row-gap2">
        <button class="btn" title="Read your joined campaigns from Content Rewards and add the ones Distro does not have yet" onclick="openJoinedModal()">Sync joined campaigns</button>
        <button class="btn primary" onclick="openCampaignModal()">+ Add Campaign</button>
      </div>
    </div>
    ${sessionStatus}
  `;

  if (campaigns.length === 0) {
    container.innerHTML = `
      ${topRow}
      <div class="well">
        <h3>No campaigns yet</h3>
        <p class="note-centered">
          Add a campaign (a Discord webhook, a Whop bounty or your own endpoint) and published clips are submitted to it automatically.
        </p>
        <div class="actions-center">
          <button class="btn primary" onclick="openCampaignModal()">+ Add Campaign</button>
        </div>
      </div>
    `;
    return;
  }

  const cards = campaigns.map(c => {
    const isOn = c.is_active !== 0;
    const earnings = c.est_earnings == null
      ? ''
      : `<span title="Views / 1000 x the campaign rate (estimate)">Est. earnings: <strong class="tone-ok">$${Number(c.est_earnings).toFixed(2)}</strong></span>`;
    return `
    <div class="card${isOn ? '' : ' card-off'}">
      <div class="card-header">
        <div>
          <h4 class="heading-card">${escapeHtml(c.name)}</h4>
          <span class="text-dim-xs">${platformLabel(c.platform_type)} &middot; ${c.kind === 'brand' ? 'Brand (clips I make for it)' : 'Streamer'}</span>
        </div>
        <span class="badge published">${c.platform_type}</span>
      </div>
      <p class="text-dim-break">${escapeHtml(c.endpoint_url)}</p>
      <div class="note-faint-sm">
        ${c.kind === 'brand'
          ? 'Gets only clips tagged for this campaign in Clipper'
          : `Streamer filter: <strong class="tone-spike">${escapeHtml(c.streamer_filter || 'All streamers')}</strong>`}
      </div>
      ${(c.account_ids || []).length ? `<div class="note-faint-sm">Posts to: <strong>${escapeHtml(campaignAccountLabels(c.account_ids))}</strong>${c.dedicated ? ' (only this campaign\'s clips)' : ''}</div>` : ''}
      ${c.comment_text ? `<div class="note-faint-sm">Comment after posting: <em>${escapeHtml(c.comment_text)}</em></div>` : ''}
      <div class="campaign-results">
        <span>Clips submitted: <strong>${formatNumber(c.submitted_count || 0)}</strong></span>
        <span>Views: <strong>${formatNumber(c.total_views || 0)}</strong></span>
        ${earnings}
      </div>
      <div class="campaign-switch-row">
        <label class="switch-row" for="camp-on-${escapeHtml(c.id)}">
          <input type="checkbox" role="switch" id="camp-on-${escapeHtml(c.id)}" class="switch-input" ${isOn ? 'checked' : ''}
                 onchange="toggleCampaignActive('${escapeHtml(c.id)}', this.checked)">
          <span class="switch-track" aria-hidden="true"></span>
          <span>${isOn ? 'On' : 'Off'}</span>
        </label>
        ${isOn ? '' : '<span class="text-dim-xs campaign-off-note">Off: no new submissions</span>'}
      </div>
      ${c.submissions_closed ? `<div class="text-xs tone-spike campaign-closed-note">Submissions closed on Content Rewards${c.closed_seen_at ? `: switched off ${escapeHtml(formatRulesDate(c.closed_seen_at))}` : ''}</div>` : ''}
      ${c.kind === 'brand' || !String(c.payload_template || '').match(/[0-9a-f]{8}-[0-9a-f]{4}-/i) ? '' : `<div class="campaign-rules-row text-dim-xs">
        <span id="camp-rules-status-${escapeHtml(c.id)}">${c.rules_fetched_at ? `Rules read ${escapeHtml(formatRulesDate(c.rules_fetched_at))}${c.rules_text ? ` (${formatNumber(c.rules_text.length)} characters)` : ' (no rules text found)'}` : 'Rules not read yet'}${(c.channel_handles || []).length ? ` &middot; channel: ${escapeHtml(c.channel_handles.join(', '))}` : ''}</span>
        <button class="btn btn-tight" id="camp-rules-btn-${escapeHtml(c.id)}" title="Read this campaign's page and rules again" onclick="refreshCampaignRules('${escapeHtml(c.id)}')">Refresh rules</button>
      </div>`}
      <div class="footer-between">
        <span class="text-xs ${c.has_auth ? 'tone-ok' : 'tone-faint'}">${c.has_auth ? `${iconSvg('check')} Token saved` : 'No token'}</span>
        <div class="row-gap2">
          <button class="btn btn-tight" onclick="openCampaignSubmissions('${escapeHtml(c.id)}')">Submissions</button>
          <button class="btn btn-tight" onclick="editCampaign('${escapeHtml(c.id)}')">Edit</button>
          <button class="btn danger btn-tight" onclick="deleteCampaign('${c.id}', '${escapeHtml(c.name)}')">Delete</button>
        </div>
      </div>
    </div>
  `;
  }).join('');

  container.innerHTML = `
    ${topRow}
    <div class="grid-cards">${cards}</div>
  `;
}

// The one place a campaign is saved from a switch: every stored field goes back, so it never wipes the others.
// A null token keeps the saved one (the server keeps it when none is sent).
function campaignPayload(c, overrides = {}) {
  return {
    id: c.id,
    platform_type: c.platform_type,
    name: c.name,
    endpoint_url: c.endpoint_url,
    streamer_filter: c.streamer_filter || null,
    kind: c.kind === 'brand' ? 'brand' : 'streamer',
    creator_handle: c.creator_handle || null,
    auth_token: null,
    payload_template: c.payload_template || null,
    payout_per_view: c.payout_per_view || 0,
    is_active: c.is_active === 0 ? 0 : 1,
    ...overrides
  };
}

function campaignAccountLabels(ids) {
  const accs = window._accountsCache || [];
  return (ids || []).map(id => {
    const a = accs.find(x => x.id === id);
    return a ? `${a.handle || a.account_name || id} (${a.platform})` : id;
  }).join(', ');
}

function formatRulesDate(iso) {
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

async function refreshCampaignRules(id) {
  const btn = document.getElementById(`camp-rules-btn-${id}`);
  const status = document.getElementById(`camp-rules-status-${id}`);
  if (btn) btn.disabled = true;
  if (status) status.textContent = 'Reading the campaign page and its rules. This takes up to a minute.';
  const res = await fetchJson('/api/campaigns/refresh-rules', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id })
  });
  if (!(res && res.ok)) showError('Could not refresh the rules.', res?.reason || res?.error);
  else if (res.switched_off) showToast('Submissions are closed: the campaign was switched off.', 'ok');
  else showToast(res.rules_chars ? 'Rules refreshed.' : 'Page read, but no rules text was found.', 'ok');
  renderBounties(document.getElementById('main-content'));
}

async function toggleCampaignActive(id, on) {
  const c = window._campaignsCache?.find(x => x.id === id);
  if (!c) return;
  const res = await fetchJson('/api/campaigns', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(campaignPayload(c, { is_active: on ? 1 : 0 }))
  });
  if (!(res && res.ok)) showError('Could not change the campaign. Try again.', res?.error);
  renderBounties(document.getElementById('main-content'));
}

function submissionStatusLabel(s) {
  if (s === 'submitted') return 'Submitted';
  if (s === 'failed') return 'Failed';
  if (s === 'rejected') return 'Rejected';
  return 'Pending';
}

async function openCampaignSubmissions(id) {
  const modal = mountModal('campaign-submissions-modal');
  modal.innerHTML = `
    <div class="modal-dialog">
      <div class="modal-header">
        <h3>Submissions</h3>
        ${modalCloseButton('closeCampaignSubmissions()')}
      </div>
      <div class="modal-body"><p class="text-dim-xs">Loading</p></div>
    </div>
  `;
  showModal(modal, closeCampaignSubmissions);
  const data = await fetchJson(`/api/campaigns/submissions?id=${encodeURIComponent(id)}`);
  if (!document.getElementById('campaign-submissions-modal')) return;
  const rows = data?.submissions || [];
  const body = !data?.ok
    ? '<p class="text-dim-xs">Could not load the submissions. Try again.</p>'
    : rows.length === 0
      ? '<p class="text-dim-xs">Nothing has been submitted to this campaign yet.</p>'
      : `<div class="submissions-wrap"><table class="submissions-table">
          <thead><tr><th>Clip</th><th>When</th><th>Platform</th><th>Link</th><th>Status</th><th>Views</th></tr></thead>
          <tbody>${rows.map(r => `
            <tr>
              <td>${escapeHtml(r.clip_name || '-')}</td>
              <td>${r.submitted_at ? escapeHtml(formatTime(r.submitted_at)) : '-'}</td>
              <td>${escapeHtml(r.platform || '-')}</td>
              <td>${/^https?:\/\//.test(r.live_url || '') ? `<a href="${escapeHtml(r.live_url)}" target="_blank" rel="noopener noreferrer">Open</a>` : '-'}</td>
              <td>${escapeHtml(submissionStatusLabel(r.status))}${r.yt_state === 'removed' ? ' (Removed by YouTube)' : ''}</td>
              <td>${formatNumber(r.views || 0)}</td>
            </tr>`).join('')}</tbody>
        </table></div>`;
  modal.innerHTML = `
    <div class="modal-dialog">
      <div class="modal-header">
        <h3>Submissions: ${escapeHtml(data?.campaign?.name || '')}</h3>
        ${modalCloseButton('closeCampaignSubmissions()')}
      </div>
      <div class="modal-body">${body}</div>
      <div class="modal-footer"><button class="btn" onclick="closeCampaignSubmissions()">Close</button></div>
    </div>
  `;
  decorateModal(modal);
}

function closeCampaignSubmissions() {
  hideModal(document.getElementById('campaign-submissions-modal'));
}

function editCampaign(id) {
  const c = window._campaignsCache?.find(x => x.id === id);
  if (c) openCampaignModal(c);
}

async function testContentRewardsConnection(evt) {
  const btn = evt?.target;
  const orig = btn ? btn.innerText : 'Test connection';
  if (btn) {
    btn.innerText = 'Testing';
    btn.disabled = true;
  }
  try {
    const res = await fetchJson('/api/campaigns/test-connection', { method: 'POST' });
    if (res && res.ok) {
      showToast(`Content Rewards API connected. Active submissions: ${res.submissionsCount}.`, 'ok');
    } else {
      showError('Could not connect to the Content Rewards API. Check the session and endpoint and try again.', res?.error);
    }
  } catch (e) {
    showError('Could not test the Content Rewards connection. Try again.', e.message);
  } finally {
    if (btn) {
      btn.innerText = orig;
      btn.disabled = false;
    }
  }
}

async function syncContentRewardsSession(evt) {
  const btn = evt?.target;
  const orig = btn ? btn.innerText : 'Sync session';
  if (btn) {
    btn.innerText = 'Syncing';
    btn.disabled = true;
  }
  try {
    const res = await fetchJson('/api/campaigns/sync-session', { method: 'POST' });
    if (res && res.ok && res.synced) {
      showToast('Content Rewards session synced from the local browser profile.', 'ok');
      renderBounties(document.getElementById('main-content'));
    } else {
      showError('No active Content Rewards session found in the browser. Log in to Content Rewards in the Antigravity browser and try again.');
    }
  } catch (e) {
    showError('Could not sync the Content Rewards session. Try again.', e.message);
  } finally {
    if (btn) {
      btn.innerText = orig;
      btn.disabled = false;
    }
  }
}

// ---- Sync joined campaigns: reads the Content Rewards page through Distro's Chrome, adds the ticked ones ----
function closeJoinedModal() {
  hideModal(document.getElementById('joined-modal'), true);
}

function joinedModalShell(body, footer) {
  const modal = document.getElementById('joined-modal');
  if (!modal) return;
  modal.innerHTML = `
    <div class="modal-dialog">
      <div class="modal-header">
        <h3>Sync joined campaigns</h3>
        ${modalCloseButton('closeJoinedModal()')}
      </div>
      <div class="modal-body">${body}</div>
      <div class="modal-footer">${footer}</div>
    </div>`;
  decorateModal(modal);
}

async function openJoinedModal() {
  const modal = mountModal('joined-modal');
  showModal(modal, closeJoinedModal);
  joinedModalShell('<p class="text-dim-xs" role="status">Reading your joined campaigns and their rules from Content Rewards. This can take 1 to 2 minutes.</p>',
    '<button class="btn" onclick="closeJoinedModal()">Cancel</button>');
  const data = await fetchJson('/api/campaigns/joined');
  if (!document.getElementById('joined-modal')) return;
  const rows = data?.joined || [];
  window._joinedRows = rows;
  const changes = data?.refreshed || [];
  const switchedOff = changes.filter(x => x.switchedOff).map(x => x.name);
  if (changes.length) renderBounties(document.getElementById('main-content'));
  if (switchedOff.length) showToast(`Submissions closed, switched off: ${switchedOff.join(', ')}.`, 'ok');
  if (!data || (!rows.length)) {
    const why = data?.reason || (data ? `Nothing new: all ${data.total_joined ?? 0} joined campaigns are already in Distro.` : 'Could not reach Distro.');
    joinedModalShell(`<p class="text-dim-xs" role="status">${escapeHtml(why)}</p>`, '<button class="btn" onclick="closeJoinedModal()">Close</button>');
    return;
  }
  const list = rows.map((r, i) => `
    <div class="chip-raised joined-row">
      <label class="row-gap2">
        <input type="checkbox" id="joined-tick-${i}" aria-label="Add ${escapeHtml(r.name)}" disabled onchange="joinedUpdateAddButton()">
        <strong>${escapeHtml(r.name)}</strong>
      </label>
      ${r.submissions_closed ? '<div class="text-xs tone-spike">Submissions closed on Content Rewards: cannot be added</div>' : ''}
      <div class="text-dim-xs">${r.rules_found ? `Rules found (${formatNumber(r.rules_chars)} characters)` : 'No rules found on the page'}${r.filter_from === 'channel links' ? ' &middot; streamer taken from the channel links' : ''}</div>
      <div class="text-dim-xs">${escapeHtml(r.organization || 'Unknown organisation')} &middot; ${escapeHtml((r.platforms || []).join(', ') || 'platforms not shown')}</div>
      <div class="form-group">
        <label for="joined-kind-${i}">Campaign kind</label>
        <select id="joined-kind-${i}" onchange="joinedFilterChanged(${i})">
          <option value="streamer" selected>Streamer</option>
          <option value="brand">Brand (clips I make for it)</option>
        </select>
      </div>
      <div class="form-group" id="joined-filter-wrap-${i}">
        <label for="joined-filter-${i}">Streamer filter</label>
        <input type="text" id="joined-filter-${i}" value="${escapeHtml(r.streamer_filter || '')}" placeholder="type a streamer, e.g. kaicenat" oninput="joinedFilterChanged(${i})">
        ${r.no_streamer ? `<div class="text-dim-xs" id="joined-note-${i}">${escapeHtml(r.note)}</div>` : ''}
      </div>
    </div>`).join('');
  joinedModalShell(`
    <p class="text-dim-xs">${rows.length} joined campaign${rows.length === 1 ? '' : 's'} not yet in Distro (${data.configured} configured). A streamer campaign needs a streamer filter before you can tick it. A brand campaign needs no filter and gets only the clips you make for it in Clipper.</p>
    <div class="col-gap3">${list}</div>`,
    '<button class="btn" onclick="closeJoinedModal()">Cancel</button><button class="btn primary" id="joined-add-btn" onclick="addSelectedJoined()" disabled>Add selected</button>');
  rows.forEach((_, i) => joinedFilterChanged(i));
}

function joinedFilterChanged(i) {
  const filter = document.getElementById(`joined-filter-${i}`)?.value.trim();
  const brand = document.getElementById(`joined-kind-${i}`)?.value === 'brand';
  const wrap = document.getElementById(`joined-filter-wrap-${i}`);
  if (wrap) wrap.hidden = brand;
  const tick = document.getElementById(`joined-tick-${i}`);
  if (!tick) return;
  const closed = !!(window._joinedRows || [])[i]?.submissions_closed;
  const ok = !closed && (brand || !!filter);
  tick.disabled = !ok;
  if (!ok) tick.checked = false;
  joinedUpdateAddButton();
}

function joinedUpdateAddButton() {
  const btn = document.getElementById('joined-add-btn');
  if (!btn) return;
  const n = (window._joinedRows || []).filter((_, i) => document.getElementById(`joined-tick-${i}`)?.checked).length;
  btn.disabled = n === 0;
  btn.textContent = n ? `Add selected (${n})` : 'Add selected';
}

async function addSelectedJoined() {
  const rows = window._joinedRows || [];
  const picked = rows.map((r, i) => ({ r, i })).filter(({ i }) => document.getElementById(`joined-tick-${i}`)?.checked);
  const btn = document.getElementById('joined-add-btn');
  if (btn) btn.disabled = true;
  let added = 0;
  const failed = [];
  for (const { r, i } of picked) {
    const kind = document.getElementById(`joined-kind-${i}`)?.value === 'brand' ? 'brand' : 'streamer';
    const streamer_filter = kind === 'brand' ? '' : document.getElementById(`joined-filter-${i}`).value.trim();
    if (kind === 'streamer' && !streamer_filter) { failed.push(r.name); continue; }
    // The same add path as "+ Add Campaign": POST /api/campaigns.
    const res = await fetchJson('/api/campaigns', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...r.add, kind, streamer_filter })
    });
    if (res && res.ok) added++; else failed.push(r.name);
  }
  if (failed.length) showError(`Could not add: ${failed.join(', ')}.`);
  if (added) showToast(`${added} campaign${added === 1 ? '' : 's'} added.`, 'ok');
  closeJoinedModal();
  renderBounties(document.getElementById('main-content'));
}

async function openCampaignModal(existing = null) {
  try {
    const accRes = await fetchJson('/api/accounts');
    window._accountsCache = (accRes && accRes.accounts) || [];
  } catch { window._accountsCache = window._accountsCache || []; }
  const chosenAccounts = new Set((existing?.account_ids || []).map(String));
  const accountBoxes = (window._accountsCache || []).map(a => `
              <label class="switch-row"><input type="checkbox" class="camp-account-box" value="${escapeHtml(a.id)}" ${chosenAccounts.has(String(a.id)) ? 'checked' : ''}> ${escapeHtml(a.handle || a.account_name || a.id)} (${escapeHtml(a.platform)})</label>`).join('') || '<span class="text-dim-xs">No accounts yet.</span>';
  const modal = mountModal('campaign-modal');
  modal.innerHTML = `
    <div class="modal-dialog">
      <div class="modal-header">
        <h3>${existing ? 'Edit' : 'Add'} campaign</h3>
        ${modalCloseButton('closeCampaignModal()')}
      </div>
      <div class="modal-body">
        <div class="col-gap3">
          <input type="hidden" id="camp-id" value="${existing ? escapeHtml(existing.id) : ''}">
          <input type="hidden" id="camp-is-active" value="${existing && existing.is_active === 0 ? 0 : 1}">
          <input type="hidden" id="camp-kind" value="${existing?.kind === 'brand' ? 'brand' : 'streamer'}">
          <input type="hidden" id="camp-payout" value="${existing?.payout_per_view ? escapeHtml(String(existing.payout_per_view)) : 0}">
          <details class="chip-raised">
            <summary class="link-spike">Quick import: paste a cURL command from Chrome</summary>
            <div class="stack-gap2-top">
              <textarea id="camp-curl-input" aria-label="cURL command from Chrome" rows="3" placeholder="Right-click submission request in Chrome Network tab -> Copy as cURL, then paste here..." class="curl-input"></textarea>
              <button class="btn btn-start-xs" type="button" onclick="parseAndApplyCurl()">Parse & Auto-Fill Form</button>
            </div>
          </details>

          <div class="form-group">
            <label for="camp-platform">Campaign platform type</label>
            <select id="camp-platform">
              <option value="webhook" ${existing?.platform_type === 'webhook' ? 'selected' : ''}>Custom Webhook / Content Rewards HTTP</option>
              <option value="discord" ${existing?.platform_type === 'discord' ? 'selected' : ''}>Discord webhook</option>
              <option value="whop" ${existing?.platform_type === 'whop' ? 'selected' : ''}>Whop Bounty API</option>
            </select>
          </div>
          <div class="form-group">
            <label for="camp-name">Campaign name</label>
            <input type="text" id="camp-name" value="${existing ? escapeHtml(existing.name) : ''}" placeholder="e.g. Kai Cenat $50k Clip Bounty">
          </div>
          <div class="form-group">
            <label for="camp-url">Submission endpoint or webhook URL</label>
            <input type="text" id="camp-url" value="${existing ? escapeHtml(existing.endpoint_url) : ''}" placeholder="https://discord.com/api/webhooks/... or https://api.contentrewards.com/...">
          </div>
          <div class="form-group">
            <label for="camp-auth-token">Auth or session cookie (optional)</label>
            <input type="password" id="camp-auth-token" placeholder="${existing?.has_auth ? '(Leave blank to keep existing encrypted session)' : 'Bearer eyJ... or __Host-cr-access-token=...'}">
          </div>
          <div class="form-group"${existing?.kind === 'brand' ? ' hidden' : ''}>
            <label for="camp-streamer">Streamer filter (optional)</label>
            <input type="text" id="camp-streamer" value="${existing?.streamer_filter ? escapeHtml(existing.streamer_filter) : ''}" placeholder="e.g. kaicenat (leave blank to submit all clips)">
          </div>
          <div class="form-group">
            <label for="camp-creator-handle">Creator handle or claim ID</label>
            <input type="text" id="camp-creator-handle" value="${existing?.creator_handle ? escapeHtml(existing.creator_handle) : ''}" placeholder="@myclipperprofile">
          </div>
          <div class="form-group">
            <label>Post to</label>
            <div class="col-gap2" id="camp-accounts">${accountBoxes}</div>
            <span class="text-dim-xs">Tick none to use every account as before.</span>
            <label class="switch-row"><input type="checkbox" id="camp-dedicated" ${existing && existing.account_ids?.length ? (existing.dedicated ? 'checked' : '') : 'checked'}> Only this campaign's clips go to these accounts</label>
          </div>
          <div class="form-group">
            <label for="camp-comment">Comment to post after publishing (optional)</label>
            <textarea id="camp-comment" rows="2" maxlength="2200" placeholder="e.g. she's AI btw. you can make your own on creatorinseconds.com">${existing?.comment_text ? escapeHtml(existing.comment_text) : ''}</textarea>
            <span class="text-dim-xs">Instagram (API) posts it for you; pin it by hand. TikTok shows it in the queue to copy.</span>
          </div>
          <input type="hidden" id="camp-payload-template" value="${existing?.payload_template ? escapeHtml(typeof existing.payload_template === 'string' ? existing.payload_template : JSON.stringify(existing.payload_template)) : ''}">
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn" onclick="closeCampaignModal()">Cancel</button>
        <button class="btn primary" onclick="submitCampaign()">Save campaign</button>
      </div>
    </div>
  `;
  showModal(modal, closeCampaignModal);
}

function parseAndApplyCurl() {
  const curlText = document.getElementById('camp-curl-input')?.value.trim();
  if (!curlText) {
    showError('Paste a cURL command from Chrome DevTools first.');
    return;
  }

  // 1. Extract endpoint URL
  const urlMatch = curlText.match(/curl\s+(?:'([^']+)'|"([^"]+)"|([^\s\\]+))/);
  const endpoint = urlMatch ? (urlMatch[1] || urlMatch[2] || urlMatch[3]) : null;
  if (endpoint) {
    document.getElementById('camp-url').value = endpoint;
    const nameInput = document.getElementById('camp-name');
    if (!nameInput.value) {
      try {
        const host = new URL(endpoint).hostname.replace(/^www\./, '');
        nameInput.value = `${host.split('.')[0].toUpperCase()} Bounty Submission`;
      } catch {}
    }
  }

  // 2. Extract Authorization header or Cookie header
  const authMatch = curlText.match(/-H\s+['"][Aa]uthorization:\s*([^'"]+)['"]/);
  if (authMatch && authMatch[1]) {
    document.getElementById('camp-auth-token').value = authMatch[1].trim();
  } else {
    const cookieMatch = curlText.match(/-H\s+['"][Cc]ookie:\s*([^'"]+)['"]/);
    if (cookieMatch && cookieMatch[1]) {
      document.getElementById('camp-auth-token').value = cookieMatch[1].trim();
    }
  }

  // 3. Extract Payload Body (--data-raw, --data, -d)
  const bodyMatch = curlText.match(/(?:--data-raw|--data|-d)\s+['"]([\s\S]*?)['"](?:\s|\\|$)/);
  if (bodyMatch && bodyMatch[1]) {
    try {
      const parsed = JSON.parse(bodyMatch[1]);
      function replaceUrlPlaceholders(obj) {
        for (const k in obj) {
          if (typeof obj[k] === 'string' && /^(https?:\/\/|[a-zA-Z0-9_-]+\.[a-zA-Z]{2,})/.test(obj[k])) {
            obj[k] = '$CLIP_URL';
          } else if (typeof obj[k] === 'object' && obj[k] !== null) {
            replaceUrlPlaceholders(obj[k]);
          }
        }
      }
      replaceUrlPlaceholders(parsed);
      document.getElementById('camp-payload-template').value = JSON.stringify(parsed);
    } catch {
      document.getElementById('camp-payload-template').value = bodyMatch[1].replace(/https?:\/\/[^\s"']+/g, '$CLIP_URL');
    }
  }

  // 4. Set platform type to webhook
  const platformSelect = document.getElementById('camp-platform');
  if (platformSelect) {
    platformSelect.value = 'webhook';
  }

  showToast('cURL command read. Endpoint, auth token and payload template are filled in.', 'ok');
}

function closeCampaignModal() {
  hideModal(document.getElementById('campaign-modal'));
}

async function submitCampaign() {
  const camp_id = document.getElementById('camp-id')?.value.trim() || undefined;
  const platform_type = document.getElementById('camp-platform').value;
  const name = document.getElementById('camp-name').value.trim();
  const endpoint_url = document.getElementById('camp-url').value.trim();
  const streamer_filter = document.getElementById('camp-streamer').value.trim() || null;
  const creator_handle = document.getElementById('camp-creator-handle').value.trim() || null;
  const auth_token = document.getElementById('camp-auth-token')?.value.trim() || null;
  const payload_template = document.getElementById('camp-payload-template')?.value.trim() || null;
  const is_active = document.getElementById('camp-is-active')?.value === '0' ? 0 : 1; // editing never switches a campaign back on
  const payout_per_view = Number(document.getElementById('camp-payout')?.value) || 0; // keeps the saved rate
  const kind = document.getElementById('camp-kind')?.value === 'brand' ? 'brand' : 'streamer'; // editing keeps the kind
  const account_ids = [...document.querySelectorAll('.camp-account-box:checked')].map(b => b.value);
  const dedicated = !!document.getElementById('camp-dedicated')?.checked;
  const comment_text = document.getElementById('camp-comment')?.value.trim() || '';

  if (!name || !endpoint_url) {
    showError('Enter a campaign name and endpoint URL.');
    return;
  }

  const res = await fetchJson('/api/campaigns', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: camp_id,
      platform_type,
      name,
      endpoint_url,
      streamer_filter,
      creator_handle,
      auth_token,
      payload_template,
      payout_per_view,
      is_active,
      kind,
      account_ids,
      dedicated,
      comment_text
    })
  });

  if (res && res.ok) {
    closeCampaignModal();
    renderBounties(document.getElementById('main-content'));
  } else {
    showError('Could not save the campaign. Check the details and try again.', res?.error);
  }
}

async function deleteCampaign(id, name) {
  if (!confirm(`Delete campaign "${name}"?`)) return;
  const res = await fetchJson('/api/campaigns/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id })
  });

  if (res && res.ok) {
    renderBounties(document.getElementById('main-content'));
  } else {
    showError('Could not delete the campaign. Try again.', res?.error);
  }
}

async function renderHooks(container, renderId) {
  const data = await fetchJson('/api/analytics/hooks');
  if (renderId && renderId !== currentTabRenderId) return;
  if (activeTab !== 'hooks') return;
  const rankingsList = data?.rankings || data?.overall_rankings || [];
  if (!rankingsList || rankingsList.length === 0) {
    container.innerHTML = `
      <div class="well">
        <h3>Not enough data yet</h3>
        <p class="text-sm-top">
          Hook analytics require at least a few published clips with tracked views to identify patterns.
        </p>
      </div>
    `;
    return;
  }

  const rankings = rankingsList.map(r => `
    <tr>
      <td><strong class="tone-spike">${escapeHtml(r.hook_template)}</strong></td>
      <td class="num">${r.sample_count}</td>
      <td class="num"><strong>${Number(r.avg_views || 0).toLocaleString()}</strong></td>
      <td class="num">${Number(r.avg_likes || 0).toLocaleString()}</td>
    </tr>
  `).join('');

  container.innerHTML = `
    <div class="panel-box">
      <h3 class="heading-section-gap">Top hook</h3>
      <p class="ok-title">
        ${data.recommendations?.[0] || 'Collecting performance metrics'}
      </p>
    </div>

    <table class="table-view">
      <thead>
        <tr>
          <th>Hook template</th>
          <th>Clips tested</th>
          <th>Avg views</th>
          <th>Avg likes</th>
        </tr>
      </thead>
      <tbody>
        ${rankings}
      </tbody>
    </table>
  `;
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, m => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[m]);
}

function copyToClipboard(text, btn) {
  navigator.clipboard.writeText(text).then(() => {
    const orig = btn.textContent;
    btn.textContent = 'Copied';
    setTimeout(() => { btn.textContent = orig; }, 2000);
  }).catch(() => {
    prompt('Copy this URL:', text);
  });
}

const copyText = copyToClipboard;

function getZonedPartsClient(dateInput, timeZone = 'America/New_York') {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) {
    return { year: 1970, month: 1, day: 1, hour: 0, minute: 0, second: 0, dayOfWeek: 0, timeZoneName: 'ET' };
  }
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hour12: false,
    weekday: 'short',
    timeZoneName: 'short'
  });
  const parts = formatter.formatToParts(d);
  const partMap = {};
  for (const p of parts) {
    partMap[p.type] = p.value;
  }
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dayOfWeek = weekdays.indexOf(partMap.weekday);
  let hour = parseInt(partMap.hour, 10);
  if (hour === 24) hour = 0;

  return {
    year: parseInt(partMap.year, 10),
    month: parseInt(partMap.month, 10),
    day: parseInt(partMap.day, 10),
    hour,
    minute: parseInt(partMap.minute, 10),
    second: parseInt(partMap.second, 10),
    dayOfWeek: dayOfWeek >= 0 ? dayOfWeek : 0,
    timeZoneName: partMap.timeZoneName || 'ET'
  };
}

function formatDualTime(dateInput, timeZone = 'America/New_York') {
  if (!dateInput) {
    return {
      localTime: '-',
      localDate: '-',
      localCombined: '-',
      targetTime: '-',
      targetET: '-',
      targetWithZone: '-',
      combined: '-'
    };
  }
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) {
    return {
      localTime: '-',
      localDate: '-',
      localCombined: '-',
      targetTime: '-',
      targetET: '-',
      targetWithZone: '-',
      combined: '-'
    };
  }

  const localTime = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const localDate = d.toLocaleDateString([], { month: 'short', day: 'numeric' });

  const targetFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZoneName: 'short'
  });

  const targetParts = targetFormatter.formatToParts(d);
  let tHour = '', tMinute = '', tDayPeriod = '', tTz = '';
  for (const p of targetParts) {
    if (p.type === 'hour') tHour = p.value;
    else if (p.type === 'minute') tMinute = p.value;
    else if (p.type === 'dayPeriod') tDayPeriod = p.value;
    else if (p.type === 'timeZoneName') tTz = p.value;
  }

  const targetTimeBase = `${tHour}:${tMinute} ${tDayPeriod}`;
  const targetWithZone = `${targetTimeBase} ${tTz || 'ET'}`;
  const targetET = `${targetTimeBase} ET`;

  return {
    localTime,
    localDate,
    localCombined: `${localTime} ${localDate}`,
    targetTime: targetWithZone,
    targetET,
    targetWithZone,
    combined: `${localTime} · ${targetET}`
  };
}

function renderPublishingCard(clipState) {
  if (!clipState) return '';

  const isDone = clipState.state === 'published';
  const ytStatus = clipState.ytStatus || (isDone ? 'Live' : 'Uploading');
  const igStatus = clipState.igStatus || (isDone ? 'Live' : 'Uploading');
  const ytFlagged = String(ytStatus).includes('on YouTube') || String(ytStatus).includes('by YouTube');
  const isYtLive = (ytStatus === 'Live' || !!clipState.ytUrl) && !ytFlagged;
  const isYtWarn = ytFlagged || String(ytStatus).includes('Limit') || String(ytStatus).includes('Quota');
  const isYtFailed = String(ytStatus).includes('Failed');
  const isIgLive = igStatus === 'Live' || !!clipState.igUrl;
  const isIgWarn = String(igStatus).includes('Expired');
  const isIgFailed = String(igStatus).includes('Failed');

  return `
    <div class="publishing-banner ${isDone ? 'done' : 'active'}" id="publishing-banner">
      <img src="/api/thumb?clip=${encodeURIComponent(clipState.clipName)}&clip_id=${encodeURIComponent(clipState.clipId)}"
           alt=""
           class="clip-thumb clickable-thumb"
           title="Click to play clip"
           onclick="openVideoPlayer('${escapeHtml(clipState.clipName)}', '${escapeHtml(clipState.title)}', '${escapeHtml(clipState.streamer)}', '${escapeHtml(clipState.clipId)}')"
           onerror="this.hidden=true" />
      
      <div class="pub-info">
        <div class="pub-headline">
          <span class="status-dot ${isDone ? 'live' : 'live tally-pulse'}"></span>
          <strong>${isDone ? (clipState.statusText || 'Published') : 'Publishing'}</strong>
          <span class="pub-title-text">${escapeHtml(clipState.title)}</span>
        </div>
        <div class="pub-channels">
          <span class="pub-channel-item">
            ${iconSvg('youtube')} Shorts: <span class="pub-ch-state ${isYtLive ? 'live' : (isYtWarn ? 'warn' : (isYtFailed ? 'failed' : 'busy'))}">${escapeHtml(ytStatus)}</span>
          </span>
          <span class="pub-channel-item">
            ${iconSvg('instagram')} Reels: <span class="pub-ch-state ${isIgLive ? 'live' : (isIgWarn ? 'warn' : (isIgFailed ? 'failed' : 'busy'))}">${escapeHtml(igStatus)}</span>
          </span>
        </div>
      </div>

      <div class="pub-actions">
        ${isDone ? `
          ${clipState.ytUrl ? `<a href="${escapeHtml(clipState.ytUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm">YouTube ${iconSvg('external')}</a>` : ''}
          ${clipState.igUrl ? `<a href="${escapeHtml(clipState.igUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm">Instagram ${iconSvg('external')}</a>` : ''}
          ${isIgWarn ? `<button class="btn btn-sm" onclick="switchTab('accounts')" title="Reconnect Instagram in Accounts tab">Reconnect IG</button>` : ''}
          <span class="pub-countdown num">Closing in <strong id="pub-countdown-sec">${clipState.timer ?? 60}s</strong></span>
          <button class="btn btn-sm" onclick="dismissPublishingCard()">Dismiss</button>
        ` : `
          <span class="pub-uploading-tag"><span class="status-dot live tally-pulse"></span> Uploading</span>
        `}
      </div>
    </div>
  `;
}

function startPublishingCountdown() {
  if (window.publishingCountdownTimer) clearInterval(window.publishingCountdownTimer);
  if (!window.activePublishingClip) return;
  if (typeof window.activePublishingClip.timer !== 'number') {
    window.activePublishingClip.timer = 60;
  }

  window.publishingCountdownTimer = setInterval(() => {
    if (!window.activePublishingClip) {
      clearInterval(window.publishingCountdownTimer);
      return;
    }
    window.activePublishingClip.timer--;
    const secEl = document.getElementById('pub-countdown-sec');
    if (secEl) {
      secEl.textContent = `${window.activePublishingClip.timer}s`;
    }
    if (window.activePublishingClip.timer <= 0) {
      dismissPublishingCard();
    }
  }, 1000);
}

function dismissPublishingCard() {
  if (window.publishingCountdownTimer) clearInterval(window.publishingCountdownTimer);
  if (window.publishingPollTimer) clearInterval(window.publishingPollTimer);
  window.activePublishingClip = null;
  if (activeTab === 'queue') {
    renderQueue(document.getElementById('main-content'));
  }
}

function formatTime(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' ' + d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function openPublishConfirmModal(clipId) {
  const modal = mountModal('publish-confirm-modal');

  let clip = (window.lastQueueClips || []).find(c => c.clip_id === clipId || c.clip_name === clipId);
  const title = clip?.title || clip?.clip_name || 'Clip';
  const streamer = clip?.streamer || 'Creator';
  const clipName = clip?.clip_name || clipId;
  const posts = clip?.posts || [];
  const ytPost = posts.find(p => p.platform === 'youtube') || (clip?.platforms && clip.platforms.youtube);
  const igPost = posts.find(p => p.platform === 'instagram') || (clip?.platforms && clip.platforms.instagram);

  const ytLive = ytPost?.status === 'published' || !!ytPost?.live_url;
  const ytYtText = ytStateText(ytPost);
  const igLive = igPost?.status === 'published' || !!igPost?.live_url;
  const ytUploading = ytPost?.status === 'uploading';
  const igUploading = igPost?.status === 'uploading';
  const ytPending = !ytLive && !ytUploading && ytPost?.status !== 'deleted';
  const igPending = !igLive && !igUploading && igPost?.status !== 'deleted';

  const ytHandle = ytPost?.account_handle || '@theclippyclippers';
  const igHandle = igPost?.account_handle || '@theclippyclippers';

  let modalTitle = 'Confirm publishing now';
  let modalIcon = iconSvg('upload');
  let confirmBtnText = 'Publish now';
  let confirmBtnIcon = iconSvg('upload');
  let targetBadgeText = 'All channels';
  let contextualHint = '';

  if (ytLive && igPending) {
    modalTitle = 'Publish to Instagram Reels';
    modalIcon = iconSvg('instagram');
    confirmBtnText = 'Publish to Instagram now';
    confirmBtnIcon = iconSvg('instagram');
    targetBadgeText = 'Target: Instagram';
    contextualHint = `<strong>YouTube Shorts is already published.</strong> This action will encode and publish the reel directly to <strong>Instagram Reels (${escapeHtml(igHandle)})</strong>.`;
  } else if (igLive && ytPending) {
    modalTitle = 'Publish to YouTube Shorts';
    modalIcon = iconSvg('youtube');
    confirmBtnText = 'Publish to YouTube now';
    confirmBtnIcon = iconSvg('youtube');
    targetBadgeText = 'Target: YouTube';
    contextualHint = `<strong>Instagram Reels is already published.</strong> This action will upload and publish directly to <strong>YouTube Shorts (${escapeHtml(ytHandle)})</strong>.`;
  } else if (!ytLive && !igLive) {
    modalTitle = 'Confirm publishing now';
    modalIcon = iconSvg('upload');
    confirmBtnText = 'Publish to both channels';
    confirmBtnIcon = iconSvg('upload');
    targetBadgeText = '2 Channels';
    contextualHint = `This clip will begin uploading to YouTube Shorts and Instagram Reels immediately. Real-time distribution telemetry and publishing status will be tracked in the Queue.`;
  } else if (ytLive && igLive) {
    modalTitle = 'Clip already live';
    modalIcon = iconSvg('check');
    confirmBtnText = 'Close';
    confirmBtnIcon = '';
    targetBadgeText = 'Already live';
    contextualHint = `This clip is already published and live on both YouTube Shorts and Instagram Reels.`;
  }

  modal.innerHTML = `
    <div class="modal-dialog maxw-520">
      <div class="modal-header">
        <div class="row-center">
          ${modalIcon}
          <h3 class="value-md">${modalTitle}</h3>
        </div>
        <div class="row-center">
          <span class="badge ${ytLive && igLive ? 'published' : 'scheduled'}">${targetBadgeText}</span>
          ${modalCloseButton('closePublishConfirmModal()')}
        </div>
      </div>

      <div class="modal-body col-gap3">
        <!-- Clip Summary -->
        <div class="publishing-clip-info well-row">
          <img src="/api/thumb?clip=${encodeURIComponent(clipName)}&clip_id=${encodeURIComponent(clipId)}"
               alt=""
               class="clip-thumb"
               onerror="this.hidden=true" />
          <div class="fill-min0">
            <strong class="ellipsis-line">${escapeHtml(title)}</strong>
            <div class="meta-row">
              <span class="dim text-xs">Streamer: <strong class="tone-spike">${escapeHtml(streamer)}</strong> · ${escapeHtml(clipName)}</span>
              ${ytLive ? `<span class="platform-dest ${ytYtText ? 'warn' : 'live'} sm">${iconSvg('youtube')} YouTube: ${escapeHtml(ytYtText || 'Live')}</span>` : ''}
              ${igLive ? `<span class="platform-dest live sm">${iconSvg('instagram')} Instagram: Live</span>` : ''}
            </div>
          </div>
        </div>

        <!-- Channels List -->
        <div class="col-gap2">
          <span class="label-dim-bold">
            Distribution channels
          </span>
          <div class="modal-channel-list">
            <!-- YouTube Shorts -->
            <div class="modal-channel-card ${ytLive ? 'channel-card-live' : 'channel-card-target'}">
              <div class="channel-card-header">
                <span class="platform-badge youtube">${iconSvg('youtube')} YouTube Shorts</span>
                <span class="modal-channel-handle">${escapeHtml(ytHandle)}</span>
                ${ytLive ? `
                  <span class="channel-status-pill live-pill">
                    <span class="status-dot live-green"></span> ${ytYtText ? escapeHtml(ytYtText) : 'Published · Live'}
                  </span>
                ` : `
                  <span class="channel-status-pill target-pill">
                    <span class="status-dot target-amber"></span> Target Channel
                  </span>
                `}
              </div>
              <div class="channel-card-meta">
                ${ytLive ? `
                  <span class="channel-meta-note ok-note">${iconSvg('check')} ${ytYtText ? escapeHtml(ytYtText) : 'Live on YouTube'} — preserved, will not re-upload</span>
                  ${ytPost?.live_url ? `<a href="${escapeHtml(ytPost.live_url)}" target="_blank" rel="noopener" class="channel-link">${iconSvg('external')} View Video</a>` : ''}
                ` : `
                  <span class="channel-meta-note active-note">Ready to upload to YouTube Shorts with optimized SEO tags</span>
                `}
              </div>
            </div>

            <!-- Instagram Reels -->
            <div class="modal-channel-card ${igLive ? 'channel-card-live' : 'channel-card-target'}">
              <div class="channel-card-header">
                <span class="platform-badge instagram">${iconSvg('instagram')} Instagram Reels</span>
                <span class="modal-channel-handle">${escapeHtml(igHandle)}</span>
                ${igLive ? `
                  <span class="channel-status-pill live-pill">
                    <span class="status-dot live-green"></span> Published · Live
                  </span>
                ` : `
                  <span class="channel-status-pill target-pill">
                    <span class="status-dot target-amber"></span> Target Channel
                  </span>
                `}
              </div>
              <div class="channel-card-meta">
                ${igLive ? `
                  <span class="channel-meta-note ok-note">${iconSvg('check')} Live on Instagram — preserved, will not re-upload</span>
                  ${igPost?.live_url ? `<a href="${escapeHtml(igPost.live_url)}" target="_blank" rel="noopener" class="channel-link">${iconSvg('external')} View Reel</a>` : ''}
                ` : `
                  <span class="channel-meta-note active-note">Ready to encode and publish reel immediately to @theclippyclippers</span>
                `}
              </div>
            </div>
          </div>
        </div>

        <div class="modal-hint">
          ${contextualHint}
        </div>
      </div>

      <div class="modal-footer row-end-gap2">
        <button class="btn" id="btn-cancel-publish" onclick="closePublishConfirmModal()">Cancel</button>
        ${ytLive && igLive ? `
          <button class="btn" onclick="closePublishConfirmModal()">Close</button>
        ` : `
          <button class="btn primary" id="btn-confirm-publish">
            ${confirmBtnIcon} ${confirmBtnText}
          </button>
        `}
      </div>
    </div>
  `;

  showModal(modal, closePublishConfirmModal);

  const confirmBtn = modal.querySelector('#btn-confirm-publish');
  if (confirmBtn) {
    confirmBtn.onclick = () => {
      closePublishConfirmModal();
      startPublishingClipExecution(clipId);
    };
  }
}

function closePublishConfirmModal() {
  hideModal(document.getElementById('publish-confirm-modal'), true);
}

function publishClipNow(clipId) {
  openPublishConfirmModal(clipId);
}

function publishNow(postId) {
  openPublishConfirmModal(postId);
}

async function startPublishingClipExecution(clipId) {
  // Find clip in cached list or fetch
  let clip = (window.lastQueueClips || []).find(c => c.clip_id === clipId || c.clip_name === clipId);
  if (!clip) {
    const qData = await fetchJson('/api/queue');
    if (qData && qData.items) {
      const raw = qData.items.find(item => item.clip_id === clipId || item.id === clipId || item.clip_name === clipId);
      if (raw) {
        const posts = [];
        if (raw.platforms && typeof raw.platforms === 'object') {
          for (const [k, v] of Object.entries(raw.platforms)) {
            if (v) posts.push({ ...v, platform: k, id: v.post_id || v.id });
          }
        } else if (Array.isArray(raw.posts)) {
          posts.push(...raw.posts);
        }
        clip = {
          clip_id: raw.clip_id || clipId,
          clip_name: raw.clip_name || clipId,
          title: raw.title || clipId,
          streamer: raw.streamer || 'Creator',
          platforms: raw.platforms || {},
          posts
        };
      }
    }
  }

  const title = clip?.title || clip?.clip_name || clipId;
  const streamer = clip?.streamer || 'Creator';
  const clipName = clip?.clip_name || clipId;

  const ytPost = clip?.posts?.find(p => p.platform === 'youtube');
  const igPost = clip?.posts?.find(p => p.platform === 'instagram');
  const isAlreadyPublished = clip && clip.posts && clip.posts.length > 0 &&
    clip.posts.every(p => p.status === 'published' || !!p.live_url);

  // If already published in DB, immediately show the live publishing card with links!
  if (isAlreadyPublished) {
    window.activePublishingClip = {
      clipId,
      clipName,
      title,
      streamer,
      startTime: Date.now(),
      state: 'published',
      statusText: 'Clip is already live on its platforms',
      ytStatus: ytStateText(ytPost) || 'Live',
      igStatus: 'Live',
      ytUrl: ytPost?.live_url || null,
      igUrl: igPost?.live_url || null,
      timer: 60
    };
    startPublishingCountdown();
    if (activeTab === 'queue') {
      renderQueue(document.getElementById('main-content'));
    }
    return;
  }

  window.activePublishingClip = {
    clipId,
    clipName,
    title,
    streamer,
    startTime: Date.now(),
    state: 'uploading',
    statusText: 'Publishing to connected channels',
    ytStatus: (ytPost?.status === 'published' || ytPost?.live_url) ? (ytStateText(ytPost) || 'Live') : 'Uploading',
    igStatus: (igPost?.status === 'published' || igPost?.live_url) ? 'Live' : 'Uploading',
    ytUrl: ytPost?.live_url || null,
    igUrl: igPost?.live_url || null,
    timer: 60
  };

  if (activeTab === 'queue') {
    renderQueue(document.getElementById('main-content'));
  }

  // Trigger backend publish
  fetchJson('/api/queue/publish-now', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clip_id: clipId })
  }).then(res => {
    if (res && res.error && /already published|uploading/i.test(res.error)) {
      // 409: nothing was published by this click. Never claim "Live" without proof.
      if (window.activePublishingClip && window.activePublishingClip.clipId === clipId) {
        dismissPublishingCard();
      }
      showToast('Nothing to publish. Posts are already published, uploading, or need a platform check.', 'info', 7000);
      if (typeof loadCurrentTab === 'function') loadCurrentTab();
    }
  }).catch(() => {});

  // Poll /api/queue every 2.5s for live updates
  if (window.publishingPollTimer) clearInterval(window.publishingPollTimer);
  window.publishingPollTimer = setInterval(async () => {
    if (!window.activePublishingClip || window.activePublishingClip.clipId !== clipId) {
      clearInterval(window.publishingPollTimer);
      return;
    }
    if (window.activePublishingClip.state === 'published') {
      clearInterval(window.publishingPollTimer);
      return;
    }

    const data = await fetchJson('/api/queue');
    if (!data || !data.items) return;

    const matchedClip = data.items.find(item => item.clip_id === clipId || item.clip_name === clipId);
    if (!matchedClip) return;

    const posts = [];
    if (matchedClip.platforms && typeof matchedClip.platforms === 'object') {
      for (const [k, v] of Object.entries(matchedClip.platforms)) {
        if (v) posts.push({ ...v, platform: k, id: v.post_id || v.id });
      }
    } else if (Array.isArray(matchedClip.posts)) {
      posts.push(...matchedClip.posts);
    }

    const yt = posts.find(p => p.platform === 'youtube');
    const ig = posts.find(p => p.platform === 'instagram');

    if (yt) {
      window.activePublishingClip.ytUrl = yt.live_url;
      const ytErrMsg = yt.error_message || '';
      const isYtLimit = ytErrMsg.includes('uploadLimitExceeded') ||
        ytErrMsg.includes('daily upload limit reached') ||
        ytErrMsg.includes('Daily upload limit reached') ||
        ytErrMsg.includes('Daily Upload Limit Reached') ||
        ytErrMsg.includes('exceeded the number of videos');
      const isYtQuota = ytErrMsg.includes('quotaExceeded') ||
        ytErrMsg.includes('daily quota units exceeded') ||
        ytErrMsg.includes('quota units exceeded');

      window.activePublishingClip.ytStatus = (yt.status === 'published' || yt.live_url)
        ? 'Live'
        : (yt.status === 'failed'
            ? (isYtLimit ? 'Daily Upload Limit Reached' : (isYtQuota ? 'Quota Exceeded' : 'Failed'))
            : (yt.status === 'uploading' ? 'Uploading' : yt.status));
    }
    if (ig) {
      window.activePublishingClip.igUrl = ig.live_url;
      const isExpired = ig.error_message && (ig.error_message.includes('expired') || ig.error_message.includes('OAuthException'));
      window.activePublishingClip.igStatus = (ig.status === 'published' || ig.live_url)
        ? 'Live'
        : (ig.status === 'failed' ? (isExpired ? 'Token Expired' : 'Failed') : (ig.status === 'uploading' ? 'Uploading' : ig.status));
    }

    const isFinished = posts.length > 0 && posts.every(p => p.status === 'published' || p.status === 'failed' || !!p.live_url);
    if (isFinished) {
      clearInterval(window.publishingPollTimer);
      window.activePublishingClip.state = 'published';
      const liveCount = posts.filter(p => p.status === 'published' || !!p.live_url).length;
      window.activePublishingClip.statusText = liveCount === posts.length
        ? 'Published'
        : (liveCount > 0 ? `${liveCount}/${posts.length} live (check errors)` : 'Publishing failed');
      startPublishingCountdown();
      if (activeTab === 'queue') {
        renderQueue(document.getElementById('main-content'));
      }
    } else {
      if (activeTab === 'queue') {
        renderQueue(document.getElementById('main-content'));
      }
    }
  }, 2500);
}

function openVideoPlayer(clipName, title, streamer, clipId) {
  const modal = mountModal('clip-video-modal', { className: 'video-modal-overlay' });

  modal.innerHTML = `
    <div class="video-modal-dialog">
      <div class="video-modal-header">
        <div class="video-modal-title-wrap">
          <strong class="video-modal-title">${escapeHtml(title || clipName)}</strong>
          <span class="video-modal-sub">${escapeHtml(streamer ? streamer + ' · ' : '')}${escapeHtml(clipName)}</span>
        </div>
        <div class="row-center">
          <button class="btn btn-sm" onclick="revealClipFolder(event, '${escapeHtml(clipId)}', '${escapeHtml(clipName)}')">
            ${iconSvg('folder')} Finder
          </button>
          ${modalCloseButton('closeVideoPlayer()')}
        </div>
      </div>
      <div class="video-modal-body">
        <video controls autoplay playsinline class="video-player-el" src="/api/clip/video?clip=${encodeURIComponent(clipName)}&clip_id=${encodeURIComponent(clipId)}"></video>
      </div>
    </div>
  `;

  showModal(modal, closeVideoPlayer);

  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeVideoPlayer();
  });
}

function closeVideoPlayer() {
  const modal = document.getElementById('clip-video-modal');
  if (modal) {
    const video = modal.querySelector('video');
    if (video) {
      video.pause();
      video.src = '';
    }
    hideModal(modal, true);
  }
}

async function revealClipFolder(event, clipId, clipName) {
  if (event) event.stopPropagation();
  try {
    const res = await fetchJson('/api/clip/reveal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clip_id: clipId, clip_name: clipName })
    });
    if (!res || !res.ok) {
      showError('Could not show the clip in Finder. Check that the clip folder still exists.', res?.error);
    }
  } catch (err) {
    showError('Could not show the clip in Finder. Try again.', err.message);
  }
}

async function triggerScan() {
  const btn = document.getElementById('btn-scan');
  const emptyBtn = document.getElementById('btn-scan-empty');
  if (btn) {
    btn.textContent = 'Scanning';
    btn.disabled = true;
  }
  if (emptyBtn) {
    emptyBtn.textContent = 'Scanning';
    emptyBtn.disabled = true;
  }

  try {
    await fetchJson('/api/scan', { method: 'POST' });
  } finally {
    if (btn) {
      btn.textContent = 'Scan folder';
      btn.disabled = false;
    }
    if (emptyBtn) {
      emptyBtn.textContent = 'Scan folder';
      emptyBtn.disabled = false;
    }
  }

  if (activeTab === 'queue') {
    await updateFolderStatus();
  }
  loadCurrentTab();
}

async function triggerRefreshStats() {
  const btn = document.getElementById('btn-refresh-stats');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Refreshing';
  }
  try {
    const res = await fetchJson('/api/analytics/refresh', { method: 'POST' });
    if (activeTab === 'analytics') {
      const container = document.getElementById('main-content');
      if (container) await renderAnalytics(container);
    }
  } catch (err) {
    showError('Could not refresh stats. Try again.', err.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Refresh all stats';
    }
  }
}

let currentTabRenderId = 0;

function switchTab(tabName) {
  const btn = document.querySelector(`nav.rail-nav button[data-tab="${tabName}"]`);
  if (btn) {
    setActiveRailTab(btn);
    activeTab = tabName;
    try {
      const url = new URL(window.location);
      url.searchParams.set('tab', activeTab);
      window.history.replaceState(null, '', url);
    } catch {}
    loadCurrentTab();
  }
}
window.switchTab = switchTab;

function loadCurrentTab() {
  const container = document.getElementById('main-content');
  const title = document.getElementById('page-title');
  const renderId = ++currentTabRenderId;

  if (activeTab === 'queue') {
    title.textContent = 'Queue';
    renderQueue(container, renderId);
  } else if (activeTab === 'scheduler') {
    title.textContent = 'Scheduler';
    renderScheduler(container, renderId);
  } else if (activeTab === 'analytics') {
    title.textContent = 'Analytics';
    renderAnalytics(container, renderId);
  } else if (activeTab === 'accounts') {
    title.textContent = 'Accounts';
    renderAccounts(container, renderId);
  } else if (activeTab === 'bounties') {
    title.textContent = 'Campaigns';
    renderBounties(container, renderId);
  } else if (activeTab === 'hooks') {
    title.textContent = 'Hooks';
    renderHooks(container, renderId);
  }
}

// --- Video Analytics Module ---
let analyticsPlatform = 'all'; // 'all', 'youtube', 'instagram'
let analyticsAccountId = 'all';
let analyticsSort = 'published_at';
let analyticsStatus = 'published'; // Default: Active/Live only. Hide removed clips by default.

function formatNumber(n) {
  if (n === null || n === undefined) return '0';
  const num = Number(n);
  if (isNaN(num)) return '0';
  if (num >= 1_000_000) return (num / 1_000_000).toFixed(1) + 'M';
  if (num >= 1_000) return (num / 1_000).toFixed(1) + 'K';
  return num.toLocaleString();
}

async function renderAnalytics(container, renderId) {
  container.innerHTML = '<div class="msg-dim">Loading video analytics</div>';

  const queryParams = new URLSearchParams({
    platform: analyticsPlatform,
    account_id: analyticsAccountId,
    status: analyticsStatus,
    sort: analyticsSort,
    order: 'desc'
  });

  const [data, timingsData] = await Promise.all([
    fetchJson(`/api/analytics/videos?${queryParams.toString()}`),
    fetchJson('/api/analytics/optimal-timings')
  ]);
  if (renderId && renderId !== currentTabRenderId) return;
  if (activeTab !== 'analytics') return;

  if (!data || !data.ok) {
    container.innerHTML = '<div class="msg-bad">Could not load video analytics. Reload the page and try again.</div>';
    return;
  }

  const summary = data.summary || {};
  const videos = data.videos || [];
  const accounts = data.accounts || [];

  container.innerHTML = '';
  const root = document.createElement('div');
  root.className = 'analytics-container';

  // --- Controls Bar ---
  const bar = document.createElement('div');
  bar.className = 'analytics-bar';

  // Left: Platform Switcher (Tabs) & Account Select
  const controlsLeft = document.createElement('div');
  controlsLeft.className = 'scheduler-controls';

  const viewGroup = document.createElement('div');
  viewGroup.className = 'btn-group';

  const allBtn = document.createElement('button');
  allBtn.className = `btn ${analyticsPlatform === 'all' ? 'active' : ''}`;
  allBtn.textContent = 'All videos';
  allBtn.onclick = () => {
    analyticsPlatform = 'all';
    analyticsAccountId = 'all';
    renderAnalytics(container);
  };

  const ytBtn = document.createElement('button');
  ytBtn.className = `btn ${analyticsPlatform === 'youtube' ? 'active' : ''}`;
  ytBtn.innerHTML = `${iconSvg('youtube')} Shorts`;
  ytBtn.onclick = () => {
    analyticsPlatform = 'youtube';
    analyticsAccountId = 'all';
    renderAnalytics(container);
  };

  const igBtn = document.createElement('button');
  igBtn.className = `btn ${analyticsPlatform === 'instagram' ? 'active' : ''}`;
  igBtn.innerHTML = `${iconSvg('instagram')} Reels`;
  igBtn.onclick = () => {
    analyticsPlatform = 'instagram';
    analyticsAccountId = 'all';
    renderAnalytics(container);
  };

  viewGroup.appendChild(allBtn);
  viewGroup.appendChild(ytBtn);
  viewGroup.appendChild(igBtn);
  controlsLeft.appendChild(viewGroup);

  // Filter accounts matching selected platform
  const filteredAccounts = accounts.filter(a => {
    if (analyticsPlatform === 'all') return true;
    return a.platform === analyticsPlatform;
  });

  const accSelect = document.createElement('select');
  accSelect.setAttribute('aria-label', 'Account');
  accSelect.innerHTML = '<option value="all">All accounts</option>' + filteredAccounts.map(a =>
    `<option value="${a.id}" ${analyticsAccountId === a.id ? 'selected' : ''}>${escapeHtml(a.handle || a.account_name)} (${a.platform})</option>`
  ).join('');
  accSelect.onchange = (e) => {
    analyticsAccountId = e.target.value;
    renderAnalytics(container);
  };
  controlsLeft.appendChild(accSelect);
  bar.appendChild(controlsLeft);

  // Right: Sorting, Status & Refresh Actions
  const controlsRight = document.createElement('div');
  controlsRight.className = 'scheduler-controls';

  const sortSelect = document.createElement('select');
  sortSelect.setAttribute('aria-label', 'Sort videos by');
  sortSelect.innerHTML = `
    <option value="published_at" ${analyticsSort === 'published_at' ? 'selected' : ''}>Newest published</option>
    <option value="views" ${analyticsSort === 'views' ? 'selected' : ''}>Most views</option>
    <option value="likes" ${analyticsSort === 'likes' ? 'selected' : ''}>Most likes</option>
    <option value="comments" ${analyticsSort === 'comments' ? 'selected' : ''}>Most comments</option>
    <option value="engagement" ${analyticsSort === 'engagement' ? 'selected' : ''}>Highest engagement rate</option>
  `;
  sortSelect.onchange = (e) => {
    analyticsSort = e.target.value;
    renderAnalytics(container);
  };
  controlsRight.appendChild(sortSelect);

  const statusSelect = document.createElement('select');
  statusSelect.setAttribute('aria-label', 'Show videos with status');
  statusSelect.innerHTML = `
    <option value="published" ${analyticsStatus === 'published' ? 'selected' : ''}>Status: Active (Live)</option>
    <option value="all" ${analyticsStatus === 'all' ? 'selected' : ''}>Status: All</option>
    <option value="deleted" ${analyticsStatus === 'deleted' ? 'selected' : ''}>Status: Removed</option>
  `;
  statusSelect.onchange = (e) => {
    analyticsStatus = e.target.value;
    renderAnalytics(container);
  };
  controlsRight.appendChild(statusSelect);

  const showRemovedLabel = document.createElement('label');
  showRemovedLabel.className = 'filter-check-label';
  showRemovedLabel.title = 'Check filter to show removed / deleted clips in this view';
  showRemovedLabel.innerHTML = `
    <input type="checkbox" id="check-show-removed" class="distro-cb" ${analyticsStatus === 'all' || analyticsStatus === 'deleted' ? 'checked' : ''} />
    <span>Show removed clips</span>
  `;
  showRemovedLabel.querySelector('input').onchange = (e) => {
    if (e.target.checked) {
      analyticsStatus = 'all';
    } else {
      analyticsStatus = 'published';
    }
    renderAnalytics(container);
  };
  controlsRight.appendChild(showRemovedLabel);

  const refreshAllBtn = document.createElement('button');
  refreshAllBtn.className = 'btn';
  refreshAllBtn.id = 'btn-refresh-stats';
  refreshAllBtn.innerHTML = `${iconSvg('refresh')} Refresh all stats`;
  refreshAllBtn.onclick = async () => {
    refreshAllBtn.disabled = true;
    refreshAllBtn.textContent = 'Refreshing all cards';
    try {
      const res = await fetchJson('/api/analytics/refresh', { method: 'POST' });
      if (res && res.stats) {
        refreshAllBtn.textContent = `Updated ${res.stats.updated} cards`;
      }
    } catch (err) {
      console.error(err);
    } finally {
      await renderAnalytics(container);
    }
  };
  controlsRight.appendChild(refreshAllBtn);

  bar.appendChild(controlsRight);
  root.appendChild(bar);

  // --- US audience timing Banner / Card ---
  const isTimingCollapsed = (() => {
    try {
      return localStorage.getItem('clipper_us_timing_collapsed') === 'true';
    } catch {
      return false;
    }
  })();

  const usTimingCard = document.createElement('div');
  usTimingCard.className = `us-timing-card${isTimingCollapsed ? ' collapsed' : ''}`;

  const targetLabel = timingsData?.target_label || 'US Eastern (America/New_York)';
  // Real data only. The API returns per-hour stats (hourlyStats) and the top hours (bestEmpiricalHours).
  const hourlyStats = Array.isArray(timingsData?.hourlyStats) ? timingsData.hourlyStats : [];
  const topHour = timingsData?.bestEmpiricalHours?.[0] || null;
  const empiricalSlot = timingsData?.best_empirical_slot || (topHour ? {
    slot_label: `${topHour.formattedHour} ET`,
    avg_views: topHour.avgViews,
    engagement_rate: topHour.avgEngagementRate,
    platform: null
  } : null);
  const maxAvgViews = hourlyStats.reduce((m, h) => Math.max(m, h.avgViews || 0), 0);
  const hasHourlyData = maxAvgViews > 0;

  const hourlyColsHtml = !hasHourlyData ? '' : Array.from({ length: 24 }).map((_, h) => {
    const st = hourlyStats[h] || { sampleCount: 0, avgViews: 0 };
    const isBest = !!topHour && h === topHour.hour;
    const heightPct = st.sampleCount > 0 ? Math.max(6, Math.round((st.avgViews / maxAvgViews) * 100)) : 0;
    const tierClass = isBest ? 'empirical-peak' : (st.sampleCount > 0 ? 'active-window' : 'off-peak');
    const tip = st.sampleCount > 0
      ? `${String(h).padStart(2, '0')}:00 ET · ${Number(st.avgViews).toLocaleString()} avg views from ${st.sampleCount} post${st.sampleCount === 1 ? '' : 's'}`
      : `${String(h).padStart(2, '0')}:00 ET · No posts yet`;
    const showLabel = (h % 3 === 0) || isBest;
    return `
      <div class="us-hourly-col ${isBest ? 'peak-col' : ''}" title="${escapeHtml(tip)}">
        <div class="us-hourly-bar ${tierClass}" style="height: ${heightPct}%;"></div>
        <span class="us-hourly-hour-text num">${showLabel ? String(h).padStart(2, '0') : ''}</span>
      </div>
    `;
  }).join('');

  const peakCalloutHtml = empiricalSlot ? `
          <div class="us-peak-label">Best peak slot from your data</div>
          <div class="us-peak-time num">${escapeHtml(empiricalSlot.slot_label)}</div>
          <div class="us-peak-stat">
            <strong class="tone-ok num">${Number(empiricalSlot.avg_views || 0).toLocaleString()}</strong> avg views · <strong class="tone-spike num">${empiricalSlot.engagement_rate || 0}%</strong> engagement${empiricalSlot.platform ? ' on ' + escapeHtml(empiricalSlot.platform) : ''}
          </div>
          <div class="us-peak-hint dim">Based on views and engagement from your own published videos.</div>
  ` : `
          <div class="us-peak-label">Best peak slot from your data</div>
          <div class="us-peak-time">Not enough data yet</div>
          <div class="us-peak-hint dim">This fills in once published videos have view counts.</div>
  `;

  usTimingCard.innerHTML = `
    <div class="us-timing-header" onclick="toggleUsTimingCollapse(event)" title="Click to collapse / expand">
      <div class="us-timing-header-left">
        <span class="status-dot live"></span>
        <h3 class="us-timing-title">US audience timing</h3>
        <span class="badge badge-blue">Target audience: ${escapeHtml(targetLabel)} active</span>
      </div>
      <div class="us-timing-header-right">
        <span class="us-timing-subtext dim">Audience pacing: US Eastern time (ET), daylight saving aware · Covers US Central & Pacific Primetime</span>
        <button class="btn-icon us-timing-toggle-btn" aria-label="Toggle section" title="Collapse / Expand">
          ${iconSvg('chevronDown')}
        </button>
      </div>
    </div>

    <div class="us-timing-content">
      <div class="us-timing-body">
        <!-- Best Empirical Peak Slot Callout -->
        <div class="us-peak-callout">${peakCalloutHtml}</div>

        <!-- Recommended Posting Windows Comparison -->
        <div class="us-windows-grid">
          <!-- YouTube Shorts -->
          <div class="us-window-box">
            <div class="us-window-title">
              <span class="platform-pill youtube">${iconSvg('youtube')} YouTube Shorts Optimal Windows</span>
            </div>
            <div class="us-window-row">
              <span class="ai-tag prime"><span class="tier-dot"></span>Afternoon surge</span>
              <span class="us-window-hours num">12:00 PM – 4:00 PM ET</span>
            </div>
            <div class="us-window-desc dim">Commute & student break browsing. High algorithm indexing velocity.</div>
            <div class="us-window-row">
              <span class="ai-tag super-prime"><span class="tier-dot"></span>Best time</span>
              <span class="us-window-hours num">5:00 PM – 9:00 PM ET</span>
            </div>
            <div class="us-window-desc dim">Peak mobile viewer density across all US timezones. Rapid early retention.</div>
          </div>

          <!-- Instagram Reels -->
          <div class="us-window-box">
            <div class="us-window-title">
              <span class="platform-pill instagram">${iconSvg('instagram')} Instagram Reels Optimal Windows</span>
            </div>
            <div class="us-window-row">
              <span class="ai-tag prime"><span class="tier-dot"></span>Midday rush</span>
              <span class="us-window-hours num">11:30 AM – 2:00 PM ET</span>
            </div>
            <div class="us-window-desc dim">Lunch check-in window. Rapid feed refresh rate and DM sharing.</div>
            <div class="us-window-row">
              <span class="ai-tag super-prime"><span class="tier-dot"></span>Best time</span>
              <span class="us-window-hours num">6:00 PM – 10:00 PM ET</span>
            </div>
            <div class="us-window-desc dim">Evening relaxation block. Highest share and bookmark save velocity.</div>
          </div>
        </div>
      </div>

      ${hasHourlyData ? `
      <div class="us-hourly-section">
        <div class="us-hourly-header">
          <span class="us-hourly-title">Average views by posting hour, from your posts (US Eastern)</span>
          <div class="us-hourly-legend">
            <span class="legend-item"><span class="legend-dot active-window"></span> Hour with posts</span>
            <span class="legend-item"><span class="legend-dot peak-emp"></span> Best hour</span>
          </div>
        </div>
        <div class="us-hourly-strip">
          ${hourlyColsHtml}
        </div>
      </div>` : ''}
    </div>
  `;

  // --- KPI Summary Ribbon ---
  const kpiRibbon = document.createElement('div');
  kpiRibbon.className = 'kpi-ribbon';

  kpiRibbon.innerHTML = `
    <div class="kpi-card">
      <span class="kpi-label">Total views</span>
      <span class="kpi-value num">${formatNumber(summary.total_views)}</span>
      <span class="kpi-hint">Across ${summary.total_videos || 0} tracked videos</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">Total likes</span>
      <span class="kpi-value num">${formatNumber(summary.total_likes)}</span>
      <span class="kpi-hint">Audience upvotes</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">Total comments</span>
      <span class="kpi-value num">${formatNumber(summary.total_comments)}</span>
      <span class="kpi-hint">Community discussions</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">Avg engagement</span>
      <span class="kpi-value num tone-ok">${summary.avg_engagement_rate || 0}%</span>
      <span class="kpi-hint">(Likes + Comments) / Views</span>
    </div>
  `;
  root.appendChild(kpiRibbon);

  // --- Video Cards Grid ---
  const grid = document.createElement('div');
  grid.className = 'analytics-grid';

  if (videos.length === 0) {
    grid.innerHTML = `
      <div class="empty-grid">
        <div class="empty-title">No videos found</div>
        <p class="text-sm">No published videos match the selected filters. Once clips are uploaded and published to YouTube Shorts or Instagram Reels, their real-time views, likes, and engagement stats will automatically populate here.</p>
      </div>
    `;
  } else {
    for (const v of videos) {
      grid.appendChild(createAnalyticsCard(v, container));
    }
  }

  root.appendChild(grid);
  root.appendChild(usTimingCard);
  container.appendChild(root);
}

function createAnalyticsCard(v, parentContainer) {
  const card = document.createElement('div');
  card.className = 'analytics-card';

  const isYt = v.platform === 'youtube';
  const platPillClass = isYt ? 'platform-pill youtube' : 'platform-pill instagram';
  const platText = isYt 
    ? `${iconSvg('youtube')} Shorts` 
    : `${iconSvg('instagram')} Reels`;

  const ytText = ytStateText(v);
  const statusClass = (v.status === 'deleted' || v.yt_state === 'removed') ? 'status-failed' : 'status-published';
  const statusText = v.status === 'deleted' ? 'Removed' : (ytText || 'Live');

  const tierClass = v.tier === 'viral' ? 'super-prime' : (v.tier === 'high-engagement' ? 'prime' : (v.tier === 'deleted' ? 'off-peak' : 'active-window'));

  const pubDate = v.published_at ? new Date(v.published_at).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : '-';
  const checkedDate = v.stats_checked_at ? 'Stats updated ' + formatTime(v.stats_checked_at) : 'Not refreshed yet';

  card.innerHTML = `
    <div class="analytics-card-header">
      <span class="${platPillClass}">${platText}</span>
      <span class="hint-faint-500">${escapeHtml(v.account_handle || '@account')}</span>
      <span class="status-pill ${statusClass} push-right">
        <span class="status-dot ${(v.status === 'deleted' || v.yt_state === 'removed') ? 'paused' : 'live'}"></span>
        ${statusText}
      </span>
    </div>

    <div class="analytics-card-title" title="${escapeHtml(v.title || v.clip_name)}">${escapeHtml(v.title || v.clip_name)}</div>

    <div class="analytics-card-meta">
      <span>Streamer: <strong>${escapeHtml(v.streamer || 'Creator')}</strong> · Published ${pubDate}</span>
      <span class="hint-faint">${checkedDate}</span>
    </div>

    <div class="stats-matrix">
      <div class="stat-cell">
        <span class="stat-cell-label">Views</span>
        <span class="stat-cell-val num">${formatNumber(v.views)}</span>
      </div>
      <div class="stat-cell">
        <span class="stat-cell-label">Likes</span>
        <span class="stat-cell-val num">${formatNumber(v.likes)}</span>
      </div>
      <div class="stat-cell">
        <span class="stat-cell-label">Comments</span>
        <span class="stat-cell-val num">${formatNumber(v.comments)}</span>
      </div>
      <div class="stat-cell">
        <span class="stat-cell-label">Engage</span>
        <span class="stat-cell-val num tone-ok">${v.engagement_rate}%</span>
      </div>
    </div>

    <div class="analytics-card-tier-bar">
      <span class="ai-tag ${tierClass}"><span class="tier-dot"></span>${escapeHtml(v.tier_badge || 'Steady')}</span>
      ${v.status === 'deleted' ? '<span class="text-bad-xs">Removed from platform</span>' : (v.yt_state === 'removed' ? '<span class="text-bad-xs">Removed by YouTube</span>' : '')}
    </div>

    <div class="analytics-card-actions">
      ${v.live_url ? `<a href="${v.live_url}" target="_blank" rel="noopener noreferrer" class="btn btn-sm no-underline">View live</a>` : '<span class="hint-faint">No URL</span>'}
      <button class="btn btn-sm" id="card-refresh-${v.post_id}">Refresh</button>
      <button class="btn btn-sm" id="card-edit-${v.post_id}" title="Edit verified stats">Edit</button>
      ${v.live_url ? `<button class="btn btn-sm" id="card-copy-${v.post_id}">Copy</button>` : ''}
    </div>
  `;

  const refreshBtn = card.querySelector(`#card-refresh-${v.post_id}`);
  if (refreshBtn) {
    refreshBtn.onclick = async () => {
      refreshBtn.disabled = true;
      refreshBtn.textContent = 'Refreshing';
      const refRes = await fetchJson('/api/analytics/refresh-single', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId: v.post_id })
      });
      refreshBtn.disabled = false;
      refreshBtn.textContent = 'Refresh';
      if (refRes && refRes.ok) {
        if (refRes.needsInsightsPermission) {
          showToast('Likes and comments updated. Reel views need the instagram_manage_insights permission on the token, or use Edit to type the view count.', 'info', 10000);
        }
        renderAnalytics(parentContainer);
      } else if (refRes && refRes.tokenExpired) {
        openUpdateInstagramTokenModal(parentContainer);
      } else {
        showError('Could not refresh the post stats. Try again.', refRes?.error);
      }
    };
  }

  const editBtn = card.querySelector(`#card-edit-${v.post_id}`);
  if (editBtn) {
    editBtn.onclick = () => openEditStatsModal(v, parentContainer);
  }

  const copyBtn = card.querySelector(`#card-copy-${v.post_id}`);
  if (copyBtn && v.live_url) {
    copyBtn.onclick = () => copyText(v.live_url, copyBtn);
  }

  return card;
}

function openEditStatsModal(v, parentContainer) {
  const modal = mountModal('edit-stats-modal');

  const isYt = v.platform === 'youtube';
  const platIcon = isYt ? iconSvg('youtube') : iconSvg('instagram');
  const platName = isYt ? 'YouTube Shorts' : 'Instagram Reels';

  modal.innerHTML = `
    <div class="modal-dialog maxw-480">
      <div class="modal-header">
        <div class="row-center">
          ${platIcon}
          <h3 class="value-md">Edit video stats</h3>
        </div>
        ${modalCloseButton('closeEditStatsModal()')}
      </div>

      <div class="modal-body col-gap3">
        <div class="well-box">
          <div class="subhead-sm">
            ${escapeHtml(v.title || v.clip_name)}
          </div>
          <div class="text-dim-xs">
            ${platName} · <strong>${escapeHtml(v.account_handle || '')}</strong>
          </div>
        </div>

        <div class="grid-2col">
          <div class="form-group">
            <label for="edit-stats-views" class="label-dim-bold">Views</label>
            <input type="number" id="edit-stats-views" class="input-text input-mono-md" min="0" value="${v.views || 0}" />
          </div>
          <div class="form-group">
            <label for="edit-stats-likes" class="label-dim-bold">Likes</label>
            <input type="number" id="edit-stats-likes" class="input-text input-mono-md" min="0" value="${v.likes || 0}" />
          </div>
        </div>

        <div class="grid-2col">
          <div class="form-group">
            <label for="edit-stats-comments" class="label-dim-bold">Comments</label>
            <input type="number" id="edit-stats-comments" class="input-text input-mono-md" min="0" value="${v.comments || 0}" />
          </div>
          <div class="form-group">
            <label for="edit-stats-shares" class="label-dim-bold">Shares / reposts</label>
            <input type="number" id="edit-stats-shares" class="input-text input-mono-md" min="0" value="${v.shares || 0}" />
          </div>
        </div>

        <div class="caption-dim">
          Tip: You can manually sync views when platforms delay public metrics. Updated numbers automatically recalibrate the US audience timing curves and viral hook rankings.
        </div>
      </div>

      <div class="modal-footer row-end-gap2">
        <button class="btn" onclick="closeEditStatsModal()">Cancel</button>
        <button class="btn primary" id="btn-save-manual-stats">Save stats</button>
      </div>
    </div>
  `;

  showModal(modal, closeEditStatsModal);

  const saveBtn = modal.querySelector('#btn-save-manual-stats');
  saveBtn.onclick = async () => {
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving';
    const views = parseInt(modal.querySelector('#edit-stats-views').value, 10) || 0;
    const likes = parseInt(modal.querySelector('#edit-stats-likes').value, 10) || 0;
    const comments = parseInt(modal.querySelector('#edit-stats-comments').value, 10) || 0;
    const shares = parseInt(modal.querySelector('#edit-stats-shares').value, 10) || 0;

    const res = await fetchJson('/api/analytics/update-manual', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        postId: v.post_id,
        views,
        likes,
        comments,
        shares
      })
    });

    saveBtn.disabled = false;
    saveBtn.textContent = 'Save stats';

    if (res && res.ok) {
      closeEditStatsModal();
      renderAnalytics(parentContainer);
    } else {
      showError('Could not save the stats. Try again.', res?.error);
    }
  };
}

function closeEditStatsModal() {
  hideModal(document.getElementById('edit-stats-modal'), true);
}
window.closeEditStatsModal = closeEditStatsModal;

function openUpdateInstagramTokenModal(parentContainer, accountId) {
  const modal = mountModal('update-ig-token-modal');
  modal.innerHTML = `
    <div class="modal-dialog maxw-540">
      <div class="modal-header">
        <h3 class="row-center">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" class="tone-spike"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/></svg>
          Update Instagram Access Token
        </h3>
        ${modalCloseButton('closeUpdateInstagramTokenModal()')}
      </div>
      <div class="modal-body col-gap3">
        <p class="text-main-sm-lh">
          Your previous Instagram session token has expired. In your <strong>Graph API Explorer</strong> tab in Chrome:
        </p>
        <ol class="list-dim-indent">
          <li>Under <strong>User or Page</strong>, choose your Instagram Page.</li>
          <li>Make sure permissions include <code>instagram_basic</code>, <code>instagram_content_publish</code>, <code>pages_show_list</code>, <code>pages_read_engagement</code>.</li>
          <li>Click <strong>Generate Access Token</strong>, copy it, and paste it below.</li>
        </ol>
        <div class="form-group">
          <label for="fresh-ig-token" class="label-dim-bold">Fresh access token</label>
          <textarea id="fresh-ig-token" rows="3" placeholder="Paste EA... token here" class="textarea-mono"></textarea>
        </div>
        <div id="token-status-msg" class="result-box" hidden></div>
        <div class="row-end-mt2">
          <button class="btn" onclick="closeUpdateInstagramTokenModal()">Cancel</button>
          <button class="btn primary" id="btn-save-ig-token">Save & Upgrade to Permanent Token</button>
        </div>
      </div>
    </div>
  `;

  showModal(modal, closeUpdateInstagramTokenModal);

  const saveBtn = modal.querySelector('#btn-save-ig-token');
  const tokenArea = modal.querySelector('#fresh-ig-token');
  const statusMsg = modal.querySelector('#token-status-msg');

  saveBtn.onclick = async () => {
    const val = tokenArea.value.trim();
    if (!val) {
      showError('Paste the access token from Graph API Explorer.');
      return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving & Upgrading';
    statusMsg.hidden = true;

    try {
      const res = await fetchJson('/api/accounts/update-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(accountId ? { accessToken: val, accountId } : { accessToken: val })
      });

      if (res && res.ok) {
        statusMsg.hidden = false;
        setBoxState(statusMsg, 'ok');
        statusMsg.textContent = res.message || 'Token saved';
        setTimeout(() => {
          closeUpdateInstagramTokenModal();
          if (parentContainer && typeof renderAnalytics === 'function') {
            renderAnalytics(parentContainer);
          } else if (typeof renderAccounts === 'function') {
            renderAccounts(document.getElementById('main-content'));
          }
        }, 1200);
      } else {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save & Upgrade to Permanent Token';
        statusMsg.hidden = false;
        setBoxState(statusMsg, 'bad');
        statusMsg.textContent = res?.error ? `Could not save the token. Check it and try again. Details: ${res.error}` : 'Could not save the token. Check it and try again.';
      }
    } catch (e) {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save & Upgrade to Permanent Token';
      statusMsg.hidden = false;
      setBoxState(statusMsg, 'bad');
      statusMsg.textContent = `Could not save the token. Try again. Details: ${e.message}`;
    }
  };
}
window.openUpdateInstagramTokenModal = openUpdateInstagramTokenModal;

function closeUpdateInstagramTokenModal() {
  hideModal(document.getElementById('update-ig-token-modal'));
}
window.closeUpdateInstagramTokenModal = closeUpdateInstagramTokenModal;

function toggleUsTimingCollapse(e) {
  if (e && e.target && e.target.closest && e.target.closest('a')) return;
  const card = document.querySelector('.us-timing-card');
  if (!card) return;
  const isNowCollapsed = !card.classList.contains('collapsed');
  card.classList.toggle('collapsed', isNowCollapsed);
  try {
    localStorage.setItem('clipper_us_timing_collapsed', isNowCollapsed ? 'true' : 'false');
  } catch {}
}
window.toggleUsTimingCollapse = toggleUsTimingCollapse;

// --- Scheduler & Calendar Module ---
let schedulerViewMode = 'days'; // 'days' or 'hours'
let schedulerCurrentDate = new Date();
let schedulerPlatform = 'all';
let schedulerAccountId = 'all';

function getAITimingInsightsClient(platform, dateInput) {
  const parts = getZonedPartsClient(dateInput, 'America/New_York');
  const hour = parts.hour;
  const minute = parts.minute;
  const day = parts.dayOfWeek;
  const isWeekend = (day === 0 || day === 6);
  const plat = (platform || 'youtube').toLowerCase();
  const tz = parts.timeZoneName || 'ET';

  const isOffHours = (hour < 10 || hour >= 23);
  if (isOffHours) {
    return {
      score: 35,
      tier: 'off-peak',
      badge: 'Off-Peak',
      rationale: `US Overnight quiet period (<10:00 or ≥23:00 ${tz}): Low audience activity across US timezones.`
    };
  }

  if (plat === 'youtube') {
    // YouTube Super Prime: 17:00 - 21:00 ET (5 PM - 9 PM)
    if (hour >= 17 && hour < 21) {
      return {
        score: 98,
        tier: 'super-prime',
        badge: 'Evening Peak',
        rationale: `YouTube Shorts best time (17:00–21:00 ${tz}): Peak mobile viewer session density & rapid initial view velocity.`
      };
    }
    // YouTube Afternoon Surge: 12:00 - 16:00 ET (12 PM - 4 PM)
    if (hour >= 12 && hour < 16) {
      return {
        score: 92,
        tier: 'prime',
        badge: 'Afternoon Surge',
        rationale: `Afternoon Engagement Surge (12:00–16:00 ${tz}): High student, lunch, and commute mobile browse volume.`
      };
    }
    if (isWeekend && hour >= 10 && hour < 13) {
      return {
        score: 88,
        tier: 'prime',
        badge: 'Weekend Prime',
        rationale: `Weekend Leisure Window (10:00–13:00 ${tz}): Strong morning leisure engagement across US viewers.`
      };
    }
    return {
      score: 76,
      tier: 'active-window',
      badge: 'Active Window',
      rationale: `Standard US Daylight Window (10:00–23:00 ${tz}): Stable audience reach and healthy delivery velocity.`
    };
  }

  if (plat === 'instagram') {
    // Instagram Super Prime: 18:00 - 22:00 ET (6 PM - 10 PM)
    if (hour >= 18 && hour < 22) {
      return {
        score: 98,
        tier: 'super-prime',
        badge: 'Evening Peak',
        rationale: `Instagram Reels best time (18:00–22:00 ${tz}): Peak US evening relaxation & highest bookmark/share velocity.`
      };
    }
    // Instagram Midday: 11:30 - 14:00 ET
    const totalMinutes = hour * 60 + minute;
    if (totalMinutes >= 11 * 60 + 30 && hour < 14) {
      return {
        score: 93,
        tier: 'prime',
        badge: 'Midday Peak',
        rationale: `Midday Lunch Rush (11:30–14:00 ${tz}): High-frequency feed refresh spike during lunch check-in.`
      };
    }
    if (isWeekend && hour >= 13 && hour < 17) {
      return {
        score: 87,
        tier: 'prime',
        badge: 'Weekend Social',
        rationale: `Weekend Afternoon (13:00–17:00 ${tz}): Extended explore feed scroll sessions.`
      };
    }
    return {
      score: 75,
      tier: 'active-window',
      badge: 'Active Window',
      rationale: `Standard US Daylight Window (10:00–23:00 ${tz}): Steady algorithmic distribution.`
    };
  }

  return {
    score: 75,
    tier: 'active-window',
    badge: 'Active Window',
    rationale: `Standard US Daylight Window (10:00–23:00 ${tz}).`
  };
}

async function renderScheduler(container, renderId) {
  container.innerHTML = '<div class="msg-dim">Loading Scheduler & Calendar</div>';

  let startIso, endIso;
  if (schedulerViewMode === 'days') {
    const start = new Date(schedulerCurrentDate);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    startIso = start.toISOString();
    endIso = end.toISOString();
  } else {
    const start = new Date(schedulerCurrentDate);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setHours(23, 59, 59, 999);
    startIso = start.toISOString();
    endIso = end.toISOString();
  }

  const queryParams = new URLSearchParams({
    start: startIso,
    end: endIso,
    platform: schedulerPlatform,
    account_id: schedulerAccountId
  });

  const data = await fetchJson(`/api/scheduler/calendar?${queryParams.toString()}`);
  if (renderId && renderId !== currentTabRenderId) return;
  if (activeTab !== 'scheduler') return;
  if (!data || !data.ok) {
    container.innerHTML = '<div class="msg-bad">Could not load the calendar. Reload the page and try again.</div>';
    return;
  }

  const posts = data.posts || [];
  const accounts = data.accounts || [];

  container.innerHTML = '';
  const root = document.createElement('div');
  root.className = 'scheduler-container';

  // --- Controls Bar ---
  const bar = document.createElement('div');
  bar.className = 'scheduler-bar';

  // Left controls: View switcher & Date Nav
  const controlsLeft = document.createElement('div');
  controlsLeft.className = 'scheduler-controls';

  const viewGroup = document.createElement('div');
  viewGroup.className = 'btn-group';
  
  const daysBtn = document.createElement('button');
  daysBtn.className = `btn ${schedulerViewMode === 'days' ? 'active' : ''}`;
  daysBtn.textContent = 'Days';
  daysBtn.onclick = () => {
    schedulerViewMode = 'days';
    renderScheduler(container);
  };

  const hoursBtn = document.createElement('button');
  hoursBtn.className = `btn ${schedulerViewMode === 'hours' ? 'active' : ''}`;
  hoursBtn.textContent = 'Hours';
  hoursBtn.onclick = () => {
    schedulerViewMode = 'hours';
    renderScheduler(container);
  };

  viewGroup.appendChild(daysBtn);
  viewGroup.appendChild(hoursBtn);
  controlsLeft.appendChild(viewGroup);

  const prevBtn = document.createElement('button');
  prevBtn.className = 'btn';
  prevBtn.textContent = '‹';
  prevBtn.title = 'Previous';
  prevBtn.setAttribute('aria-label', schedulerViewMode === 'days' ? 'Previous week' : 'Previous day');
  prevBtn.onclick = () => {
    if (schedulerViewMode === 'days') {
      schedulerCurrentDate.setDate(schedulerCurrentDate.getDate() - 7);
    } else {
      schedulerCurrentDate.setDate(schedulerCurrentDate.getDate() - 1);
    }
    renderScheduler(container);
  };

  const todayBtn = document.createElement('button');
  todayBtn.className = 'btn';
  todayBtn.textContent = 'Today';
  todayBtn.onclick = () => {
    schedulerCurrentDate = new Date();
    renderScheduler(container);
  };

  const nextBtn = document.createElement('button');
  nextBtn.className = 'btn';
  nextBtn.textContent = '›';
  nextBtn.title = 'Next';
  nextBtn.setAttribute('aria-label', schedulerViewMode === 'days' ? 'Next week' : 'Next day');
  nextBtn.onclick = () => {
    if (schedulerViewMode === 'days') {
      schedulerCurrentDate.setDate(schedulerCurrentDate.getDate() + 7);
    } else {
      schedulerCurrentDate.setDate(schedulerCurrentDate.getDate() + 1);
    }
    renderScheduler(container);
  };

  const dateTitle = document.createElement('span');
  dateTitle.className = 'date-nav-title';
  if (schedulerViewMode === 'days') {
    const endRange = new Date(schedulerCurrentDate);
    endRange.setDate(endRange.getDate() + 6);
    dateTitle.textContent = `${schedulerCurrentDate.toLocaleDateString([], { month: 'short', day: 'numeric' })} – ${endRange.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}`;
  } else {
    dateTitle.textContent = schedulerCurrentDate.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  }

  controlsLeft.appendChild(prevBtn);
  controlsLeft.appendChild(todayBtn);
  controlsLeft.appendChild(nextBtn);
  controlsLeft.appendChild(dateTitle);

  const audienceBadge = document.createElement('span');
  audienceBadge.className = 'badge badge-blue audience-badge audience-badge-note';
    audienceBadge.textContent = 'Audience: US Eastern (ET)';
  audienceBadge.title = 'Target Audience Timezone: America/New_York (US Eastern Time)';
  controlsLeft.appendChild(audienceBadge);

  bar.appendChild(controlsLeft);

  // Right controls: Filters & Action Buttons
  const controlsRight = document.createElement('div');
  controlsRight.className = 'scheduler-controls';

  const platSelect = document.createElement('select');
  platSelect.setAttribute('aria-label', 'Platform');
  platSelect.innerHTML = `
    <option value="all" ${schedulerPlatform === 'all' ? 'selected' : ''}>All platforms</option>
    <option value="youtube" ${schedulerPlatform === 'youtube' ? 'selected' : ''}>YouTube</option>
    <option value="instagram" ${schedulerPlatform === 'instagram' ? 'selected' : ''}>Instagram</option>
  `;
  platSelect.onchange = (e) => {
    schedulerPlatform = e.target.value;
    renderScheduler(container);
  };
  controlsRight.appendChild(platSelect);

  const accSelect = document.createElement('select');
  accSelect.setAttribute('aria-label', 'Account');
  accSelect.innerHTML = '<option value="all">All accounts</option>' + accounts.map(a => 
    `<option value="${a.id}" ${schedulerAccountId === a.id ? 'selected' : ''}>${escapeHtml(a.handle || a.account_name)} (${a.platform})</option>`
  ).join('');
  accSelect.onchange = (e) => {
    schedulerAccountId = e.target.value;
    renderScheduler(container);
  };
  controlsRight.appendChild(accSelect);

  const optBtn = document.createElement('button');
  optBtn.className = 'btn primary';
  optBtn.textContent = 'Auto-optimize schedule';
  optBtn.title = 'Distribute pending queue into upcoming high-engagement prime windows';
  optBtn.onclick = async () => {
    const queueData = await fetchJson('/api/queue');
    const moving = countScheduledPosts(queueData && queueData.items);
    if (!moving) {
      showToast('No scheduled posts to optimise.', 'info');
      return;
    }
    const okToMove = await confirmDialog({
      title: `Reschedule ${moving} scheduled ${moving === 1 ? 'post' : 'posts'}?`,
      lines: [
        `Auto-optimise will change the posting time of ${moving} scheduled ${moving === 1 ? 'post' : 'posts'} across the whole queue, not only the days shown here.`,
        'Posts that are already live, uploading or paused are not moved. This cannot be undone.'
      ],
      confirmLabel: `Reschedule ${moving}`
    });
    if (!okToMove) return;
    optBtn.disabled = true;
    optBtn.textContent = 'Optimizing';
    const optRes = await fetchJson('/api/scheduler/optimize', { method: 'POST' });
    optBtn.disabled = false;
    optBtn.textContent = 'Auto-optimize schedule';
    if (optRes && optRes.ok) {
      showToast(optRes.message || 'Queue optimized.', 'ok');
      renderScheduler(container);
    } else {
      showError('Could not optimize the queue. Try again.', optRes?.error);
    }
  };
  controlsRight.appendChild(optBtn);


  bar.appendChild(controlsRight);
  root.appendChild(bar);

  // --- Views ---
  if (schedulerViewMode === 'days') {
    root.appendChild(buildDaysView(posts, schedulerCurrentDate));
  } else {
    root.appendChild(buildHoursView(posts, schedulerCurrentDate, data.optimal_windows));
  }

  container.appendChild(root);
}

function buildDaysView(posts, startDate) {
  const grid = document.createElement('div');
  grid.className = 'cal-days-grid';

  const todayStr = new Date().toDateString();

  for (let i = 0; i < 7; i++) {
    const colDate = new Date(startDate);
    colDate.setDate(colDate.getDate() + i);
    const colDateStr = colDate.toDateString();
    const isToday = (colDateStr === todayStr);

    const col = document.createElement('div');
    col.className = `cal-day-col ${isToday ? 'today' : ''}`;

    // Filter posts for this day
    const dayPosts = posts.filter(p => {
      const pDate = new Date(p.scheduled_at || p.published_at);
      return pDate.toDateString() === colDateStr;
    });

    // Header
    const header = document.createElement('div');
    header.className = 'cal-day-header';
    header.innerHTML = `
      <div>
        <div class="cal-day-title">${colDate.toLocaleDateString([], { weekday: 'short' })}</div>
        <div class="cal-day-date">${colDate.toLocaleDateString([], { month: 'short', day: 'numeric' })}</div>
      </div>
      <span class="badge ${dayPosts.length ? 'badge-blue' : ''} text-xs">${dayPosts.length}</span>
    `;
    col.appendChild(header);

    // Body
    const body = document.createElement('div');
    body.className = 'cal-day-body';

    if (dayPosts.length === 0) {
      const emptyHint = document.createElement('div');
      emptyHint.className = 'cal-empty-slot';
      emptyHint.innerHTML = 'No reels scheduled<br><span class="hint-faint">US Prime: 12-16 ET & 17-21 ET</span>';
      body.appendChild(emptyHint);
    } else {
      // Sort posts by time
      dayPosts.sort((a, b) => new Date(a.scheduled_at || a.published_at) - new Date(b.scheduled_at || b.published_at));
      for (const post of dayPosts) {
        body.appendChild(createReelCard(post));
      }
    }

    col.appendChild(body);
    grid.appendChild(col);
  }

  return grid;
}

function buildHoursView(posts, selectedDate, optimalWindows) {
  const timeline = document.createElement('div');
  timeline.className = 'cal-hours-timeline';

  const targetDateStr = selectedDate.toDateString();
  const dayPosts = posts.filter(p => {
    const pDate = new Date(p.scheduled_at || p.published_at);
    return pDate.toDateString() === targetDateStr;
  });

  for (let hour = 0; hour < 24; hour++) {
    const row = document.createElement('div');
    row.className = 'cal-hour-row';

    // Sample hour date for zone calculation in target US timezone
    const sampleDate = new Date(selectedDate);
    sampleDate.setHours(hour, 0, 0, 0);
    const usZoned = getZonedPartsClient(sampleDate, 'America/New_York');
    const usHour = usZoned.hour;

    const ytInsight = getAITimingInsightsClient('youtube', sampleDate);
    const igInsight = getAITimingInsightsClient('instagram', sampleDate);

    let zoneLabel = '';
    let zoneClass = '';
    if (ytInsight.tier === 'super-prime' || igInsight.tier === 'super-prime') {
      row.classList.add('prime-zone');
      zoneClass = 'super-prime';
      zoneLabel = (ytInsight.tier === 'super-prime' && igInsight.tier === 'super-prime')
        ? 'US best time (YT & IG)'
        : (ytInsight.tier === 'super-prime' ? 'US YouTube Prime' : 'US Instagram Prime');
    } else if (ytInsight.tier === 'prime' || igInsight.tier === 'prime') {
      row.classList.add('surge-zone');
      zoneClass = 'prime';
      zoneLabel = ytInsight.tier === 'prime' ? 'US Afternoon Surge' : 'US Midday Rush';
    } else if (ytInsight.tier === 'off-peak') {
      row.classList.add('off-hours');
      zoneClass = 'off-peak';
      zoneLabel = 'US Off-Hours';
    }

    // Time column
    const timeCol = document.createElement('div');
    timeCol.className = 'cal-hour-time';
    const displayHour = hour === 0 ? '12 AM' : (hour < 12 ? `${hour} AM` : (hour === 12 ? '12 PM' : `${hour - 12} PM`));
    const usDisplayHour = usHour === 0 ? '12 AM' : (usHour < 12 ? `${usHour} AM` : (usHour === 12 ? '12 PM' : `${usHour - 12} PM`));
    timeCol.innerHTML = `
      <span class="text-strong">${String(hour).padStart(2, '0')}:00</span>
      <span class="hint-faint">${displayHour} · <strong class="text-dim">${usDisplayHour} ET</strong></span>
      ${zoneLabel ? `<span class="ai-tag ${zoneClass} cal-hour-zone-pill"><span class="tier-dot"></span>${zoneLabel}</span>` : ''}
    `;
    row.appendChild(timeCol);

    // Content column
    const contentCol = document.createElement('div');
    contentCol.className = 'cal-hour-content';

    const hourPosts = dayPosts.filter(p => {
      const pDate = new Date(p.scheduled_at || p.published_at);
      return pDate.getHours() === hour;
    });

    if (hourPosts.length > 0) {
      for (const post of hourPosts) {
        contentCol.appendChild(createReelCard(post));
      }
    } else {
      if (zoneClass === 'super-prime' || zoneClass === 'prime') {
        const hint = document.createElement('div');
        hint.className = 'cal-empty-slot cal-empty-slot-dim';
        hint.innerHTML = `<strong>Prime Window Open</strong> · Click any reel to move here`;
        contentCol.appendChild(hint);
      }
    }

    row.appendChild(contentCol);
    timeline.appendChild(row);
  }

  return timeline;
}

function createReelCard(post) {
  const card = document.createElement('div');
  card.className = 'cal-card';

  const isYt = post.platform === 'youtube';
  const targetDateInput = post.scheduled_at || post.published_at;
  const dual = formatDualTime(targetDateInput, 'America/New_York');

  const aiTiming = post.ai_timing || getAITimingInsightsClient(post.platform, targetDateInput);
  const tagClass = aiTiming.tier || 'active-window';

  card.innerHTML = `
    <div class="cal-card-meta">
      <span class="cal-card-time" title="Local: ${dual.localTime} · Audience: ${dual.targetWithZone}">
        ${isYt ? iconSvg('youtube') : iconSvg('instagram')}
        <span class="num">${dual.localTime}</span>
        <span class="cal-card-tz-sep">·</span>
        <span class="cal-card-us-time num">${dual.targetET}</span>
      </span>
      <span class="ai-tag ${tagClass}"><span class="tier-dot"></span>${escapeHtml(aiTiming.badge || 'Active')}</span>
    </div>
    <div class="cal-card-title" title="${escapeHtml(post.title || post.topic || post.clip_name)}">${escapeHtml(post.title || post.topic || post.clip_name)}</div>
    <div class="cal-card-account">
      <span>${escapeHtml(post.account_handle || post.account_name || '@account')}</span>
      <span class="push-right status-pill status-${post.status}">${post.status}</span>
    </div>
  `;

  card.onclick = () => openRescheduleModal(post);
  return card;
}

// Offset of America/New_York from UTC in minutes at an instant (-300 winter, -240 summer).
function nyOffsetMinutes(date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(date);
  const g = (t) => Number(parts.find(p => p.type === t).value);
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

// Wall-clock time in New York ('YYYY-MM-DD', hour, minute) to a real Date, daylight saving aware.
function nyWallTimeToDate(dateStr, hour, minute = 0) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, hour, minute, 0);
  let t = wall - nyOffsetMinutes(new Date(wall)) * 60000;
  t = wall - nyOffsetMinutes(new Date(t)) * 60000;
  return new Date(t);
}

function getPresetDate(daysFromNow, hourET, minuteET = 0) {
  const now = new Date();
  const targetDate = new Date(now.getTime() + daysFromNow * 24 * 60 * 60 * 1000);
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  const nyDateStr = formatter.format(targetDate);
  return nyWallTimeToDate(nyDateStr, hourET, minuteET);
}

function toLocalDatetimeInput(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const Y = date.getFullYear();
  const M = pad(date.getMonth() + 1);
  const D = pad(date.getDate());
  const h = pad(date.getHours());
  const m = pad(date.getMinutes());
  return `${Y}-${M}-${D}T${h}:${m}`;
}

async function retryFailedClip(clipId) {
  startPublishingClipExecution(clipId);
}
window.retryFailedClip = retryFailedClip;

function openFailedPostModal(postId, clipId, platform, errMsg) {
  const modal = mountModal('failed-post-modal');

  const isTokenExpired = (errMsg || '').includes('expired') || (errMsg || '').includes('OAuthException') || (errMsg || '').includes('Error validating access token');
  const isUploadLimit = platform === 'youtube' && (
    (errMsg || '').includes('uploadLimitExceeded') ||
    (errMsg || '').includes('daily upload limit reached') ||
    (errMsg || '').includes('Daily upload limit reached') ||
    (errMsg || '').includes('Daily Upload Limit Reached') ||
    (errMsg || '').includes('exceeded the number of videos')
  );
  const isQuotaExceeded = platform === 'youtube' && (
    (errMsg || '').includes('quotaExceeded') ||
    (errMsg || '').includes('daily quota units exceeded') ||
    (errMsg || '').includes('quota units exceeded')
  );
  const platName = platform === 'instagram' ? 'Instagram Reels' : (platform === 'tiktok' ? 'TikTok' : 'YouTube Shorts');

  if (isMaybePublishedMsg('failed', errMsg)) {
    modal.innerHTML = `
      <div class="modal-dialog">
        <div class="modal-header">
          <div class="row-center">
            <span class="status-dot paused"></span>
            <h3 class="value-md">${platName}: check the platform</h3>
          </div>
          ${modalCloseButton('closeFailedPostModal()')}
        </div>
        <div class="modal-body col-gap3">
          <div class="text-main-sm">This post may have gone live before the upload finished. Check the platform.</div>
          <div class="form-group">
            <label class="label-dim-bold" for="maybe-live-url">Link to the live post (needed for "It is live")</label>
            <input type="url" id="maybe-live-url" class="input-text" placeholder="https://" autocomplete="off" />
          </div>
          <div id="maybe-live-error" class="text-bad-xs" role="alert"></div>
          <div class="text-dim-xs">"It did not post" puts this post back in the queue to upload now.</div>
        </div>
        <div class="modal-footer row-end-gap2">
          <button class="btn" onclick="resolveMaybePublishedPost('${escapeHtml(postId)}', 'not_posted', this)">It did not post</button>
          <button class="btn primary" onclick="resolveMaybePublishedPost('${escapeHtml(postId)}', 'live', this)">It is live</button>
        </div>
      </div>
    `;
    showModal(modal, closeFailedPostModal);
    return;
  }

  modal.innerHTML = `
    <div class="modal-dialog">
      <div class="modal-header">
        <div class="row-center">
          <span class="status-dot ${isUploadLimit || isQuotaExceeded ? 'paused' : 'failed'}"></span>
          <h3 class="value-md">${isUploadLimit ? 'Daily Upload Limit Reached' : (isQuotaExceeded ? 'YouTube Quota Exceeded' : `${platName} Publish Status`)}</h3>
        </div>
        ${modalCloseButton('closeFailedPostModal()')}
      </div>

      <div class="modal-body col-gap3">
        <div class="text-main-sm">
          ${isTokenExpired 
            ? 'This post previously failed because the access session was expired. Your permanent Page Access Token is now active in settings.' 
            : (isUploadLimit
                ? 'YouTube limits new and standard channels to ~5-10 uploads per day. To increase your daily limit, enable Advanced Features in YouTube Studio (video verification or channel history). Upload limits reset automatically within 24 hours.'
                : (isQuotaExceeded
                    ? 'YouTube API daily quota units (10,000 units/day) exceeded. Each video insert costs 1,600 units. Quota resets daily at midnight Pacific Time.'
                    : 'The video upload encountered an error during distribution.'))}
        </div>

        <div class="failed-error-box">
          <div class="dim label-xs-gap">Platform error details</div>
          <code>${escapeHtml(errMsg || 'No error details recorded.')}</code>
        </div>

        <div class="text-dim-xs">
          ${isUploadLimit || isQuotaExceeded
            ? 'You can schedule this clip for tomorrow after the limit resets, or force retry if you verified your channel features.'
            : 'You can retry publishing immediately to your connected channel, or schedule it for another day/time.'}
        </div>
      </div>

      <div class="modal-footer row-end-gap2">
        <button class="btn" onclick="closeFailedPostModal()">Close</button>
        <button class="btn" onclick="closeFailedPostModal(); openRescheduleModal('${escapeHtml(clipId)}', '${escapeHtml(postId)}', '${platform}')">
          ${iconSvg('calendar')} Schedule for another day
        </button>
        <button class="btn primary" onclick="closeFailedPostModal(); retryFailedClip('${escapeHtml(clipId)}')">
          ${iconSvg('refresh')} ${isUploadLimit || isQuotaExceeded ? 'Force retry' : 'Retry publish now'}
        </button>
      </div>
    </div>
  `;

  showModal(modal, closeFailedPostModal);
}
window.openFailedPostModal = openFailedPostModal;

async function resolveMaybePublishedPost(postId, outcome, btn) {
  const errEl = document.getElementById('maybe-live-error');
  const liveUrl = (document.getElementById('maybe-live-url')?.value || '').trim();
  if (errEl) errEl.textContent = '';
  if (outcome === 'live' && !liveUrl) {
    if (errEl) errEl.textContent = 'Paste the link to the live post first.';
    return;
  }
  if (btn) btn.disabled = true;
  const res = await fetchJson('/api/posts/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ postId, outcome, liveUrl: outcome === 'live' ? liveUrl : undefined })
  });
  if (btn) btn.disabled = false;
  if (res && res.ok) {
    closeFailedPostModal();
    showToast(outcome === 'live' ? 'Marked as live.' : 'Back in the queue. It will upload now.', 'ok');
    loadCurrentTab();
  } else if (errEl) {
    errEl.textContent = (res && res.error) || 'Could not save. Try again.';
  }
}
window.resolveMaybePublishedPost = resolveMaybePublishedPost;

function closeFailedPostModal() {
  hideModal(document.getElementById('failed-post-modal'), true);
}
window.closeFailedPostModal = closeFailedPostModal;

function openRescheduleModal(target, specificPostId, specificPlatform) {
  const modal = mountModal('reschedule-modal');

  // Identify whether target is a clipId (from Queue) or a post object (from Scheduler)
  let clip = null;
  let post = null;
  let clipId = null;
  let title = 'Clip';
  let clipName = '';
  let scheduledAtIso = null;
  let posts = [];

  if (typeof target === 'string') {
    clipId = target;
    clip = (window.lastQueueClips || []).find(c => c.clip_id === target || c.clip_name === target);
    if (clip) {
      title = clip.title || clip.clip_name;
      clipName = clip.clip_name || clipId;
      scheduledAtIso = clip.scheduled_at;
      posts = clip.posts || [];
    }
  } else if (target && typeof target === 'object') {
    post = target;
    clipId = post.clip_id || post.id;
    title = post.title || post.clip_name || 'Clip';
    clipName = post.clip_name || '';
    scheduledAtIso = post.scheduled_at || post.published_at;
    posts = [post];
  }

  const pendingPosts = posts.filter(p => p.status !== 'published' && !p.live_url && p.status !== 'deleted');
  const publishedPosts = posts.filter(p => p.status === 'published' || !!p.live_url);
  const failedPost = posts.find(p => p.status === 'failed' || (p.error_message && !p.live_url && p.status !== 'published'));

  let targetPlatform = specificPlatform;
  if (!targetPlatform) {
    if (failedPost) {
      targetPlatform = failedPost.platform;
    } else if (pendingPosts.length === 1) {
      targetPlatform = pendingPosts[0].platform;
    } else if (pendingPosts.length > 1) {
      targetPlatform = 'all';
    } else {
      targetPlatform = post?.platform || 'instagram';
    }
  }

  // Default time to tomorrow 3 PM ET if past or not set
  let baseDate = scheduledAtIso ? new Date(scheduledAtIso) : new Date();
  if (baseDate.getTime() <= Date.now() + 60000) {
    baseDate = getPresetDate(1, 15, 0);
  }
  const initialLocalIso = toLocalDatetimeInput(baseDate);
  const initialDual = formatDualTime(baseDate, 'America/New_York');
  const initialAi = getAITimingInsightsClient(targetPlatform === 'all' ? 'youtube' : targetPlatform, baseDate);

  let selectedDays = 1;
  let selectedHour = 15;
  let selectedMinute = 0;

  const card = document.createElement('div');
  card.className = 'modal-dialog modal-dialog-md';

  const targetLabel = targetPlatform === 'instagram' ? 'Instagram Reels' : (targetPlatform === 'youtube' ? 'YouTube Shorts' : 'Both Channels');

  card.innerHTML = `
    <div class="modal-header">
      <div class="row-center">
        ${iconSvg('calendar')}
        <h3 class="value-md">Schedule or reschedule reel</h3>
      </div>
      <div class="row-center">
        <span class="badge scheduled text-capitalize">Target: ${escapeHtml(targetLabel)}</span>
        ${modalCloseButton('closeRescheduleModal()')}
      </div>
    </div>

    <div class="modal-body col-gap3">
      <!-- Clip Summary -->
      <div class="publishing-clip-info well-row">
        <img src="/api/thumb?clip=${encodeURIComponent(clipName || clipId)}&clip_id=${encodeURIComponent(clipId)}"
             alt=""
             class="clip-thumb"
             onerror="this.hidden=true" />
        <div class="fill-min0">
          <strong class="ellipsis-line">${escapeHtml(title)}</strong>
          <div class="meta-row">
            <span class="dim text-xs">${escapeHtml(clipName || clipId)}</span>
            ${publishedPosts.map(p => `
              <span class="platform-dest live sm" title="Already live on ${p.platform}">${iconSvg(p.platform)} ${p.platform === 'youtube' ? 'YouTube' : 'Instagram'}: Live</span>
            `).join('')}
            <span class="platform-dest ${targetPlatform === 'instagram' ? 'instagram' : (targetPlatform === 'youtube' ? 'youtube' : '')} sm active selected-accent">
              ${targetPlatform !== 'all' ? iconSvg(targetPlatform) : iconSvg('calendar')} Rescheduling: ${escapeHtml(targetLabel)}
            </span>
          </div>
        </div>
      </div>

      <!-- Quick 1-Click US Prime Presets -->
      <div class="col-gap2">
        <div class="row-between">
          <span class="label-dim-bold">
            Quick presets (US prime windows)
          </span>
          <span class="hint-faint">US Eastern Audience</span>
        </div>

        <!-- Day Selector Chips -->
        <div class="reschedule-day-chips">
          <button type="button" class="day-chip active" data-days="1">Tomorrow</button>
          <button type="button" class="day-chip" data-days="2">+2 Days</button>
          <button type="button" class="day-chip" data-days="3">+3 Days</button>
        </div>

        <!-- 3-Slot Clean Prime Grid -->
        <div class="reschedule-slots-grid">
          <button type="button" class="slot-card selected" id="slot-peak" data-h="15" data-m="0">
            <div class="slot-header">
              <span class="slot-time num">3:00 PM ET</span>
              <span class="preset-tag peak">Peak</span>
            </div>
            <div class="slot-sub">Top viewer velocity</div>
          </button>
          <button type="button" class="slot-card" id="slot-super" data-h="18" data-m="0">
            <div class="slot-header">
              <span class="slot-time num">6:00 PM ET</span>
              <span class="preset-tag super">Prime</span>
            </div>
            <div class="slot-sub">Evening US surge</div>
          </button>
          <button type="button" class="slot-card" id="slot-rush" data-h="12" data-m="30">
            <div class="slot-header">
              <span class="slot-time num">12:30 PM ET</span>
              <span class="preset-tag prime">Midday</span>
            </div>
            <div class="slot-sub">Lunch hour browse</div>
          </button>
        </div>
      </div>

      <!-- Custom Date & Time Picker -->
      <div>
        <div class="row-between-base">
          <label for="modal-time-input" class="label-dim-bold">
            Custom date and time
          </label>
          <span class="hint-faint">Local device clock</span>
        </div>
        <input type="datetime-local" id="modal-time-input" value="${initialLocalIso}" class="input-datetime">
      </div>

      <!-- Dual Timezone Card -->
      <div id="modal-ai-box" class="reschedule-tz-card">
        <div class="tz-grid">
          <div class="tz-item">
            <span class="tz-caption">Your device time</span>
            <span id="tz-preview-local" class="tz-clock num">${initialDual.localTime}</span>
          </div>
          <div class="tz-item">
            <span class="tz-caption">Target audience (US Eastern)</span>
            <span id="modal-dual-us-time" class="tz-clock num highlight">${initialDual.targetWithZone}</span>
          </div>
        </div>
        <div class="tz-footer">
          <span id="modal-ai-badge" class="ai-tag ${initialAi.tier || 'active-window'}"><span class="tier-dot"></span>${initialAi.badge || 'Active'}</span>
          <span id="modal-ai-rationale" class="tz-rationale">${escapeHtml(initialAi.rationale || 'Standard engagement window.')}</span>
        </div>
      </div>
    </div>

    <div class="modal-footer row-between">
      <div>
        ${failedPost ? `
          <button class="btn btn-sm" onclick="closeRescheduleModal(); retryFailedClip('${escapeHtml(clipId)}');" title="Retry publish right now instead">
            ${iconSvg('refresh')} Retry Now
          </button>
        ` : ''}
      </div>
      <div class="row-gap2">
        <button class="btn" onclick="closeRescheduleModal()">Cancel</button>
        <button class="btn primary" id="modal-save-btn">Save schedule</button>
      </div>
    </div>
  `;

  modal.appendChild(card);
  showModal(modal, closeRescheduleModal);

  const timeInput = card.querySelector('#modal-time-input');
  const aiBadge = card.querySelector('#modal-ai-badge');
  const aiRationale = card.querySelector('#modal-ai-rationale');
  const dualTimeEl = card.querySelector('#modal-dual-us-time');
  const localTimeEl = card.querySelector('#tz-preview-local');

  const updatePreview = (dateObj) => {
    const dual = formatDualTime(dateObj, 'America/New_York');
    const insights = getAITimingInsightsClient(targetPlatform === 'all' ? 'youtube' : targetPlatform, dateObj);
    if (aiBadge) {
      aiBadge.className = `ai-tag ${insights.tier}`;
      aiBadge.innerHTML = `<span class="tier-dot"></span>${escapeHtml(insights.badge)}`;
    }
    if (aiRationale) aiRationale.textContent = insights.rationale;
    if (dualTimeEl) dualTimeEl.textContent = dual.targetWithZone;
    if (localTimeEl) localTimeEl.textContent = dual.localTime;
  };

  const applyActivePreset = () => {
    const pDate = getPresetDate(selectedDays, selectedHour, selectedMinute);
    timeInput.value = toLocalDatetimeInput(pDate);
    updatePreview(pDate);
  };

  // Setup day chips
  card.querySelectorAll('.day-chip').forEach(chip => {
    chip.onclick = () => {
      card.querySelectorAll('.day-chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      selectedDays = parseInt(chip.getAttribute('data-days'), 10) || 1;
      applyActivePreset();
    };
  });

  // Setup slot cards
  card.querySelectorAll('.slot-card').forEach(slot => {
    slot.onclick = () => {
      card.querySelectorAll('.slot-card').forEach(s => s.classList.remove('selected'));
      slot.classList.add('selected');
      selectedHour = parseInt(slot.getAttribute('data-h'), 10) || 15;
      selectedMinute = parseInt(slot.getAttribute('data-m'), 10) || 0;
      applyActivePreset();
    };
  });

  timeInput.oninput = () => {
    if (!timeInput.value) return;
    card.querySelectorAll('.slot-card').forEach(b => b.classList.remove('selected'));
    updatePreview(new Date(timeInput.value));
  };

  card.querySelector('#modal-save-btn').onclick = async () => {
    if (!timeInput.value) {
      showError('Choose a valid date and time.');
      return;
    }
    const saveBtn = card.querySelector('#modal-save-btn');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving';

    const chosenIso = new Date(timeInput.value).toISOString();
    const payload = {
      clipId: clipId,
      postId: specificPostId || (post?.id || null),
      platform: specificPlatform || (failedPost ? failedPost.platform : (targetPlatform !== 'all' ? targetPlatform : null)),
      scheduledAt: chosenIso
    };

    const res = await fetchJson('/api/scheduler/reschedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (res && res.ok) {
      closeRescheduleModal();
      loadCurrentTab();
    } else {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save schedule';
      showError('Could not reschedule the clip. Try again.', res?.error);
    }
  };
}
window.openRescheduleModal = openRescheduleModal;

function closeRescheduleModal() {
  hideModal(document.getElementById('reschedule-modal'), true);
}
window.closeRescheduleModal = closeRescheduleModal;

// Individual & Batch Pause/Resume Handlers
async function pauseClip(clipId) {
  try {
    const res = await fetchJson('/api/queue/pause-clip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clip_id: clipId })
    });
    if (res && res.ok) {
      if (activeTab === 'queue') {
        renderQueue(document.getElementById('main-content'));
      }
    } else {
      showError('Could not pause the upload. Try again.', res?.error);
    }
  } catch (err) {
    showError('Could not pause the upload. Try again.', err.message);
  }
}
window.pauseClip = pauseClip;

async function resumeClip(clipId) {
  try {
    const res = await fetchJson('/api/queue/resume-clip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clip_id: clipId })
    });
    if (res && res.ok) {
      if (activeTab === 'queue') {
        renderQueue(document.getElementById('main-content'));
      }
    } else {
      showError('Could not resume the upload. Try again.', res?.error);
    }
  } catch (err) {
    showError('Could not resume the upload. Try again.', err.message);
  }
}
window.resumeClip = resumeClip;

async function batchPauseSelectedClips() {
  const clipIds = Array.from(window.selectedQueueClipIds || []);
  if (!clipIds.length) return;
  try {
    const res = await fetchJson('/api/queue/pause-clip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clip_ids: clipIds })
    });
    if (res && res.ok) {
      window.selectedQueueClipIds.clear();
      if (activeTab === 'queue') {
        renderQueue(document.getElementById('main-content'));
      }
    } else {
      showError('Could not pause the selected clips. Try again.', res?.error);
    }
  } catch (err) {
    showError('Could not pause the selected clips. Try again.', err.message);
  }
}
window.batchPauseSelectedClips = batchPauseSelectedClips;

async function batchResumeSelectedClips() {
  const clipIds = Array.from(window.selectedQueueClipIds || []);
  if (!clipIds.length) return;
  try {
    const res = await fetchJson('/api/queue/resume-clip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clip_ids: clipIds })
    });
    if (res && res.ok) {
      window.selectedQueueClipIds.clear();
      if (activeTab === 'queue') {
        renderQueue(document.getElementById('main-content'));
      }
    } else {
      showError('Could not resume the selected clips. Try again.', res?.error);
    }
  } catch (err) {
    showError('Could not resume the selected clips. Try again.', err.message);
  }
}
window.batchResumeSelectedClips = batchResumeSelectedClips;

function toggleQueueClipSelection(clipId, isChecked) {
  if (!window.selectedQueueClipIds) window.selectedQueueClipIds = new Set();
  if (isChecked) {
    window.selectedQueueClipIds.add(clipId);
  } else {
    window.selectedQueueClipIds.delete(clipId);
  }
  if (activeTab === 'queue') {
    renderQueue(document.getElementById('main-content'));
  }
}
window.toggleQueueClipSelection = toggleQueueClipSelection;

function toggleSelectAllQueue(isChecked) {
  if (!window.selectedQueueClipIds) window.selectedQueueClipIds = new Set();
  const clips = window.lastQueueDisplayItems || window.lastQueueClips || [];
  if (isChecked) {
    clips.forEach(c => window.selectedQueueClipIds.add(c.clip_id));
  } else {
    clips.forEach(c => window.selectedQueueClipIds.delete(c.clip_id));
  }
  if (activeTab === 'queue') {
    renderQueue(document.getElementById('main-content'));
  }
}
window.toggleSelectAllQueue = toggleSelectAllQueue;

function clearQueueSelection() {
  if (window.selectedQueueClipIds) window.selectedQueueClipIds.clear();
  if (activeTab === 'queue') {
    renderQueue(document.getElementById('main-content'));
  }
}
window.clearQueueSelection = clearQueueSelection;

function openBatchRescheduleModal() {
  const clipIds = Array.from(window.selectedQueueClipIds || []);
  if (!clipIds.length) return;

  const modal = mountModal('batch-reschedule-modal');

  const card = document.createElement('div');
  card.className = 'modal-dialog modal-dialog-lg';

  card.innerHTML = `
    <div class="modal-header">
      <div class="row-center">
        ${iconSvg('calendar')}
        <h3 class="value-md">Reschedule ${clipIds.length} Selected Videos</h3>
      </div>
      ${modalCloseButton('closeBatchRescheduleModal()')}
    </div>

    <div class="modal-body col-gap3">
      <!-- Option 1: Next Day (+24h) -->
      <div class="slot-card choice-active" onclick="executeBatchReschedule('delay_24h')">
        <div class="row-between-mb1">
          <strong class="title-spike">
            ${iconSvg('bolt')} Push +24 Hours (Next Day)
          </strong>
          <span class="badge scheduled">Recommended for Quota Reset</span>
        </div>
        <p class="hint-xs-flush">
          Pushes each video's scheduled time forward by exactly 24 hours. Perfect when YouTube channel daily upload limit is reached.
        </p>
        <button class="btn primary btn-sm btn-self-start">Apply +24h Delay</button>
      </div>

      <!-- Option 2: Prime Windows Auto-Spread -->
      <div class="slot-card choice-idle" onclick="executeBatchReschedule('prime')">
        <div class="row-between-mb1">
          <strong class="row-center-gap6-fs">
            Distribute Across US Prime Windows
          </strong>
          <span class="ai-tag super-prime"><span class="tier-dot"></span>Max Reach</span>
        </div>
        <p class="hint-xs-flush">
          Automatically spaces the selected videos across peak US audience engagement windows (6:00 PM, 7:30 PM, 9:00 PM ET) with human jitter.
        </p>
        <button class="btn btn-sm btn-self-start">Auto-Spread Prime Windows</button>
      </div>

      <!-- Option 3: Custom Date & Time -->
      <div class="well-box-sm">
        <strong class="label-block-sm">Custom Schedule & Spacing</strong>
        <div class="row-gap2-mb2">
          <div class="flex-1">
            <label for="batch-custom-time" class="dim label-block-xs">Start time</label>
            <input type="datetime-local" id="batch-custom-time" class="input w-full">
          </div>
          <div class="w-140">
            <label for="batch-custom-spacing" class="dim label-block-xs">Spacing</label>
            <select id="batch-custom-spacing" class="input w-full">
              <option value="60">1 hour apart</option>
              <option value="120" selected>2 hours apart</option>
              <option value="180">3 hours apart</option>
              <option value="240">4 hours apart</option>
            </select>
          </div>
        </div>
        <button class="btn btn-sm" onclick="executeBatchCustomReschedule()">Apply custom times</button>
      </div>
    </div>

    <div class="modal-footer row-end">
      <button class="btn" onclick="closeBatchRescheduleModal()">Cancel</button>
    </div>
  `;

  modal.appendChild(card);
  showModal(modal, closeBatchRescheduleModal);

  const timeInput = card.querySelector('#batch-custom-time');
  if (timeInput) {
    const tmrw = getPresetDate(1, 15, 0);
    timeInput.value = toLocalDatetimeInput(tmrw);
  }
}
window.openBatchRescheduleModal = openBatchRescheduleModal;

function closeBatchRescheduleModal() {
  hideModal(document.getElementById('batch-reschedule-modal'), true);
}
window.closeBatchRescheduleModal = closeBatchRescheduleModal;

async function executeBatchReschedule(mode) {
  const clipIds = Array.from(window.selectedQueueClipIds || []);
  if (!clipIds.length) return;
  const what = mode === 'delay_24h' ? 'Each scheduled time moves forward by 24 hours.' : 'The videos are spread across the US prime windows.';
  const okBatch = await confirmDialog({
    title: `Reschedule ${clipIds.length} ${clipIds.length === 1 ? 'video' : 'videos'}?`,
    lines: [`${what} Posts that are already live are not moved.`],
    confirmLabel: `Reschedule ${clipIds.length}`
  });
  if (!okBatch) return;
  closeBatchRescheduleModal();

  try {
    const res = await fetchJson('/api/scheduler/reschedule-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clip_ids: clipIds, mode })
    });

    if (res && res.ok) {
      window.selectedQueueClipIds.clear();
      if (activeTab === 'queue') {
        renderQueue(document.getElementById('main-content'));
      }
    } else {
      showError('Could not reschedule the selected clips. Try again.', res?.error);
    }
  } catch (err) {
    showError('Could not reschedule the selected clips. Try again.', err.message);
  }
}
window.executeBatchReschedule = executeBatchReschedule;

async function executeBatchCustomReschedule() {
  const clipIds = Array.from(window.selectedQueueClipIds || []);
  if (!clipIds.length) return;
  const timeInput = document.getElementById('batch-custom-time');
  const spacingSelect = document.getElementById('batch-custom-spacing');
  if (!timeInput || !timeInput.value) {
    showError('Choose a valid start time.');
    return;
  }
  const startTime = new Date(timeInput.value).toISOString();
  const intervalMinutes = parseInt(spacingSelect?.value || '120', 10);

  const okCustom = await confirmDialog({
    title: `Reschedule ${clipIds.length} ${clipIds.length === 1 ? 'video' : 'videos'}?`,
    lines: [`The videos get new times starting ${formatTime(startTime)}, ${intervalMinutes} minutes apart. Posts that are already live are not moved.`],
    confirmLabel: `Reschedule ${clipIds.length}`
  });
  if (!okCustom) return;
  closeBatchRescheduleModal();

  try {
    const res = await fetchJson('/api/scheduler/reschedule-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clip_ids: clipIds, mode: 'custom', startTime, intervalMinutes })
    });

    if (res && res.ok) {
      window.selectedQueueClipIds.clear();
      if (activeTab === 'queue') {
        renderQueue(document.getElementById('main-content'));
      }
    } else {
      showError('Could not reschedule the selected clips. Try again.', res?.error);
    }
  } catch (err) {
    showError('Could not reschedule the selected clips. Try again.', err.message);
  }
}
window.executeBatchCustomReschedule = executeBatchCustomReschedule;

async function openFolderModal() {
  await updateFolderStatus();
  const modal = mountModal('folder-modal');

  const current = currentFolderInfo?.currentPath || '';
  const def = currentFolderInfo?.defaultPath || '';
  const count = currentFolderInfo?.clipCount ?? 0;
  const exists = currentFolderInfo?.exists ?? false;

  modal.innerHTML = `
    <div class="modal-dialog">
      <div class="modal-header">
        <h3>Choose the output folder</h3>
        ${modalCloseButton('closeFolderModal()')}
      </div>
      <div class="modal-body">
        <p class="lead-dim-sm">
          Select the directory where Clipper outputs rendered clips (folders containing <code>reel-9x16.mp4</code> and <code>meta.json</code>). Distro continuously watches this folder and auto-schedules new clips.
        </p>

        <div class="form-group">
          <label for="input-folder-path">Output folder</label>
          <div class="row-center">
            <input type="text" id="input-folder-path" value="${escapeHtml(current)}" placeholder="/Users/.../Clipper/out or C:\\Clipper\\out" class="input-mono-sm">
            <button class="btn primary btn-nowrap" id="btn-browse-native" type="button" onclick="browseNativeFolder()">
              ${iconSvg('folder')} ${navigator.platform.toUpperCase().includes('MAC') ? 'Choose in Finder...' : 'Choose in Explorer...'}
            </button>
          </div>
        </div>

        <div class="row-wrap-gap2-top">
          <button class="btn btn-sm" type="button" onclick="setFolderPath('${escapeHtml(def)}')">Reset to default (../out)</button>
          <button class="btn btn-sm" type="button" onclick="testFolder()">Check folder</button>
        </div>

        <div id="folder-check-result" class="result-box ${exists ? 'is-ok' : ''}" ${exists ? '' : 'hidden'}>
          ${exists ? `Currently active: ${count} rendered clip${count === 1 ? '' : 's'} detected in folder.` : ''}
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn" onclick="closeFolderModal()">Cancel</button>
        <button class="btn primary" id="btn-save-folder" onclick="saveFolder()">Save and scan</button>
      </div>
    </div>
  `;
  showModal(modal, closeFolderModal);
}

function closeFolderModal() {
  hideModal(document.getElementById('folder-modal'));
}

async function browseNativeFolder() {
  const btn = document.getElementById('btn-browse-native');
  const box = document.getElementById('folder-check-result');
  const origHtml = btn ? btn.innerHTML : `${iconSvg('folder')} Browse`;

  if (btn) {
    btn.textContent = 'Selecting';
    btn.disabled = true;
  }

  if (box) {
    box.hidden = false;
    setBoxState(box, 'neutral');
    box.innerHTML = 'Choose the folder in the native Finder / Explorer window...';
  }

  const res = await fetchJson('/api/settings/folder/browse', { method: 'POST' });

  if (btn) {
    btn.innerHTML = origHtml;
    btn.disabled = false;
  }

  if (res && res.success && res.path) {
    const input = document.getElementById('input-folder-path');
    if (input) input.value = res.path;
    if (box) {
      setBoxState(box, 'ok');
      box.innerHTML = `${iconSvg('check')} Selected: <code>${escapeHtml(res.path)}</code> (${res.clipCount} rendered clip${res.clipCount === 1 ? '' : 's'} detected). Click "Save and scan" below to apply.`;
    }
  } else if (res && res.cancelled) {
    if (box) {
      setBoxState(box, 'neutral');
      box.innerHTML = 'Folder selection was cancelled.';
    }
  } else if (res && res.error) {
    if (box) {
      setBoxState(box, 'bad');
      box.innerHTML = `${iconSvg('cross')} ${escapeHtml(res.error)}`;
    }
  }
}

function setFolderPath(p) {
  const input = document.getElementById('input-folder-path');
  if (input) input.value = p;
  testFolder();
}

async function testFolder() {
  const pathVal = document.getElementById('input-folder-path')?.value.trim();
  const box = document.getElementById('folder-check-result');
  if (!pathVal || !box) return;

  box.hidden = false;
  setBoxState(box, 'neutral');
  box.innerHTML = 'Checking directory';

  const res = await fetchJson('/api/settings/folder/check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: pathVal })
  });

  if (res && res.exists && res.isDirectory) {
    setBoxState(box, 'ok');
    box.innerHTML = `${iconSvg('check')} Valid directory (${res.clipCount} rendered clip${res.clipCount === 1 ? '' : 's'} detected).`;
  } else {
    setBoxState(box, 'bad');
    box.innerHTML = `${iconSvg('cross')} ${escapeHtml(res?.error || 'Directory does not exist or is not accessible on this machine.')}`;
  }
}

async function saveFolder() {
  const pathVal = document.getElementById('input-folder-path')?.value.trim();
  const saveBtn = document.getElementById('btn-save-folder');
  if (!pathVal) {
    showError('Enter a folder path.');
    return;
  }

  saveBtn.textContent = 'Saving and scanning';
  saveBtn.disabled = true;

  const res = await fetchJson('/api/settings/folder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: pathVal })
  });

  saveBtn.textContent = 'Save and scan';
  saveBtn.disabled = false;

  if (res && res.success) {
    closeFolderModal();
    await updateFolderStatus();
    loadCurrentTab();
  } else {
    showError('Could not update the folder. Check the path and try again.', res?.error);
  }
}

function countryCodeText(code) {
  if (!code || typeof code !== 'string') return null;
  const clean = code.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(clean) ? clean : null;
}

async function updateNetworkStatus() {
  const data = await fetchJson('/api/network/status');
  if (data) {
    currentNetworkStatus = data;
    const flagEl = document.getElementById('network-flag');
    const labelEl = document.getElementById('network-label');
    const badgeEl = document.getElementById('network-badge');
    const btn = document.getElementById('btn-network');

    if (flagEl && labelEl && badgeEl) {
      if (data.ok && data.ip && data.ip !== 'Unavailable') {
        const isUS = (data.country || '').toUpperCase() === 'US';
        flagEl.innerHTML = iconSvg('globe');
        labelEl.textContent = `Egress: ${data.ip}`;

        if (data.proxy_configured) {
          badgeEl.textContent = isUS ? 'US proxy active' : 'Proxy active';
          badgeEl.className = 'badge badge-proxy';
        } else {
          badgeEl.textContent = isUS ? 'Direct (US)' : 'Direct';
          badgeEl.className = isUS ? 'badge badge-proxy' : 'badge badge-direct';
        }

        const locText = data.city && data.city !== 'Unknown'
          ? `${data.city}, ${data.country_name || data.country}`
          : (data.country_name || data.country || 'Unknown');
        btn?.setAttribute('title', `Egress IP: ${data.ip} (${locText}) - ${badgeEl.textContent}`);
      } else {
        flagEl.innerHTML = iconSvg('globe');
        labelEl.textContent = 'Egress: Offline';
        badgeEl.textContent = 'Offline';
        badgeEl.className = 'badge badge-direct';
        btn?.setAttribute('title', data.error || 'Network egress check failed');
      }
    }
  }
}

async function openNetworkModal() {
  const modal = mountModal('network-modal');

  const s = currentNetworkStatus || {};
  const isUS = (s.country || '').toUpperCase() === 'US';
  const countryText = countryCodeText(s.country);
  const location = s.city && s.city !== 'Unknown'
    ? `${s.city}, ${s.country_name || s.country}`
    : (s.country_name || s.country || 'Unknown');
  const ip = s.ip || 'Unavailable';
  const proxyConfigured = Boolean(s.proxy_configured);

  let statusBadgeHtml = '<span class="badge badge-direct">Direct connection</span>';
  if (proxyConfigured) {
    statusBadgeHtml = isUS
      ? '<span class="badge badge-proxy">US proxy active</span>'
      : '<span class="badge badge-proxy">Proxy active</span>';
  } else if (isUS) {
    statusBadgeHtml = '<span class="badge badge-proxy">Direct (US IP)</span>';
  }

  modal.innerHTML = `
    <div class="modal-dialog maxw-520">
      <div class="modal-header">
        <div class="row-center">
          <span class="text-lg">${iconSvg('globe')}</span>
          <h3 class="value-md">Network and US egress</h3>
        </div>
        ${modalCloseButton('closeNetworkModal()')}
      </div>
      <div class="modal-body col-gap4">
        <!-- Current Egress Status Card -->
        <div class="card-raised-col">
          <div class="row-between">
            <span class="label-dim-bold">Current public egress</span>
            ${statusBadgeHtml}
          </div>
          <div class="row-baseline-mt1">
            <div class="num-lg">
              ${escapeHtml(ip)}
            </div>
            <div class="text-dim-sm">
              ${iconSvg('globe')} ${escapeHtml(location)}${countryText ? ' (' + countryText + ')' : ''}
            </div>
          </div>
        </div>

        <!-- US Proxy Configuration -->
        <div class="col-gap2">
          <label for="input-proxy-url" class="heading-sm-between">
            <span>US proxy</span>
            <span class="text-dim-xs-normal">Node.js Native Proxy</span>
          </label>
          <p class="text-dim-xs-loose">
            Routes all outbound API calls, YouTube/Instagram video uploads, and reward claims through a dedicated US IP. Supports <code>http://</code>, <code>https://</code>, or <code>socks5://</code>.
          </p>
          <div class="row-center">
            <input type="text" id="input-proxy-url" placeholder="http://username:password@us-ip:port" class="input-readonly-mono">
          </div>
        </div>

        <!-- Feedback alert box -->
        <div id="proxy-test-result" class="result-box" hidden></div>
      </div>
      <div class="modal-footer row-between">
        <div class="row-gap2">
          <button class="btn btn-sm" type="button" onclick="refreshNetworkEgress(this)">
            ${iconSvg('refresh')} Refresh Egress
          </button>
          ${proxyConfigured ? `
            <button class="btn btn-sm btn-bad-outline" type="button" onclick="disableProxy()">
              Disable Proxy (Use Direct)
            </button>
          ` : ''}
        </div>
        <div class="row-gap2">
          <button class="btn" onclick="closeNetworkModal()">Close</button>
          <button class="btn primary" id="btn-save-proxy" onclick="saveProxySettings()">Test & Save Proxy</button>
        </div>
      </div>
    </div>
  `;
  showModal(modal, closeNetworkModal);
}

function closeNetworkModal() {
  hideModal(document.getElementById('network-modal'));
}
window.closeNetworkModal = closeNetworkModal;

async function refreshNetworkEgress(btn) {
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Checking';
  }
  await updateNetworkStatus();
  openNetworkModal();
}
window.refreshNetworkEgress = refreshNetworkEgress;

async function saveProxySettings() {
  const input = document.getElementById('input-proxy-url');
  const box = document.getElementById('proxy-test-result');
  const btn = document.getElementById('btn-save-proxy');
  const proxyUrl = (input?.value || '').trim();

  if (!proxyUrl) {
    showError('Enter a proxy URL such as http://username:password@us-ip:port, or use Disable proxy to clear it.');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Testing connection';
  }
  if (box) {
    box.hidden = false;
    setBoxState(box, 'info');
    box.textContent = 'Connecting through proxy and verifying egress IP...';
  }

  const res = await fetchJson('/api/network/proxy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ proxyUrl })
  });

  if (btn) {
    btn.disabled = false;
    btn.textContent = 'Test & Save Proxy';
  }

  if (res && res.ok) {
    if (box) {
      const countryText = countryCodeText(res.country);
      box.hidden = false;
      setBoxState(box, 'ok');
      box.innerHTML = `${iconSvg('check')} Proxy connected. Verified egress: <strong>${escapeHtml(res.ip)}</strong> (${escapeHtml(res.city || '')}, ${escapeHtml(res.country_name || res.country || '')}${countryText ? ', ' + countryText : ''})`;
    }
    await updateNetworkStatus();
    setTimeout(() => {
      openNetworkModal();
    }, 1500);
  } else {
    if (box) {
      box.hidden = false;
      setBoxState(box, 'bad');
      box.innerHTML = `${iconSvg('cross')} ${escapeHtml(res?.error || 'Could not connect through the proxy. Check the host, port and credentials and try again.')}`;
    }
  }
}
window.saveProxySettings = saveProxySettings;

async function disableProxy() {
  if (!confirm('Turn off the US proxy and use a direct connection?')) return;
  const res = await fetchJson('/api/network/proxy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ proxyUrl: '' })
  });
  if (res && res.ok) {
    await updateNetworkStatus();
    openNetworkModal();
  } else {
    showError('Could not disable the proxy. Try again.', res?.error);
  }
}
window.disableProxy = disableProxy;

async function retryBountyPost(postId, btn) {
  if (!postId) return;
  const orig = btn ? btn.innerText : '';
  if (btn) {
    btn.innerText = 'Submitting';
    btn.disabled = true;
  }
  try {
    const res = await fetchJson('/api/bounties/retry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ post_id: postId })
    });
    if (res && res.ok) {
      renderQueue(document.getElementById('main-content'));
    } else {
      showError('Could not submit to the bounty campaign. Try again.', res?.error);
    }
  } catch (e) {
    showError('Could not submit to the bounty campaign. Try again.', e.message);
  } finally {
    if (btn) {
      btn.innerText = orig;
      btn.disabled = false;
    }
  }
}
window.retryBountyPost = retryBountyPost;

async function retryBountyClip(clipId, btn) {
  const clip = window.lastQueueClips?.find(c => c.clip_id === clipId);
  const livePost = clip?.posts?.find(p => p.live_url);
  if (livePost) {
    await retryBountyPost(livePost.post_id || livePost.id, btn);
  } else {
    showError('This clip has no live URL yet.');
  }
}
window.retryBountyClip = retryBountyClip;

// Navigation event listeners
document.querySelectorAll('nav.rail-nav button').forEach(btn => {
  btn.addEventListener('click', () => {
    setActiveRailTab(btn);
    activeTab = btn.getAttribute('data-tab');
    try {
      const url = new URL(window.location);
      url.searchParams.set('tab', activeTab);
      window.history.replaceState(null, '', url);
    } catch {}
    loadCurrentTab();
  });
});

document.getElementById('btn-toggle-automation')?.addEventListener('click', () => toggleAutomation());
document.getElementById('btn-network')?.addEventListener('click', openNetworkModal);
document.getElementById('btn-folder')?.addEventListener('click', openFolderModal);

// Sync initial tab from URL params if present
try {
  const urlParams = new URLSearchParams(window.location.search);
  const initialTab = urlParams.get('tab');
  if (initialTab && document.querySelector(`nav.rail-nav button[data-tab="${initialTab}"]`)) {
    const btn = document.querySelector(`nav.rail-nav button[data-tab="${initialTab}"]`);
    setActiveRailTab(btn);
    activeTab = initialTab;
  }
} catch {}

function formatPhoneCode(code) {
  const digits = String(code || '').replace(/\s+/g, '');
  if (!digits) return '';
  return digits.length === 6 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits;
}

// Top-bar tunnel ("Phone link"): status, start, and details modal.
async function updateTunnelStatus() {
  const btn = document.getElementById('btn-tunnel');
  if (!btn) return;
  const t = await fetchJson('/api/tunnel/status').catch(() => null);
  if (t && t.ok) currentTunnelStatus = t;
  const on = !!(t && t.ok && t.running && t.publicUrl);
  btn.dataset.on = on ? '1' : '';
  const codeText = on ? formatPhoneCode(t.remoteCode) : '';
  const label = document.getElementById('tunnel-label');
  if (label) label.textContent = on && codeText ? `Phone link · ${codeText}` : 'Phone link';
  const badge = document.getElementById('tunnel-badge');
  if (badge) {
    badge.textContent = on ? 'On' : 'Off';
    badge.className = `badge ${on ? 'badge-proxy' : 'badge-direct'}`;
  }
  btn.title = on
    ? `Phone link on: ${t.publicUrl} (click to open details)`
    : 'Start a public link so you can open Distro on your phone. Instagram posting also starts it when needed.';
}

async function openPhoneLinkModal() {
  const fresh = await fetchJson('/api/tunnel/status').catch(() => null);
  if (fresh && fresh.ok) currentTunnelStatus = fresh;
  const status = (fresh && fresh.ok) ? fresh : currentTunnelStatus;
  if (!status || !status.running || !status.publicUrl) {
    await updateTunnelStatus();
    showError('Phone link is off.');
    return;
  }

  const modal = mountModal('phone-link-modal');
  const closeModal = () => hideModal(modal, true);
  const startedDate = status.startedAt ? new Date(status.startedAt) : null;
  const startedText = startedDate && !Number.isNaN(startedDate.getTime())
    ? `Started ${startedDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : '';
  const codeText = formatPhoneCode(status.remoteCode) || '------';

  modal.innerHTML = `
    <div class="modal-dialog maxw-520">
      <div class="modal-header">
        <h3 class="value-md">Phone link</h3>
        ${modalCloseButton('')}
      </div>
      <div class="modal-body col-gap3">
        <div class="row-between row-center-wrap">
          <span class="row-center">
            <span class="dot-ok" aria-hidden="true"></span>
            <span class="status-text-ok">Phone link is on</span>
          </span>
          ${startedText ? `<span class="text-dim-xs">${escapeHtml(startedText)}</span>` : ''}
        </div>

        <div class="well-box col-gap2">
          <span class="label-dim-bold">6-digit code</span>
          <div id="phone-link-code" class="phone-code">${escapeHtml(codeText)}</div>
        </div>

        <div class="well-box col-gap2">
          <span class="label-dim-bold">Link</span>
          <div class="phone-link-row">
            <span id="phone-link-url" class="phone-link-url">${escapeHtml(status.publicUrl)}</span>
            <button type="button" class="btn btn-sm btn-nowrap" id="btn-copy-phone-link">
              ${iconSvg('copy')} <span>Copy</span>
            </button>
          </div>
          <div id="phone-link-qr" class="phone-qr-slot"></div>
        </div>

        <p class="text-dim-xs-loose">
          Open the link on your phone, then type the code. The link and code change each time you turn this on.
        </p>
      </div>
      <div class="modal-footer row-between row-center-wrap">
        <button type="button" class="btn" id="btn-rotate-phone-code">New code</button>
        <button type="button" class="btn danger" id="btn-stop-phone-link">Turn off</button>
      </div>
    </div>
  `;

  const closeBtn = modal.querySelector('.modal-close');
  if (closeBtn) closeBtn.onclick = closeModal;
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  const copyBtn = modal.querySelector('#btn-copy-phone-link');
  const copyLabel = copyBtn?.querySelector('span');
  if (copyBtn) {
    copyBtn.onclick = () => {
      const currentUrl = modal.querySelector('#phone-link-url')?.textContent || status.publicUrl;
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
        showError('Clipboard is unavailable. Copy the link from the box above.');
        return;
      }
      navigator.clipboard.writeText(currentUrl).then(() => {
        showToast('Link copied', 'ok');
        if (copyLabel) {
          copyLabel.textContent = 'Copied';
          setTimeout(() => {
            if (copyLabel.isConnected) copyLabel.textContent = 'Copy';
          }, 2000);
        }
      }).catch(() => {
        showError('Could not copy the link. Copy it from the box above.');
      });
    };
  }

  const rotateBtn = modal.querySelector('#btn-rotate-phone-code');
  const stopBtn = modal.querySelector('#btn-stop-phone-link');
  const codeEl = modal.querySelector('#phone-link-code');

  if (rotateBtn) {
    rotateBtn.onclick = async () => {
      rotateBtn.disabled = true;
      rotateBtn.textContent = 'Updating...';
      try {
        const res = await fetchJson('/api/tunnel/rotate', { method: 'POST' });
        if (res && res.ok && res.remoteCode) {
          if (codeEl) codeEl.textContent = formatPhoneCode(res.remoteCode);
          if (currentTunnelStatus) currentTunnelStatus.remoteCode = res.remoteCode;
          await updateTunnelStatus();
          showToast('New code ready. Connected phones must sign in again.', 'ok');
        } else {
          showError('Could not create a new code. Try again.', res?.error);
          if (res?.code === 'TUNNEL_OFF') await updateTunnelStatus();
        }
      } finally {
        rotateBtn.disabled = false;
        rotateBtn.textContent = 'New code';
      }
    };
  }

  if (stopBtn) {
    stopBtn.onclick = async () => {
      const confirmed = await confirmDialog({
        title: 'Turn off phone link?',
        lines: ['Connected phones will be signed out. Instagram posting starts the link again when needed.'],
        confirmLabel: 'Turn off'
      });
      if (!confirmed) return;
      stopBtn.disabled = true;
      if (rotateBtn) rotateBtn.disabled = true;
      stopBtn.textContent = 'Turning off...';
      try {
        const res = await fetchJson('/api/tunnel/stop', { method: 'POST' });
        await updateTunnelStatus();
        if (res && res.ok) {
          closeModal();
        } else {
          showError('Could not turn off the phone link. Try again.', res?.error);
        }
      } finally {
        if (stopBtn.isConnected) {
          stopBtn.disabled = false;
          stopBtn.textContent = 'Turn off';
        }
        if (rotateBtn && rotateBtn.isConnected) rotateBtn.disabled = false;
      }
    };
  }

  const qrEl = modal.querySelector('#phone-link-qr');
  if (qrEl && typeof window.renderDistroQr === 'function') {
    try {
      window.renderDistroQr(qrEl, status.publicUrl);
    } catch (err) {
      console.error('QR render error:', err);
    }
  }

  showModal(modal, closeModal);
}

async function toggleTunnel() {
  const btn = document.getElementById('btn-tunnel');
  if (!btn || btn.disabled) return;
  if (btn.dataset.on === '1') {
    await openPhoneLinkModal();
    return;
  }
  const label = document.getElementById('tunnel-label');
  btn.disabled = true;
  if (label) label.textContent = 'Starting...';
  let res = null;
  try {
    res = await fetchJson('/api/tunnel/start', { method: 'POST' });
  } finally {
    btn.disabled = false;
  }
  await updateTunnelStatus();
  if (res && res.ok) {
    btn.focus({ preventScroll: true });
    await openPhoneLinkModal();
  } else {
    showError('Could not start the phone link. Try again.', res?.error);
  }
}
window.toggleTunnel = toggleTunnel;
window.openPhoneLinkModal = openPhoneLinkModal;

// Initial load
updateTunnelStatus();
setInterval(updateTunnelStatus, 30000);
updateAutomationStatus();
updateFolderStatus();
updateNetworkStatus();
setInterval(updateNetworkStatus, 60000);
loadCurrentTab();
