import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Invokes native macOS Finder or Windows File Explorer folder chooser dialog.
 * Returns { success: true, path: string } or { cancelled: true } or { error: string }.
 */
export function openNativeFolderPicker(initialPath = '') {
  return new Promise((resolve) => {
    const platform = process.platform;

    if (platform === 'darwin') {
      let defaultClause = '';
      if (initialPath && fs.existsSync(initialPath)) {
        const safe = path.resolve(initialPath).replace(/"/g, '\\"');
        defaultClause = ` default location (POSIX file "${safe}")`;
      }

      const script = `
        try
          tell application "System Events" to activate
          set f to (choose folder with prompt "Select Clipper Out Directory"${defaultClause})
          return POSIX path of f
        on error number -128
          return "USER_CANCELLED"
        end try
      `;

      execFile('osascript', ['-e', script], { timeout: 120000 }, (err, stdout, stderr) => {
        if (err) {
          const msg = (stderr || err.message || '').toLowerCase();
          if (msg.includes('user cancel') || msg.includes('cancelled') || err.code === 1) {
            return resolve({ cancelled: true });
          }
          return resolve({ error: stderr.trim() || err.message });
        }
        const out = stdout.trim();
        if (out === 'USER_CANCELLED' || !out) {
          return resolve({ cancelled: true });
        }
        return resolve({ success: true, path: path.resolve(out) });
      });
    } else if (platform === 'win32') {
      let psCommand = `Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.FolderBrowserDialog; $f.Description = 'Select Clipper Out Directory'; $f.ShowNewFolderButton = $true; $f.AutoUpgradeEnabled = $true;`;
      if (initialPath && fs.existsSync(initialPath)) {
        const safe = path.resolve(initialPath).replace(/'/g, "''");
        psCommand += ` if (Test-Path -Path '${safe}') { $f.SelectedPath = '${safe}'; };`;
      }
      psCommand += ` if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $f.SelectedPath } else { Write-Output 'USER_CANCELLED' }`;

      execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', psCommand], { timeout: 120000 }, (err, stdout, stderr) => {
        if (err) {
          return resolve({ error: stderr.trim() || err.message });
        }
        const out = stdout.trim();
        if (out === 'USER_CANCELLED' || !out) {
          return resolve({ cancelled: true });
        }
        return resolve({ success: true, path: path.resolve(out) });
      });
    } else {
      resolve({ error: `Native folder picker dialog is not supported on ${platform}. Please enter path manually.` });
    }
  });
}
