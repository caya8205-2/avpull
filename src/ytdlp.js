import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { resolveFfmpeg, isFirefoxBrowser, isVideoFormat, isAudioFormat, safeFilename, formatBytes } from './lib.js';
import { isYouTubeUrl } from './platform.js';
import { log, c } from './ui.js';

export { isFirefoxBrowser };

export const SUPPORTED_COOKIE_BROWSERS = [
  'firefox',
  'brave',
  'chrome',
  'edge',
  'opera',
  'operagx',
  'vivaldi',
  'chromium',
  'safari',
  'whale',
];

let _ytdlpCached = null;
const _failedCookieBrowsers = new Set();

export function isBrowserCookieError(message) {
  return /cookie|database|dpapi|decrypt|keyring|keychain|secretstorage|kwallet/i.test(message || '');
}

/** Resolve yt-dlp binary path: youtube-dl-exec → exe dir → PATH */
export async function resolveYtDlp() {
  if (_ytdlpCached) return _ytdlpCached;

  // 1. Try youtube-dl-exec's binary directory
  try {
    const require = createRequire(import.meta.url);
    const pkgDir = path.dirname(require.resolve('youtube-dl-exec/package.json'));
    const ext = process.platform === 'win32' ? '.exe' : '';
    const binPath = path.join(pkgDir, 'bin', `yt-dlp${ext}`);
    if (fs.existsSync(binPath)) {
      _ytdlpCached = binPath;
      return _ytdlpCached;
    }
  } catch {}

  // 2. Try next to the running executable (compiled binary)
  const exeDir = path.dirname(process.execPath);
  const candidates = [
    path.join(exeDir, 'yt-dlp.exe'),
    path.join(exeDir, 'yt-dlp')
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        _ytdlpCached = candidate;
        return _ytdlpCached;
      }
    } catch {}
  }

  // 3. Fallback to PATH
  _ytdlpCached = 'yt-dlp';
  return _ytdlpCached;
}

/** Spawn yt-dlp and return a promise that resolves with { stdout, stderr }. */
function runYtDlp(args, { onStderr } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(_ytdlpCached || 'yt-dlp', args, {
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (d) => { stdout += d; });
    proc.stderr.on('data', (d) => {
      stderr += d;
      onStderr?.(d.toString());
    });

    proc.on('error', (err) => {
      if (err.code === 'ENOENT') {
        reject(new Error(
          'yt-dlp not found. Install via: npm install -g avpull (or place yt-dlp binary next to avpull)'
        ));
      } else {
        reject(err);
      }
    });

    proc.on('close', (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        const msg = stderr.trim().split('\n')
          .filter((l) => l.startsWith('ERROR:'))
          .pop() || stderr.trim().split('\n').pop() || `yt-dlp exited with code ${code}`;
        const err = new Error(msg);
        err.stderr = stderr;
        reject(err);
      }
    });
  });
}

function getOperaGxProfileDir() {
  const platform = process.platform;
  if (platform === 'win32') {
    return path.join(process.env.APPDATA || '', 'Opera Software', 'Opera GX Stable');
  }
  if (platform === 'darwin') {
    return path.join(process.env.HOME || '', 'Library', 'Application Support', 'com.operasoftware.OperaGX');
  }
  return path.join(process.env.HOME || '', '.config', 'opera-gx');
}

/** Normalize browser names for yt-dlp (e.g. operagx -> opera:<Opera GX profile path>). */
export function resolveCookiesBrowserArg(browser) {
  const trimmed = String(browser || '').trim();
  if (!trimmed) return null;

  const gxMatch = trimmed.match(/^opera[-_]?gx(?::(.*))?$/i);
  if (gxMatch) {
    const profileSuffix = gxMatch[1]?.trim();
    if (profileSuffix) return `opera:${profileSuffix}`;
    const gxDir = getOperaGxProfileDir();
    if (gxDir && fs.existsSync(gxDir)) return `opera:${gxDir}`;
    return 'opera';
  }

  return trimmed;
}

export function detectDefaultBrowser() {
  const platform = process.platform;
  if (platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || '';
    const appData = process.env.APPDATA || '';
    if (fs.existsSync(path.join(appData, 'Mozilla', 'Firefox', 'Profiles'))) return 'firefox';
    if (fs.existsSync(path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'User Data'))) return 'brave';
    if (fs.existsSync(path.join(localAppData, 'Google', 'Chrome', 'User Data'))) return 'chrome';
    if (fs.existsSync(path.join(localAppData, 'Microsoft', 'Edge', 'User Data'))) return 'edge';
    if (fs.existsSync(path.join(appData, 'Opera Software', 'Opera GX Stable'))) return 'operagx';
    if (fs.existsSync(path.join(appData, 'Opera Software', 'Opera Stable'))) return 'opera';
    if (fs.existsSync(path.join(localAppData, 'Vivaldi', 'User Data'))) return 'vivaldi';
    if (fs.existsSync(path.join(localAppData, 'Chromium', 'User Data'))) return 'chromium';
    if (fs.existsSync(path.join(localAppData, 'Naver', 'Naver Whale', 'User Data'))) return 'whale';
  } else if (platform === 'darwin') {
    const home = process.env.HOME || '';
    if (fs.existsSync(path.join(home, 'Library/Application Support/Firefox/Profiles'))) return 'firefox';
    if (
      fs.existsSync(path.join(home, 'Library/Cookies/Cookies.binarycookies')) ||
      fs.existsSync(path.join(home, 'Library/Containers/com.apple.Safari/Data/Library/Cookies/Cookies.binarycookies'))
    ) return 'safari';
    if (fs.existsSync(path.join(home, 'Library/Application Support/BraveSoftware/Brave-Browser'))) return 'brave';
    if (fs.existsSync(path.join(home, 'Library/Application Support/Google/Chrome'))) return 'chrome';
    if (fs.existsSync(path.join(home, 'Library/Application Support/Microsoft Edge'))) return 'edge';
    if (fs.existsSync(path.join(home, 'Library/Application Support/com.operasoftware.OperaGX'))) return 'operagx';
    if (fs.existsSync(path.join(home, 'Library/Application Support/com.operasoftware.Opera'))) return 'opera';
    if (fs.existsSync(path.join(home, 'Library/Application Support/Vivaldi'))) return 'vivaldi';
    if (fs.existsSync(path.join(home, 'Library/Application Support/Chromium'))) return 'chromium';
    if (fs.existsSync(path.join(home, 'Library/Application Support/Naver/Whale'))) return 'whale';
  } else {
    const home = process.env.HOME || '';
    if (
      fs.existsSync(path.join(home, '.mozilla/firefox')) ||
      fs.existsSync(path.join(home, 'snap/firefox/common/.mozilla/firefox')) ||
      fs.existsSync(path.join(home, '.var/app/org.mozilla.firefox/.mozilla/firefox'))
    ) return 'firefox';
    if (
      fs.existsSync(path.join(home, '.config/BraveSoftware/Brave-Browser')) ||
      fs.existsSync(path.join(home, '.config/BraveSoftware'))
    ) return 'brave';
    if (fs.existsSync(path.join(home, '.config/google-chrome'))) return 'chrome';
    if (fs.existsSync(path.join(home, '.config/chromium'))) return 'chromium';
    if (fs.existsSync(path.join(home, '.config/microsoft-edge'))) return 'edge';
    if (fs.existsSync(path.join(home, '.config/opera'))) return 'opera';
    if (fs.existsSync(path.join(home, '.config/vivaldi'))) return 'vivaldi';
    if (fs.existsSync(path.join(home, '.config/naver-whale'))) return 'whale';
  }
  return null;
}

/** Get media info via --dump-single-json. Returns parsed JSON object. */
export async function getMediaInfo(url, { cookies, cookiesBrowser } = {}) {
  await resolveYtDlp();
  const resolvedBrowser = cookiesBrowser && !_failedCookieBrowsers.has(cookiesBrowser)
    ? resolveCookiesBrowserArg(cookiesBrowser)
    : null;
  const effectiveBrowser = resolvedBrowser && !_failedCookieBrowsers.has(resolvedBrowser)
    ? resolvedBrowser
    : null;
  const args = ['--dump-single-json', '--no-playlist'];

  if (effectiveBrowser) args.push('--cookies-from-browser', effectiveBrowser);
  if (cookies) args.push('--cookies', cookies);

  args.push(url);
  try {
    const { stdout } = await runYtDlp(args);
    return JSON.parse(stdout);
  } catch (err) {
    if (effectiveBrowser && isBrowserCookieError(`${err.message}\n${err.stderr || ''}`)) {
      _failedCookieBrowsers.add(cookiesBrowser);
      _failedCookieBrowsers.add(effectiveBrowser);
      const fallbackArgs = ['--dump-single-json', '--no-playlist'];
      if (cookies) fallbackArgs.push('--cookies', cookies);
      fallbackArgs.push(url);
      const { stdout } = await runYtDlp(fallbackArgs);
      return JSON.parse(stdout);
    }
    throw err;
  }
}

export async function downloadWithYtDlp(opts) {
  const resolvedBrowser = opts.cookiesBrowser && !_failedCookieBrowsers.has(opts.cookiesBrowser)
    ? resolveCookiesBrowserArg(opts.cookiesBrowser)
    : null;
  const effectiveBrowser = resolvedBrowser && !_failedCookieBrowsers.has(resolvedBrowser)
    ? resolvedBrowser
    : null;
  try {
    return await executeYtDlp({ ...opts, cookiesBrowser: effectiveBrowser });
  } catch (err) {
    if (effectiveBrowser && isBrowserCookieError(`${err.message}\n${err.stderr || ''}`)) {
      _failedCookieBrowsers.add(opts.cookiesBrowser);
      _failedCookieBrowsers.add(effectiveBrowser);
      return await executeYtDlp({ ...opts, cookiesBrowser: null });
    }
    throw err;
  }
}

async function executeYtDlp(opts) {
  const { url, destNoExt, targetExt, quality, cookies, cookiesBrowser, forceMp4Stream, onProgress } = opts;
  const ytdlp = await resolveYtDlp();
  const ffmpegPath = await resolveFfmpeg();

  fs.mkdirSync(path.dirname(destNoExt), { recursive: true });

  const args = ['--no-playlist', '--newline'];

  // Tell yt-dlp where ffmpeg is
  args.push('--ffmpeg-location', path.dirname(ffmpegPath));

  // Cookies
  const resolvedBrowser = resolveCookiesBrowserArg(cookiesBrowser);
  if (resolvedBrowser) args.push('--cookies-from-browser', resolvedBrowser);
  if (cookies) args.push('--cookies', cookies);

  // Format & quality selection
  const isVideo = isVideoFormat(targetExt);
  const isAudio = isAudioFormat(targetExt);

  if (forceMp4Stream) {
    // Progressive MP4 stream format (format 22/18 / best mp4) - YouTube CDN never blocks this
    if (isAudio) {
      args.push('-f', '18/best[ext=mp4]/best');
      args.push('-x', '--audio-format', targetExt);
      const q = Number(quality);
      if (Number.isFinite(q) && q > 0) {
        args.push('--audio-quality', `${q}k`);
      }
    } else {
      const q = quality || 'best';
      if (q === 'best') {
        args.push('-f', 'best[ext=mp4]/22/18/best');
      } else {
        args.push('-f', `best[ext=mp4][height<=${q}]/22[height<=${q}]/18/best`);
      }
      args.push('--merge-output-format', targetExt);
    }
  } else if (isAudio) {
    args.push('-x', '--audio-format', targetExt);
    const q = Number(quality);
    if (Number.isFinite(q) && q > 0) {
      args.push('--audio-quality', `${q}k`);
    }
  } else if (isVideo) {
    const q = quality || '1080';
    if (q === 'best') {
      args.push('-f', 'bv*+ba/b');
    } else {
      // Try requested quality first, fallback to best available
      args.push('-f', `bv*[height<=${q}]+ba/b[height<=${q}]/bv*+ba/b`);
    }
    args.push('--merge-output-format', targetExt);
  } else {
    // Unknown format, let yt-dlp decide
    args.push('-f', 'best');
  }

  // Output template: use destNoExt + let yt-dlp fill extension
  args.push('-o', `${destNoExt}.%(ext)s`);

  args.push(url);

  await new Promise((resolve, reject) => {
    const proc = spawn(ytdlp, args, { stdio: ['ignore', 'pipe', 'pipe'] });

    let stderrBuf = '';

    proc.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString();
    });

    proc.stdout.on('data', (chunk) => {
      const line = chunk.toString();
      // Parse yt-dlp progress: "[download]  45.2% of  12.34MiB ..."
      const match = line.match(/\[download\]\s+([\d.]+)%/);
      if (match && onProgress) {
        onProgress({ percent: parseFloat(match[1]) });
      }
    });

    proc.on('error', (err) => {
      if (err.code === 'ENOENT') {
        reject(new Error(
          'yt-dlp not found. Install via: npm install -g avpull (or place yt-dlp binary next to avpull)'
        ));
      } else {
        reject(err);
      }
    });

    proc.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        // Extract the most useful error line from stderr
        const errLine = stderrBuf.trim().split('\n')
          .filter((l) => l.startsWith('ERROR:'))
          .pop() || stderrBuf.trim().split('\n').pop() || `yt-dlp exited with code ${code}`;
        const err = new Error(errLine);
        err.stderr = stderrBuf;
        reject(err);
      }
    });
  });

  // Find the actual output file (yt-dlp may have adjusted the extension)
  const expectedPath = `${destNoExt}.${targetExt}`;
  if (fs.existsSync(expectedPath)) {
    return expectedPath;
  }

  // Fallback: look for any file matching destNoExt.*
  const dir = path.dirname(destNoExt);
  const base = path.basename(destNoExt);
  const files = fs.readdirSync(dir).filter((f) => f.startsWith(base));
  if (files.length > 0) {
    return path.join(dir, files[files.length - 1]);
  }

  return expectedPath;
}
