// Voting durations are stored in minutes; these helpers let the UI work in
// minutes, hours or days. Keep DURATION_MAX_MINUTES in step with the
// contests_duration_range check and create_contest() in Supabase.

export const DURATION_MIN_MINUTES = 1;
export const DURATION_MAX_MINUTES = 7 * 24 * 60; // 7 days

export type DurationUnit = 'minutes' | 'hours' | 'days';

export const DURATION_UNITS: {
  id: DurationUnit;
  minutes: number;
  singular: string;
  plural: string;
}[] = [
  { id: 'minutes', minutes: 1, singular: 'minuto', plural: 'minutos' },
  { id: 'hours', minutes: 60, singular: 'hora', plural: 'horas' },
  { id: 'days', minutes: 24 * 60, singular: 'día', plural: 'días' },
];

export function unitMinutes(unit: DurationUnit): number {
  return DURATION_UNITS.find((u) => u.id === unit)!.minutes;
}

/** Largest whole unit the duration divides evenly into. */
export function bestUnit(totalMinutes: number): DurationUnit {
  if (totalMinutes % (24 * 60) === 0) return 'days';
  if (totalMinutes % 60 === 0) return 'hours';
  return 'minutes';
}

export function clampDurationMinutes(value: number): number {
  if (!Number.isFinite(value)) return DURATION_MIN_MINUTES;
  return Math.min(
    DURATION_MAX_MINUTES,
    Math.max(DURATION_MIN_MINUTES, Math.round(value)),
  );
}

/** Spanish label, e.g. "1 día 2 horas", "90 minutos" → "1 hora 30 minutos". */
export function formatDuration(totalMinutes: number): string {
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];
  const push = (n: number, unit: DurationUnit) => {
    if (n === 0) return;
    const u = DURATION_UNITS.find((d) => d.id === unit)!;
    parts.push(`${n} ${n === 1 ? u.singular : u.plural}`);
  };
  push(days, 'days');
  push(hours, 'hours');
  push(minutes, 'minutes');
  return parts.length ? parts.join(' ') : '0 minutos';
}
