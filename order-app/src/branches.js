// Match an address (place names) to an NCM branch using the branch names and covered areas.
const norm = (s) => String(s || "").toUpperCase().replace(/[^A-Z]/g, "");

function within1(a, b) {
  // true if a and b differ by at most one inserted, deleted or changed letter
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0,
    j = 0,
    edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

function scorePlace(branch, p) {
  const name = norm(branch.name);
  const areas = String(branch.areas_covered || "")
    .split(",")
    .map(norm)
    .filter(Boolean);
  if (name === p) return 100;
  if (areas.includes(p)) return 80;
  if (p.length >= 6 && (within1(name, p) || areas.some((a) => within1(a, p)))) return 70;
  if (name.length >= 5 && (p.includes(name) || (p.length >= 5 && name.includes(p)))) return 50;
  if (p.length >= 6 && areas.some((a) => a.length >= 5 && (a.includes(p) || p.includes(a)))) return 20;
  return 0;
}

// places: most specific first; the full address can be passed last as a fallback.
export function matchBranch(branches, places) {
  const ps = places.map(norm).filter((p) => p.length >= 3);
  const scored = branches
    .map((b) => ({
      name: b.name,
      score: ps.reduce((sum, p, i) => sum + scorePlace(b, p) * (i === 0 ? 1 : 0.8), 0),
    }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return { branch: null, alternatives: [] };
  const best = scored[0];
  const alternatives = scored
    .slice(1)
    .filter((s) => s.score >= best.score * 0.6)
    .slice(0, 3)
    .map((s) => s.name);
  return { branch: best.name, alternatives };
}
