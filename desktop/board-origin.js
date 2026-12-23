'use strict';
// Chromium in Electron can serialize the local file origin as "file://".
// Only normalize that local origin for requests from our own main renderer
// to the official Tutorly board endpoint. An arbitrary site, subframe or
// destination must not gain access through this compatibility shim.
function normalize(details, contents, trusted) {
  if (!contents || contents.isDestroyed() || contents.getURL() !== trusted ||
      details.resourceType !== 'webSocket' || details.method !== 'GET') return null;
  const fromWindow = details.webContentsId === contents.id || details.webContents === contents ||
    details.frame === contents.mainFrame;
  if (!fromWindow || (details.frame && details.frame !== contents.mainFrame)) return null;
  let url;
  try { url = new URL(details.url); } catch { return null; }
  if (url.origin !== 'wss://tutorly.bosko.dev' || url.pathname !== '/ws' ||
      url.username || url.password || url.hash) return null;
  const headers = details.requestHeaders || {};
  const origins = Object.keys(headers).filter(name => name.toLowerCase() === 'origin');
  if (origins.length !== 1 || headers[origins[0]] !== 'file://') return null;
  return { ...headers, [origins[0]]: 'null' };
}
module.exports = { normalize };
