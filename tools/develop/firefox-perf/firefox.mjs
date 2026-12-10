// A separate Firefox for measurements: its own profile, the Gecko profiler recording from start, Puppeteer attached
// over WebDriver BiDi. The profile is written on quit (MOZ_PROFILER_SHUTDOWN).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

// a dedicated copy with updates off (README): launching the everyday install can start its staged update
const FIREFOX = process.env.FF_BIN || path.join(os.homedir(), 'Applications/FirefoxTest.app/Contents/MacOS/firefox');

// only what keeps first-run UI and background traffic away; what affects performance stays at Firefox defaults
const PREFS = {
  'remote.prefs.recommended': false, // no WebDriver test prefs (slow-script bar off, focus test mode, ...)
  'browser.shell.checkDefaultBrowser': false,
  'browser.startup.homepage_override.mstone': 'ignore',
  'browser.startup.page': 0,
  'browser.aboutwelcome.enabled': false,
  'trailhead.firstrun.didSeeAboutWelcome': true,
  'datareporting.policy.dataSubmissionEnabled': false,
  'datareporting.healthreport.uploadEnabled': false,
  'toolkit.telemetry.reportingpolicy.firstRun': false,
  'app.update.auto': false,
  'app.update.disabledForTesting': true,
  'browser.discovery.enabled': false,
  'extensions.autoDisableScopes': 0,
  'browser.tabs.warnOnClose': false,
  'browser.warnOnQuitShortcut': false,
  'browser.sessionstore.resume_from_crash': false,
  'dom.max_script_run_time': 10, // the Firefox default, stated: the slow-script bar can show
  'network.http.max-persistent-connections-per-server': 64, // the mock is HTTP/1.1 (6 streams per host); vendor APIs are HTTP/2
};

/**
 * @param {{ profileDir: string, port?: number, profilerOut?: string | null, profilerDuration?: number, profilerInterval?: number,
 *   extraArgs?: string[], log?: (...args: any[]) => void }} options
 */
export async function launchFirefox({ profileDir, port = 9333, profilerOut = null, profilerDuration = 200, profilerInterval = 1, extraArgs = [], log = console.log }) {
  if (!fs.existsSync(FIREFOX)) throw new Error(`no Firefox at ${FIREFOX}: set FF_BIN (see README)`);
  fs.mkdirSync(profileDir, { recursive: true });
  fs.writeFileSync(path.join(profileDir, 'user.js'), Object.entries(PREFS).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n') + '\n');

  const env = { ...process.env };
  if (profilerOut) Object.assign(env, {
    MOZ_PROFILER_STARTUP: '1',
    MOZ_PROFILER_STARTUP_FEATURES: 'js,stackwalk,processcpu',
    MOZ_PROFILER_STARTUP_FILTERS: 'GeckoMain,Compositor,Renderer,DOM Worker,StyleThread',
    MOZ_PROFILER_STARTUP_INTERVAL: String(profilerInterval),
    MOZ_PROFILER_STARTUP_DURATION: String(profilerDuration), // seconds kept: the end of the run
    MOZ_PROFILER_STARTUP_ENTRIES: '1GiB',
    MOZ_PROFILER_SHUTDOWN: profilerOut,
  });

  const child = spawn(FIREFOX, ['-no-remote', '-profile', profileDir, `--remote-debugging-port=${port}`, ...extraArgs, 'about:blank'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
  const wsUrl = await new Promise((resolve, reject) => {
    let out = '';
    const onData = (data) => {
      out += data;
      const match = /WebDriver BiDi listening on (ws:\/\/\S+)/.exec(out);
      if (match) resolve(match[1]);
    };
    child.stderr.on('data', onData);
    child.stdout.on('data', onData);
    child.once('exit', () => reject(new Error('Firefox exited before BiDi was up:\n' + out.slice(-2000))));
    setTimeout(() => reject(new Error('no BiDi after 30 s:\n' + out.slice(-2000))), 30_000);
  });
  const browser = await puppeteer.connect({ browserWSEndpoint: wsUrl.replace(/\/?$/, '') + '/session', protocol: 'webDriverBiDi', defaultViewport: null });
  log(`[firefox] pid ${child.pid}, BiDi ${wsUrl}${profilerOut ? `, profile -> ${profilerOut}` : ''}`);

  async function close() {
    try { await browser.close(); } catch (error) { log('[firefox] close:', error?.message); }
    const done = await Promise.race([exited, new Promise(resolve => setTimeout(() => resolve(null), 120_000))]);
    if (!done) { log('[firefox] still running after 120 s, killed'); child.kill('SIGKILL'); }
  }

  return { browser, child, close };
}
