// Common Indian kitchen words that mean the same thing. Kept short on purpose: every entry is a
// plain translation or spelling, never a similar dish.
const synonymGroups = [
  ["chawal", "rice"], ["palak", "spinach"], ["aloo", "alu", "potato"], ["gobi", "gobhi", "cauliflower"],
  ["roti", "chapati", "chapathi"], ["dal", "daal", "dhal", "lentil", "lentils"], ["matar", "mutter", "peas"],
  ["jeera", "cumin"], ["pyaz", "onion"], ["tamatar", "tomato"], ["gajar", "carrot"], ["adrak", "ginger"], ["lehsun", "garlic"],
  ["mirch", "chilli", "chili"], ["dahi", "curd", "yogurt", "yoghurt"], ["veg", "vegetable", "vegetables", "veggies"],
  ["nonveg", "nonvegetarian"], ["sabzi", "sabji"],
];
const synonyms = new Map();
for (const group of synonymGroups) for (const word of group) synonyms.set(word, group.filter((other) => other !== word));

const fillers = new Set(["a", "an", "and", "the", "with", "of", "for", "in", "kit", "kits", "recipe", "recipes"]);
export const maxSearchWords = 8;

/** Lowercase words without accents on Latin letters. Marks in Indian scripts are part of the word and stay. */
export function toWords(value) {
  return (value ?? "").normalize("NFD").replace(/(\p{Script=Latin})\p{Mn}+/gu, "$1").normalize("NFC").toLowerCase()
    .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

/** The words that must match. "kit" and similar words are ignored unless nothing else was typed. */
export function queryWords(value) {
  const words = [...new Set(toWords(value))].slice(0, maxSearchWords);
  const useful = words.filter((word) => !fillers.has(word));
  return useful.length ? useful : words;
}

export const nameKey = (value) => {
  const words = toWords(value);
  const useful = words.filter((word) => !fillers.has(word));
  return (useful.length ? useful : words).join(" ");
};

export const synonymsOf = (word) => synonyms.get(word) ?? [];

/** Edit distance that counts two swapped neighbours as one mistake, or Infinity above `limit`. */
export function editDistance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return Infinity;
  let beforePrevious = [], previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1];
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        current[j] = Math.min(current[j], beforePrevious[j - 2] + 1);
      }
    }
    if (Math.min(...current) > limit) return Infinity;
    beforePrevious = previous;
    previous = current;
  }
  return previous[b.length] <= limit ? previous[b.length] : Infinity;
}

/**
 * The closest known word: one mistake for 4 to 7 letters, two for longer words, none for shorter ones.
 * The first letter must match. Between equally close words, the longest shared beginning wins ("palk" is
 * "palak", not "pack"), and then the alphabet, so results never vary.
 */
export function closestWord(word, vocabulary) {
  const limit = word.length >= 8 ? 2 : word.length >= 4 ? 1 : 0;
  if (!limit) return null;
  const sharedStart = (candidate) => {
    let length = 0;
    while (length < word.length && candidate[length] === word[length]) length += 1;
    return length;
  };
  const [best] = vocabulary.filter((candidate) => candidate[0] === word[0])
    .map((candidate) => ({ candidate, distance: editDistance(word, candidate, limit) }))
    .filter(({ distance }) => distance <= limit)
    .sort((a, b) => a.distance - b.distance || sharedStart(b.candidate) - sharedStart(a.candidate) || (a.candidate < b.candidate ? -1 : 1));
  return best?.candidate ?? null;
}
