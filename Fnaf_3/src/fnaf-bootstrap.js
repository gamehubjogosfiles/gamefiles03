/* GameHub FNAF bootstrap: original segmented downloads, lazy assets, native XHR. */
(() => {
  'use strict';

  const config = window.__GAMEHUB_FNAF__ || {};
  const title = document.title;
  const partCount = Number(config.parts || 20);
  const archivePartsBase = config.partBase || 'src/resources.zip';
  const runtimePath = config.runtimePath || 'src/Runtime.js';
  const runtimeCanvas = config.runtimeCanvas || ('resources/' + (config.cch || ''));
  const canvas = document.getElementById('MMFCanvas');
  const selection = document.getElementById('selection');
  const percent = document.getElementById('percentage');
  const bar = document.getElementById('bar');
  const stage = document.getElementById('stage');
  const colors = ['#ff3b30', '#ffcc00', '#0a84ff', '#bf5af2', '#ff9500', '#30d158'];
  const color = colors[Math.floor(Math.random() * colors.length)];
  const nativeFetch = window.fetch.bind(window);
  const entries = new Map();
  const objectURLs = new Map();
  const pendingURLs = new Map();
  let zip;

  if (bar) { bar.style.borderColor = color; bar.style.backgroundColor = color; }
  if (percent) percent.style.color = color;

  const setProgress = (text, value) => {
    const progress = Math.max(0, Math.min(100, Math.round(value || 0)));
    if (percent) percent.textContent = progress + '%';
    if (bar) bar.style.width = progress + '%';
    if (stage) stage.textContent = text;
    document.title = progress + '% ' + title;
  };

  const formatBytes = bytes => bytes >= 1048576
    ? (bytes / 1048576).toFixed(1) + ' MB'
    : Math.max(1, Math.round(bytes / 1024)) + ' KB';

  const fail = error => {
    console.error('[GameHub FNAF loader]', error);
    if (stage) stage.textContent = 'ERROR: MISSING FILE(S)...';
    if (percent) percent.textContent = 'ERROR';
    document.title = title;
  };

  const getParts = (base, count) =>
    Array.from({length: count}, (_, index) => base + '.part' + (index + 1));

  const mergeFiles = async parts => {
    const sizes = await Promise.all(parts.map(async part => {
      const response = await nativeFetch(part, {method: 'HEAD'});
      if (!response.ok) throw new Error('Missing part: ' + part + ' (HTTP ' + response.status + ')');
      const size = Number(response.headers.get('Content-Length') || 0);
      if (!size) throw new Error('Missing Content-Length for ' + part);
      return size;
    }));

    const totalSize = sizes.reduce((sum, size) => sum + size, 0);
    const buffers = [];
    let loadedSize = 0;
    for (const part of parts) {
      const response = await nativeFetch(part);
      if (!response.ok) throw new Error('Missing part: ' + part + ' (HTTP ' + response.status + ')');
      if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        while (true) {
          const result = await reader.read();
          if (result.done) break;
          buffers.push(result.value);
          loadedSize += result.value.byteLength;
          setProgress('DOWNLOADING · ' + formatBytes(loadedSize),
            totalSize ? (loadedSize / totalSize) * 100 : 0);
        }
      } else {
        const data = await response.arrayBuffer();
        buffers.push(data);
        loadedSize += data.byteLength;
        setProgress('DOWNLOADING · ' + formatBytes(loadedSize),
          totalSize ? (loadedSize / totalSize) * 100 : 0);
      }
    }
    return URL.createObjectURL(new Blob(buffers, {type: 'application/zip'}));
  };

  const getResourceKey = value => {
    try {
      const raw = value instanceof Request ? value.url
        : value instanceof URL ? value.href : String(value);
      const pathname = new URL(raw, location.href).pathname;
      const lower = pathname.toLowerCase();
      const marker = '/resources/';
      const offset = lower.lastIndexOf(marker);
      if (offset < 0) return null;
      return decodeURIComponent(pathname.slice(offset + marker.length))
        .replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
    } catch (_) {
      return null;
    }
  };

  const findEntry = value => {
    const key = typeof value === 'string' ? value.toLowerCase() : getResourceKey(value);
    if (!key) return null;
    return entries.get(key) || entries.get(key.split('/').pop()) || null;
  };

  const mimeType = filename => {
    const extension = filename.toLowerCase().split('.').pop();
    return ({png: 'image/png', gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg',
      mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav'})[extension] || 'application/octet-stream';
  };

  const getObjectURL = entry => {
    const key = entry.name.toLowerCase();
    if (objectURLs.has(key)) return Promise.resolve(objectURLs.get(key));
    if (pendingURLs.has(key)) return pendingURLs.get(key);
    const promise = entry.async('blob').then(blob => {
      const typedBlob = new Blob([blob], {type: mimeType(entry.name)});
      const url = URL.createObjectURL(typedBlob);
      objectURLs.set(key, url);
      pendingURLs.delete(key);
      return url;
    }).catch(error => {
      pendingURLs.delete(key);
      throw error;
    });
    pendingURLs.set(key, promise);
    return promise;
  };

  const installInterceptors = () => {
    const previousFetch = window.fetch.bind(window);
    window.fetch = function(input, init) {
      const entry = findEntry(input);
      if (!entry) return previousFetch(input, init);
      return getObjectURL(entry).then(url => {
        const request = input instanceof Request ? new Request(url, input) : url;
        return previousFetch(request, init);
      });
    };

    const NativeXHR = window.XMLHttpRequest;
    const prototype = NativeXHR.prototype;
    const nativeOpen = prototype.open;
    const nativeSend = prototype.send;
    const nativeSetRequestHeader = prototype.setRequestHeader;
    const nativeAbort = prototype.abort;
    const xhrStates = new WeakMap();

    prototype.open = function(method, url, async = true, ...rest) {
      const entry = findEntry(url);
      if (!entry) {
        xhrStates.delete(this);
        return nativeOpen.call(this, method, url, async, ...rest);
      }
      const state = {method, url, async: async !== false, rest, entry, headers: [], cancelled: false};
      xhrStates.set(this, state);
      return nativeOpen.call(this, method, url, async, ...rest);
    };

    prototype.setRequestHeader = function(name, value) {
      const state = xhrStates.get(this);
      if (!state || state.sent) return nativeSetRequestHeader.call(this, name, value);
      state.headers.push([name, value]);
      return nativeSetRequestHeader.call(this, name, value);
    };

    prototype.send = function(body) {
      const xhr = this;
      const state = xhrStates.get(xhr);
      if (!state || state.sent) return nativeSend.call(xhr, body);
      state.sent = true;
      getObjectURL(state.entry).then(url => {
        if (state.cancelled) return;
        const responseType = xhr.responseType;
        const timeout = xhr.timeout;
        const withCredentials = xhr.withCredentials;
        nativeOpen.call(xhr, state.method, url, state.async, ...state.rest);
        try { xhr.responseType = responseType; } catch (_) {}
        try { xhr.timeout = timeout; } catch (_) {}
        try { xhr.withCredentials = withCredentials; } catch (_) {}
        for (const [name, value] of state.headers) {
          try { nativeSetRequestHeader.call(xhr, name, value); } catch (_) {}
        }
        nativeSend.call(xhr, body);
      }).catch(error => {
        if (!state.cancelled) {
          console.error('[GameHub FNAF asset]', state.url, error);
          nativeOpen.call(xhr, state.method, state.url, state.async, ...state.rest);
          nativeSend.call(xhr, body);
        }
      });
    };

    prototype.abort = function() {
      const state = xhrStates.get(this);
      if (state) state.cancelled = true;
      return nativeAbort.call(this);
    };

    for (const Tag of [HTMLImageElement, HTMLAudioElement, HTMLVideoElement]) {
      const descriptor = Object.getOwnPropertyDescriptor(Tag.prototype, 'src');
      if (!descriptor || !descriptor.set) continue;
      Object.defineProperty(Tag.prototype, 'src', {
        configurable: true,
        enumerable: descriptor.enumerable,
        get: descriptor.get,
        set(value) {
          const entry = findEntry(value);
          if (!entry) {
            descriptor.set.call(this, value);
            return;
          }
          const requested = String(value);
          this.__gamehubAssetRequest = requested;
          getObjectURL(entry).then(url => {
            if (this.__gamehubAssetRequest === requested) descriptor.set.call(this, url);
          }).catch(error => console.error('[GameHub FNAF image]', requested, error));
        }
      });
    }
  };

  const loadArchiveIndex = async mergedArchiveURL => {
    const response = await nativeFetch(mergedArchiveURL);
    if (!response.ok) throw new Error('Merged resources archive returned HTTP ' + response.status);
    const data = await response.arrayBuffer();
    setProgress('EXTRACTING RESOURCES...', 100);
    zip = await JSZip.loadAsync(data);
    for (const [name, entry] of Object.entries(zip.files)) {
      if (entry.dir) continue;
      const normalized = name.replace(/\\/g, '/').toLowerCase();
      const basename = normalized.split('/').pop();
      entries.set(normalized, entry);
      if (!entries.has(basename)) entries.set(basename, entry);
    }
    if (!entries.size) throw new Error('The resource archive contains no files');
    if (!runtimeCanvas || runtimeCanvas === 'resources/') throw new Error('The game CCH path is not configured');
    setProgress('STARTING GAME...', 100);
  };

  const startRuntime = () => {
    const script = document.createElement('script');
    script.src = runtimePath;
    script.onload = () => {
      if (selection) selection.style.display = 'none';
      if (canvas) canvas.style.display = 'block';
      document.body.classList.add('gamehub-playing');
      document.querySelectorAll('.glitch, .vignette').forEach(el => { el.style.display = 'none'; });
      document.title = title;
      try { new window.Runtime('MMFCanvas', runtimeCanvas); }
      catch (error) { fail(error); }
    };
    script.onerror = () => fail(new Error('Runtime.js failed to load'));
    document.head.appendChild(script);
  };

  const load = async () => {
    const parts = getParts(archivePartsBase, partCount);
    const mergedArchiveURL = await mergeFiles(parts);
    await loadArchiveIndex(mergedArchiveURL);
    installInterceptors();
    startRuntime();
  };

  window.addEventListener('load', () => load().catch(fail), {once: true});
})();
