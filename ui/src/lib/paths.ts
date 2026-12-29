// Paths the native side hands the webview. No imports, so both the platform
// layer and the components can use it without an import cycle.

/**
 * A picture's full path in the images folder, joined the way the folder's own
 * system writes paths: `\\` for a Windows path (a drive letter or `\\server`),
 * `/` everywhere else (Linux, macOS).
 */
export function picturePath(dir: string, file: string): string {
  const windows = /^[A-Za-z]:[\\/]|^\\\\/.test(dir);
  const sep = windows ? "\\" : "/";
  return dir.endsWith(sep) ? `${dir}${file}` : `${dir}${sep}${file}`;
}
