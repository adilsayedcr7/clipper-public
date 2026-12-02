// Studio keys for the trim marks. Import-free so the tests can load it.
// Q goes to the in point, W to the out point, Alt+X clears both marks. Ctrl, Cmd and Shift shortcuts are left to the browser.
// Alt+X is matched by its key code: on a Mac the character it types is "≈", not "x".
export function trimKeyAction(e) {
  if (e.ctrlKey || e.metaKey) return null;
  if (e.altKey) return e.code === 'KeyX' && !e.shiftKey ? 'clearTrim' : null;
  if (e.shiftKey) return null;
  const k = String(e.key).toLowerCase();
  return k === 'q' ? 'toIn' : k === 'w' ? 'toOut' : null;
}
