// Shared instrument search / filter logic used by both the browser picker and
// the Node API so behaviour is identical everywhere.

function norm(value) {
  return String(value || '').trim().toLowerCase();
}

export function instrumentSearchText(inst) {
  const listings = Array.isArray(inst.exchangeListings) ? inst.exchangeListings : [];
  const exchangeText = [
    ...(Array.isArray(inst.exchanges) ? inst.exchanges : []),
    ...listings.map((l) => l.marketSymbol),
  ].join(' ');
  const rankText = inst.rank ? `#${inst.rank} rank ${inst.rank}` : '';
  return [
    inst.symbol,
    String(inst.symbol || '').replace('/', ''),
    String(inst.symbol || '').replace('/', ' '),
    inst.base,
    inst.quote,
    inst.name,
    inst.category,
    inst.market,
    exchangeText,
    rankText,
  ]
    .join(' ')
    .toLowerCase();
}

export function matchesQuery(inst, query) {
  const tokens = norm(query).split(/\s+/).filter(Boolean);
  if (!tokens.length) return true;
  const hay = inst._hay || instrumentSearchText(inst);
  return tokens.every((t) => hay.includes(t));
}

/**
 * Filters and sorts an instrument list. Never applies a hard result cap.
 * opts: { q, market, category, exchange, liquidity, data, sort }
 */
export function filterInstruments(list, opts = {}) {
  const {
    q = '',
    market = 'all',
    category = 'all',
    exchange = 'all',
    liquidity = 'all',
    data = 'all',
    sort = 'relevance',
  } = opts;
  const tokens = norm(q).split(/\s+/).filter(Boolean);

  const filtered = [];
  for (const inst of list) {
    if (market && market !== 'all' && inst.market !== market) continue;
    if (category && category !== 'all' && inst.category !== category) continue;
    if (exchange && exchange !== 'all') {
      const exchangeList = Array.isArray(inst.exchanges) ? inst.exchanges : [];
      if (exchange === 'builtin') {
        const sources = Array.isArray(inst.sources) ? inst.sources : [];
        const isBuiltin = sources.length > 0 ? sources.includes('static-catalog') : exchangeList.length === 0;
        if (!isBuiltin) continue;
      } else if (!exchangeList.includes(exchange)) {
        continue;
      }
    }
    if (liquidity && liquidity !== 'all' && inst.liquidity !== liquidity) continue;
    if (data && data !== 'all') {
      const hasListings = Array.isArray(inst.exchanges) && inst.exchanges.length > 0;
      if (data === 'exchange' && !hasListings) continue;
      if (data === 'unavailable' && inst.dataStatus !== 'unavailable') continue;
      if (data === 'demo' && inst.dataStatus !== 'demo-analysis') continue;
    }
    if (tokens.length) {
      const hay = instrumentSearchText(inst);
      if (!tokens.every((t) => hay.includes(t))) continue;
    }
    filtered.push(inst);
  }

  const qn = norm(q);
  const score = (inst) => {
    if (!qn) return 0;
    const sym = norm(inst.symbol);
    const symFlat = sym.replace('/', '');
    const base = norm(inst.base);
    const name = norm(inst.name);
    if (sym === qn || symFlat === qn) return 100;
    if (base === qn) return 90;
    if (sym.startsWith(qn)) return 80;
    if (name.startsWith(qn)) return 70;
    if (sym.includes(qn)) return 60;
    if (name.includes(qn)) return 50;
    return 10;
  };

  const numberLast = (v) => (Number.isFinite(v) ? v : -Infinity);
  const rankLast = (v) => (Number.isFinite(v) ? v : Number.MAX_SAFE_INTEGER);

  const sorted = [...filtered];
  if (sort === 'symbol') sorted.sort((a, b) => a.symbol.localeCompare(b.symbol));
  else if (sort === 'name') sorted.sort((a, b) => a.name.localeCompare(b.name));
  else if (sort === 'volume') sorted.sort((a, b) => numberLast(b.vol24hUsd) - numberLast(a.vol24hUsd));
  else if (sort === 'rank') sorted.sort((a, b) => rankLast(a.rank) - rankLast(b.rank) || a.symbol.localeCompare(b.symbol));
  else sorted.sort((a, b) => score(b) - score(a) || rankLast(a.rank) - rankLast(b.rank) || a.symbol.localeCompare(b.symbol));

  return sorted;
}
