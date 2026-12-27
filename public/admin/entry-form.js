// What is written in the form for an entry, without touching the page, so that it can be tested.

// Playing time is written as hours and minutes, such as 11:04. Just hours also works.
export const formatPlayTime = minutes => minutes ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}` : '';

export function parsePlayTime(text) {
  const [hours, minutes = 0] = text.trim().split(':').map(Number);
  return hours * 60 + minutes || null;
}

// Only what has been changed is saved, so that the rest keeps following the source at the next import.
export function changedFields(before, after) {
  return Object.fromEntries(Object.entries(after).filter(([field, value]) => value !== (before[field] ?? null)));
}
