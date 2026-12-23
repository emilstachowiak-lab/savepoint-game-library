// The browser worker and the server use the same ordering and cursor format.
// Keep phase values stable because a saved cursor can outlive a deployment.
const EXACT = 0;
const ABBREVIATION = 1;
const SIMILARITY = 2;
const MAX_PAIRS_PER_PAGE = 32;
const MAX_COMPARISONS_PER_PAGE = 15000;
const MAX_SPELLING_LENGTH = 80;

const encoder = new TextEncoder();
const roman = new Map('i ii iii iv v vi vii viii ix x xi xii xiii xiv xv xvi xvii xviii xix xx'
  .split(' ').map((value, index) => [value, String(index + 1)]));
const stop = new Set('a an and de for in of the to'.split(' '));
const numbered = word => /^\d+$/.test(word ?? '');
const countBytes = word => encoder.encode(word).length;
const unique = items => [...new Set(items)];
const titleParts = /[:：]|\s[-–—]\s/u;
const suffix = new RegExp('^([a-z]{2,12}?)(' + [...roman.keys()].join('|') + ')$');
const regionalNames = [
  ['resident evil', 'biohazard'],
  ['mega man', 'rockman'],
  ['yakuza', 'ryu ga gotoku'],
  ['fatal frame', 'project zero'],
];

// Normalize sequel numbers for fuzzy matching. A leading Roman numeral may
// be part of a name, and a chapter label is redundant only before a number.
function tokens(title) {
  const words = title.normalize('NFD').toLowerCase()
    .replace(/(?<=\p{Script=Latin})\p{M}+/gu, '').replace(/ł/g, 'l')
    .split(/[^\p{L}\p{N}\p{M}]+|(?<=[\p{L}\p{M}])(?=\p{N})|(?<=\p{N})(?=\p{L})/u).filter(Boolean);
  const normalized = words.map((word, index) => index > 0 && (index === words.length - 1 || word.length > 1)
    ? roman.get(word) ?? word : word);
  return normalized.filter((word, index) =>
    !['part','chapter','episode','volume'].includes(word) || !numbered(normalized[index + 1]));
}

function shortForms(words) {
  const literal = words.join('');
  if (countBytes(literal) > 56 || !/\p{L}.*\p{L}/u.test(literal)) return [];
  const forms = [literal];
  for (const [index, word] of words.entries()) {
    const match = suffix.exec(word);
    if (match && /[^ivx]/.test(match[1])) {
      const form = [...words];
      form[index] = match[1] + roman.get(match[2]);
      forms.push(form.join(''));
    }
  }
  return unique(forms);
}

function abbreviations(words) {
  if (words.length > 8) return [];
  const variants = [words, words.filter(word => !stop.has(word))];
  if (['a','an','the'].includes(words[0])) variants.push(words.slice(1));
  const forms = [];
  for (const variant of variants) {
    const initials = variant.map(word => numbered(word) ? word : /^(\p{L}\p{M}*)[\p{L}\p{M}]*$/u.exec(word)?.[1]);
    if (initials.some(value => !value) || variant.filter(word => !numbered(word)).length < 2) continue;
    forms.push(initials.join(''));
    for (let split = 1; split < variant.length; split++) {
      forms.push(initials.slice(0, split).join('') + variant.slice(split).join(''));
      forms.push(variant.slice(0, split).join('') + initials.slice(split).join(''));
    }
  }
  const literal = words.join('');
  return unique(forms.filter(form => form !== literal && countBytes(form) <= 56));
}

function splitTitle(title) {
  const separator = titleParts.exec(title);
  return separator ? [title.slice(0, separator.index), title.slice(separator.index + separator[0].length)] : [title];
}

// A manual duplicate warning requires the same normalized title and platform
// set. Keep punctuation and accents here, unlike the broader scan below.
export function exactDuplicateKey(game) {
  if (typeof game?.title !== 'string') return '';
  const title = game.title.trim().replace(/\s+/gu, ' ').toLowerCase().normalize('NFC');
  const list = typeof game.platform === 'string' ? game.platform.split(',') : game.platform;
  if (!title || !Array.isArray(list) || list.some(value => typeof value !== 'string')) return '';
  const platforms = unique(list.map(value => value.trim().toLowerCase().normalize('NFC')).filter(Boolean)).sort();
  return platforms.length ? JSON.stringify([title, platforms]) : '';
}

function profile(game) {
  const parts = splitTitle(game.title);
  const words = tokens(game.title);
  const compact = words.join('');
  const titleBase = parts.length === 2 ? tokens(parts[0]).join('') : '';
  const base = /\p{L}.*\p{L}.*\p{L}.*\p{L}/u.test(titleBase) ? titleBase : '';
  const relevant = new Set(words.filter(word => !stop.has(word)));
  const numbers = [...relevant].filter(numbered).sort().join(',');
  const withoutPossessives = game.title.replace(/(?<=\p{L})[’']s\b/giu, '');
  const abbrevWords = tokens(withoutPossessives);
  const expansions = abbreviations(abbrevWords);
  const segments = splitTitle(withoutPossessives);
  if (segments.length === 2) {
    for (const segment of segments) expansions.push(...abbreviations(tokens(segment)));
  }
  const number = abbrevWords.slice(0, -1).findIndex(numbered);
  if (number >= 0) expansions.push(...abbreviations(abbrevWords.slice(0, number + 1)));
  const short = shortForms(abbrevWords);
  const expansion = new Set(expansions);
  const shapes = list => new Set([...list].filter(value => /\d/.test(value)).map(value => value.replace(/\d+/g, '#')));
  return {
    game, exact: exactDuplicateKey(game), compact, base, words: relevant, numbers,
    short, expansion, regional: regionalKey(words),
    spelling: spellingKeys(compact),
    shortShapes: shapes(short), expansionShapes: shapes(expansion),
  };
}

function regionalKey(words) {
  const title = words.join(' ');
  for (const [canonical, regional] of regionalNames) {
    if (title === canonical || title.startsWith(canonical + ' ')) return title;
    if (title === regional || title.startsWith(regional + ' ')) return canonical + title.slice(regional.length);
  }
  return '';
}

function spellingKeys(compact) {
  if (compact.length < 4 || compact.length > MAX_SPELLING_LENGTH || !/^[a-z\d]+$/.test(compact)) return [];
  // Index variants with letters removed so a typo near the start can still
  // yield a candidate. The distance check later compares the full titles.
  const prefix = compact.slice(0, 7);
  const keys = new Set([prefix]);
  for (let first = 0; first < prefix.length; first++) {
    keys.add(prefix.slice(0, first) + prefix.slice(first + 1));
    if (compact.length < 10) continue;
    for (let second = first + 1; second < prefix.length; second++) {
      keys.add(prefix.slice(0, first) + prefix.slice(first + 1, second) + prefix.slice(second + 1));
    }
  }
  return [...keys];
}

// Indexing and lookup use complementary keys. A short title can look up an
// expansion even when the expanded title would never produce the reverse hit.
function keys(item, buildingIndex, phase) {
  if (phase === ABBREVIATION) {
    const list = buildingIndex ? [...item.expansion].map(form => 'expansion:' + form) : [];
    for (const form of item.short) {
      const alternate = form !== item.compact;
      if (buildingIndex) {
        list.push('literal:' + form);
        if (alternate) list.push('alternate:' + form);
      } else {
        list.push('expansion:' + form, 'alternate:' + form);
        if (alternate) list.push('literal:' + form);
      }
    }
    return list;
  }
  const base = ['title:' + item.compact];
  if (item.base && item.base !== item.compact) base.push('title:' + item.base);
  if (countBytes(item.compact) >= 5) base.push('start:' + item.compact.slice(0, 3), 'end:' + item.compact.slice(-3));
  if (item.regional) base.push('regional:' + item.regional);
  for (const key of item.spelling) base.push('spelling:' + key);
  for (const word of item.words) {
    if (!numbered(word) && countBytes(word) >= 3) base.push('word:' + word);
  }
  const any = base.map(value => 'any:' + value);
  const exact = base.map(value => 'number:' + item.numbers + ':' + value);
  if (buildingIndex) return [...any, ...exact];
  // A numbered title may match an unnumbered title or the same sequel.
  return item.numbers ? [...exact, ...base.map(value => 'number::' + value)] : any;
}

const changedNumber = (a, b) => a.numbers && b.numbers && a.numbers !== b.numbers;
const abbreviates = (a, b) => a.compact !== b.compact && !changedNumber(a, b)
  && a.short.some(form => b.short.includes(form) || b.expansion.has(form));

// Banded Levenshtein distance needs just two rows and a column for the empty
// prefix. Comparisons are synchronous, so a scan can reuse both buffers.
const distanceRows = [new Uint8Array(MAX_SPELLING_LENGTH + 1), new Uint8Array(MAX_SPELLING_LENGTH + 1)];
function withinEditDistance(a, b, limit) {
  const outside = limit + 1;
  let [previous, row] = distanceRows;
  for (let j = 0; j <= limit && j <= b.length; j++) previous[j] = j;
  if (limit < b.length) previous[limit + 1] = outside;
  for (let i = 1; i <= a.length; i++) {
    const first = Math.max(1, i - limit);
    const last = Math.min(b.length, i + limit);
    row[first - 1] = first === 1 ? i : outside;
    if (last < b.length) row[last + 1] = outside;
    let best = row[first - 1];
    for (let j = first; j <= last; j++) {
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + Number(a[i - 1] !== b[j - 1]));
      best = Math.min(best, row[j]);
    }
    if (best > limit) return false;
    const finished = row;
    row = previous;
    previous = finished;
  }
  return previous[b.length] <= limit;
}

function similar(a, b) {
  if (changedNumber(a, b)) return false;
  if (a.compact === b.compact) return true;
  if (a.regional && a.regional === b.regional) return true;
  if ([...a.shortShapes].some(shape => b.shortShapes.has(shape) || b.expansionShapes.has(shape))
    || [...b.shortShapes].some(shape => a.expansionShapes.has(shape))) return false;
  if (a.base === b.compact || a.compact === b.base) return true;
  const shared = [...a.words].filter(word => b.words.has(word)).length;
  if (shared >= 2 && (2 * shared >= a.words.size + b.words.size - shared
    || shared === Math.min(a.words.size, b.words.size))) return true;
  const length = Math.max(a.compact.length, b.compact.length);
  const tolerance = length >= 12 ? 2 : 1;
  return length >= 5 && length <= MAX_SPELLING_LENGTH && Math.abs(a.compact.length - b.compact.length) <= tolerance
    && /^[a-z\d]+$/.test(a.compact) && /^[a-z\d]+$/.test(b.compact)
    && withinEditDistance(a.compact, b.compact, tolerance);
}

const compare = (a, b) => a === b ? 0 : a < b ? -1 : 1;

function firstIndexAtLeast(values, minimum) {
  let start = 0, end = values.length;
  while (start < end) {
    const middle = (start + end) >>> 1;
    if (values[middle] < minimum) start = middle + 1;
    else end = middle;
  }
  return start;
}

export function createCandidateScan(games, maxPairs = MAX_PAIRS_PER_PAGE, { groupExact = false } = {}) {
  const all = games.map(profile);
  const byExactKey = all.filter(item => item.exact)
    .sort((a, b) => compare(a.exact, b.exact) || compare(a.game.id, b.game.id));
  const sortedProfiles = all.filter(item => item.compact)
    .sort((a, b) => compare(a.compact, b.compact) || compare(a.exact, b.exact) || compare(a.game.id, b.game.id));
  // In grouped mode each exact-duplicate group sends one representative into
  // the fuzzy phases, avoiding O(n*m) cross-group pairs.
  const profiles = groupExact
    ? sortedProfiles.filter((item, index) => !item.exact || index === 0 || sortedProfiles[index - 1].exact !== item.exact)
    : sortedProfiles;
  const hasFuzzyCandidates = profiles.length > 1 && (!profiles[0].exact
    || profiles.some(item => item.exact !== profiles[0].exact));
  const pairLimit = Number.isSafeInteger(maxPairs)
    ? Math.min(MAX_PAIRS_PER_PAGE, Math.max(1, maxPairs)) : MAX_PAIRS_PER_PAGE;

  // Fuzzy posting lists use profile order, so each run of exact duplicates
  // can be skipped with a binary search during the later passes.
  let end = 0;
  for (const [i, item] of profiles.entries()) {
    if (i === end) {
      end++;
      while (item.exact && profiles[end]?.compact === item.compact && profiles[end].exact === item.exact) end++;
    }
    item.exactRunEnd = end;
  }
  let indexPhase = -1;
  let currentIndex;
  function indexFor(phase) {
    if (indexPhase === phase) return currentIndex;
    const index = new Map();
    for (const [i, item] of profiles.entries()) {
      for (const key of keys(item, true, phase)) {
        if (!index.has(key)) index.set(key, []);
        index.get(key).push(i);
      }
    }
    indexPhase = phase;
    currentIndex = index;
    return index;
  }

  // [phase, left, right] identifies the first unprocessed pair. A page may
  // reach its comparison budget with zero matches, so only null ends a scan.
  return function read(position) {
    const pairs = [];
    let compared = 0;
    let [phase, startLeft, startRight] = position ?? [EXACT, 0, 0];
    if (phase === EXACT) {
      // Emit pairs from contiguous exact-key groups without flattening those
      // groups into an intermediate array of all possible pairs.
      for (let left = startLeft; left < byExactKey.length; left++, startRight = 0) {
        const first = byExactKey[left];
        // In grouped mode the first entry represents its group. Comparing
        // each member to that entry needs n - 1 pairs instead of n(n - 1)/2.
        if (groupExact && left && byExactKey[left - 1].exact === first.exact) continue;
        for (let right = Math.max(left + 1, startRight); byExactKey[right]?.exact === first.exact; right++) {
          if (pairs.length === pairLimit) return { pairs, next: [EXACT, left, right] };
          pairs.push([first.game, byExactKey[right].game]);
        }
      }
      if (pairs.length || !hasFuzzyCandidates) return { pairs, next: hasFuzzyCandidates ? [ABBREVIATION, 0, 0] : null };
      phase = ABBREVIATION;
      startLeft = startRight = 0;
    }
    for (; phase <= SIMILARITY; phase++) {
      const index = indexFor(phase);
      for (let left = startLeft; left < profiles.length; left++, startRight = 0) {
        const first = profiles[left];
        // Abbreviations are directional. Similarity needs only one ordering.
        const minimum = phase === ABBREVIATION ? startRight : Math.max(left + 1, startRight);
        const adjacent = new Set();
        for (const key of keys(first, false, phase)) {
          const candidates = index.get(key);
          if (!candidates) continue;
          for (let at = firstIndexAtLeast(candidates, minimum); at < candidates.length; at++) {
            const right = candidates[at];
            const second = profiles[right];
            if (first.exact && first.exact === second.exact) {
              at = firstIndexAtLeast(candidates, second.exactRunEnd) - 1;
            } else if (right !== left) adjacent.add(right);
          }
        }
        for (const right of [...adjacent].sort((a, b) => a - b)) {
          if (compared++ >= MAX_COMPARISONS_PER_PAGE) return { pairs, next: [phase, left, right] };
          const second = profiles[right];
          if (phase === ABBREVIATION) {
            if (!abbreviates(first, second) || (right < left && abbreviates(second, first))) continue;
          } else if (abbreviates(first, second) || abbreviates(second, first) || !similar(first, second)) continue;
          if (pairs.length === pairLimit) return { pairs, next: [phase, left, right] };
          pairs.push(right < left ? [second.game, first.game] : [first.game, second.game]);
        }
      }
      startLeft = startRight = 0;
    }
    return { pairs, next: null };
  };
}

export function nextCandidatePage(scan, position) {
  const page = scan(position);
  return { pairs: page.pairs.map(pair => pair.map(game => [game.id, game.revision])), next: page.next };
}

if (typeof WorkerGlobalScope === 'function' && globalThis instanceof WorkerGlobalScope) {
  let scan;
  globalThis.onmessage = ({ data }) => {
    if (data.games) {
      scan = createCandidateScan(data.games, MAX_PAIRS_PER_PAGE, { groupExact: data.groupExact === true });
      return;
    }
    globalThis.postMessage(nextCandidatePage(scan, data.position));
  };
}
