// Starts the Chrome that is already installed and controls it over its own debugging protocol. Only what the tests need.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const PLACES = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'];
const WAIT_LIMIT = 5000;

const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

export async function openChrome() {
  const program = process.env.CHROME_PATH ?? PLACES.find(place => fs.existsSync(place));
  if (!program) throw new Error('Chrome was not found. Set CHROME_PATH to where it is.');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'culturo-chrome-'));
  const chrome = spawn(program, ['--headless=new', '--remote-debugging-port=0', '--no-first-run', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let output = '';
  const address = await new Promise((resolve, reject) => {
    chrome.on('error', reject);
    chrome.on('exit', () => reject(new Error(`Chrome closed at once: ${output}`)));
    chrome.stderr.on('data', data => {
      output += data;
      const found = /ws:\/\/\S+/.exec(output);
      if (found) resolve(found[0]);
    });
  });
  const socket = new WebSocket(address);
  await once(socket, 'open');

  const waiting = new Map(), listeners = new Set();
  let lastId = 0;
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (!message.id) return listeners.forEach(listener => listener(message));
    const { resolve, reject } = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    waiting.set(++lastId, { resolve, reject });
    socket.send(JSON.stringify({ id: lastId, method, params, sessionId }));
  });

  return {
    // Each page has its own cookies and storage, like a private window.
    async newPage({ width = 1280, height = 900 } = {}) {
      const { browserContextId } = await send('Target.createBrowserContext');
      const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      const errors = [];
      listeners.add(message => {
        if (message.sessionId === sessionId && message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description);
      });
      await send('Page.enable', {}, sessionId);
      await send('Runtime.enable', {}, sessionId);
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 }, sessionId);

      const page = {
        errors,
        open: url => send('Page.navigate', { url }, sessionId),
        // Runs a function in the page. It can only use its own arguments and what is on the page.
        async run(action, ...values) {
          const expression = `(${action})(...${JSON.stringify(values)})`;
          const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
          if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
          return result.value;
        },
        async waitFor(condition, ...values) {
          const deadline = Date.now() + WAIT_LIMIT;
          while (Date.now() < deadline) {
            // The page may be on its way to another address.
            const met = await page.run(condition, ...values).catch(() => false);
            if (met) return met;
            await pause(25);
          }
          throw new Error(`Waited too long for ${condition} with ${JSON.stringify(values)}`);
        },
        async click(selector) {
          await page.waitFor(wanted => !!document.querySelector(wanted)?.checkVisibility(), selector);
          await page.run(wanted => document.querySelector(wanted).click(), selector);
        },
        async fill(selector, value) {
          await page.waitFor(wanted => !!document.querySelector(wanted), selector);
          await page.run((wanted, text) => {
            const field = document.querySelector(wanted);
            if (field.type === 'checkbox') field.checked = text; else field.value = text;
            field.dispatchEvent(new Event('input', { bubbles: true }));
            field.dispatchEvent(new Event('change', { bubbles: true }));
          }, selector, value);
        },
      };
      return page;
    },
    async close() {
      const closed = once(chrome, 'exit');
      await send('Browser.close');
      await closed;
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}
