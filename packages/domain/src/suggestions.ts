/**
 * Advisory technician suggestions (SCH-007). Every candidate is ranked by plain, visible rules,
 * in this order: free at that time, then fewest missing skills, then lightest workload that
 * day, then shortest travel from their previous visit (when both places have coordinates),
 * then name. Nothing is assigned automatically; the dispatcher confirms.
 */

export interface SuggestionCandidate {
  userId: string;
  name: string;
  skills: readonly string[];
  /** Blocking conflicts (overlap, time off, block) in the visit window. */
  blocking: number;
  /** Non-blocking notes, e.g. outside working hours. */
  warnings: number;
  /** Minutes already booked on the visit's local day, this visit excluded. */
  bookedMinutes: number;
  /** Straight-line distance from the previous visit that day, if known. */
  distanceKm: number | null;
}

export interface Suggestion extends SuggestionCandidate {
  available: boolean;
  matchedSkills: string[];
  missingSkills: string[];
  reasons: string[];
}

const norm = (s: string) => s.trim().toLocaleLowerCase('en');

export function rankSuggestions(
  candidates: readonly SuggestionCandidate[],
  requiredSkills: readonly string[],
): Suggestion[] {
  const out = candidates.map((c): Suggestion => {
    const have = new Set(c.skills.map(norm));
    const matchedSkills = requiredSkills.filter((s) => have.has(norm(s)));
    const missingSkills = requiredSkills.filter((s) => !have.has(norm(s)));
    const available = c.blocking === 0;
    const reasons = [
      available
        ? c.warnings > 0
          ? 'Free, but outside working hours'
          : 'Free at this time'
        : 'Already booked or away at this time',
    ];
    if (requiredSkills.length > 0) {
      reasons.push(
        missingSkills.length === 0
          ? `Has all required skills (${matchedSkills.join(', ')})`
          : `Missing ${missingSkills.join(', ')}`,
      );
    }
    reasons.push(
      c.bookedMinutes === 0
        ? 'Nothing else booked that day'
        : `${formatMinutes(c.bookedMinutes)} booked that day`,
    );
    if (c.distanceKm !== null) {
      reasons.push(`${c.distanceKm.toFixed(1)} km from their previous visit`);
    }
    return { ...c, available, matchedSkills, missingSkills, reasons };
  });
  return out.sort(
    (a, b) =>
      Number(b.available) - Number(a.available) ||
      a.missingSkills.length - b.missingSkills.length ||
      a.warnings - b.warnings ||
      a.bookedMinutes - b.bookedMinutes ||
      (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) ||
      a.name.localeCompare(b.name) ||
      a.userId.localeCompare(b.userId),
  );
}

function formatMinutes(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** Great-circle distance in kilometres (haversine), as an honest "as the crow flies" hint. */
export function haversineKm(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}
