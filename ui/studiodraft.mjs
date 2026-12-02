// Unsaved Studio edits, kept in the browser so a crash or a reload does not lose them. Import-free; the storage is passed in.
// Browser storage can be blocked or full, so every call is wrapped and the Studio works the same without it.
export const draftKey = (clip) => 'clipper.studio.draft.' + clip;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// The saved draft for this clip, or null when there is none or it matches the saved look. Fields a newer version added
// are filled in from the saved look, so a draft from before an update does not look like an edit.
export function readDraft(storage, clip, saved) {
  try {
    const d = JSON.parse(storage.getItem(draftKey(clip)));
    if (!d || typeof d.look !== 'object' || d.look === null || Array.isArray(d.look)) return null;
    const look = { ...saved, ...d.look };
    return same(look, saved) ? null : { look, at: Number(d.at) || 0 };
  } catch { return null; }
}

// Keeps `look` as the draft while it differs from the saved look, and removes the draft when they match.
export function writeDraft(storage, clip, look, saved, now = Date.now()) {
  try {
    if (same(look, saved)) storage.removeItem(draftKey(clip));
    else storage.setItem(draftKey(clip), JSON.stringify({ look, at: now }));
  } catch { /* blocked or full */ }
}

export function clearDraft(storage, clip) {
  try { storage.removeItem(draftKey(clip)); } catch { /* blocked */ }
}
