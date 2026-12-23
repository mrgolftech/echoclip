const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const TIMEOUT_MS = 5000;

export interface RawDictPayload {
  word: string; phonetic: { us: string; uk: string }; zh_brief: string;
  en_definitions: Array<{ part_of_speech: string; definition: string }>;
  did_you_mean: string; suggestions: string[];
}

async function fetchJson(url: string): Promise<any> {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  return r.ok ? r.json() : null;
}

export async function fetchAggregatedWord(cleanWord: string, detail = true): Promise<RawDictPayload | null> {
  const q = encodeURIComponent(cleanWord);
  const [briefRes, ydRes, freeRes] = await Promise.allSettled([
    fetchJson(`https://dict.youdao.com/suggest?num=1&ver=3.0&doctype=json&cache=false&le=en&q=${q}`),
    fetchJson(`https://dict.youdao.com/jsonapi?q=${q}`),
    detail ? fetchJson(`https://api.dictionaryapi.dev/api/v2/entries/en/${q}`) : Promise.resolve(null),
  ]);
  const entry = briefRes.status === 'fulfilled' ? briefRes.value?.data?.entries?.[0] : null;
  const explain = String(entry?.explain || '').trim(), entryWord = String(entry?.entry || '').trim();
  const ydData = ydRes.status === 'fulfilled' ? ydRes.value : null;
  const first = ydData?.ec?.word?.[0];
  const ydUs = String(first?.usphone || '').trim(), ydUk = String(first?.ukphone || '').trim();
  const suggestions: string[] = [];
  for (const typo of ydData?.typos?.typo || []) {
    const sw = String(typo?.word || '').trim();
    if (sw && sw.toLowerCase() !== cleanWord.toLowerCase() && !suggestions.includes(sw)) suggestions.push(sw);
  }
  const freeArr = freeRes.status === 'fulfilled' && Array.isArray(freeRes.value) ? freeRes.value : [];
  const item = freeArr[0] || {};
  let freePh = String(item.phonetic || (Array.isArray(item.phonetics) ? item.phonetics.find((p: any) => p?.text)?.text : '') || '').trim().replace(/^\/+|\/+$/g, '');
  const definitions: Array<{ part_of_speech: string; definition: string }> = [];
  for (const m of (item.meanings || []).slice(0, 4)) {
    const pos = String(m?.partOfSpeech || '').trim();
    for (const d of (m?.definitions || []).slice(0, 2)) {
      const def = String(d?.definition || '').trim();
      if (def) definitions.push({ part_of_speech: pos, definition: def });
    }
  }
  const us = ydUs || (!ydUk ? freePh : ''), uk = ydUk || '';
  if (!explain && !definitions.length && !us && !uk) return null;
  return { word: cleanWord, phonetic: { us, uk }, zh_brief: explain, en_definitions: definitions, did_you_mean: entryWord && entryWord.toLowerCase() !== cleanWord ? entryWord : '', suggestions };
}

export async function fetchYoudaoVoice(cleanWord: string, accent: 'us' | 'uk'): Promise<Buffer | null> {
  const r = await fetch(`https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(cleanWord)}&type=${accent === 'uk' ? 1 : 2}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok || !(r.headers.get('content-type') || '').toLowerCase().includes('audio')) return null;
  const buf = Buffer.from(await r.arrayBuffer());
  return buf.length ? buf : null;
}
