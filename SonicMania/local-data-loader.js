(() => {
  'use strict';
  const PART_SIZES = [15728640,15728640,15728640,15728640,15728640,15728640,15728640,15728640,15728640,15728640,15728640,15728640,15728640,3896375];
  const TOTAL = 208368695;
  const data = new Uint8Array(TOTAL);
  const progressByPart = new Array(PART_SIZES.length).fill(0);
  const offsets = [];
  let offset = 0;
  for (const size of PART_SIZES) { offsets.push(offset); offset += size; }
  function progress(label) {
    const loaded = progressByPart.reduce((sum, n) => sum + n, 0);
    if (typeof Module.gamehubProgress === 'function') Module.gamehubProgress(loaded, TOTAL, label);
  }
  async function loadPart(index) {
    const response = await fetch(`Data.data.part${index}`, {cache:'no-store'});
    if (!response.ok) throw new Error(`Sonic data part ${index} failed: HTTP ${response.status}`);
    if (!response.body || !response.body.getReader) {
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length !== PART_SIZES[index]) throw new Error(`Sonic data part ${index} has ${bytes.length} bytes; expected ${PART_SIZES[index]}`);
      data.set(bytes, offsets[index]); progressByPart[index] = bytes.length; progress('Downloading game data'); return;
    }
    const reader = response.body.getReader(); let loaded = 0;
    while (true) {
      const result = await reader.read(); if (result.done) break;
      if (loaded + result.value.byteLength > PART_SIZES[index]) throw new Error(`Sonic data part ${index} is larger than expected`);
      data.set(result.value, offsets[index] + loaded); loaded += result.value.byteLength;
      progressByPart[index] = loaded; progress('Downloading game data');
    }
    if (loaded !== PART_SIZES[index]) throw new Error(`Sonic data part ${index} ended at ${loaded}; expected ${PART_SIZES[index]}`);
  }
  (async () => {
    try {
      progress('Downloading game data');
      await Promise.all(PART_SIZES.map((_,index) => loadPart(index)));
      if (offset !== TOTAL) throw new Error(`Assembled Sonic data size ${offset} != ${TOTAL}`);
      Module.getPreloadedPackage = (name, expectedSize) => {
        console.log('Using local Sonic data package', String(name), expectedSize, data.byteLength);
        return data.buffer;
      };
      progress('Starting the game');
      const script = document.createElement('script'); script.src = 'RSDKv5.js';
      script.onerror = () => Module.gamehubError && Module.gamehubError(new Error('Alternative Sonic engine failed to load'));
      document.body.appendChild(script);
    } catch (error) {
      if (Module.gamehubError) Module.gamehubError(error);
      throw error;
    }
  })();
})();
