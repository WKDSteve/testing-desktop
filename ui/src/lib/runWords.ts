// How long something took, as a person says it.
import type { Key } from './i18n';
import { busyTime } from './machines';

type Words = (key: Key, params?: Record<string, string | number>) => string;

/** The length of one run: seconds below a minute, else minutes and seconds. */
export function lengthOf(seconds: number, t: Words): string {
  const whole = Math.round(seconds);
  return whole < 60 ? t('machines.seconds', { n: whole }) : t('machines.minutes', { m: Math.floor(whole / 60), s: whole % 60 });
}

/** The time of many runs together: hours and minutes. */
export function timeOf(seconds: number, t: Words): string {
  const { hours, minutes } = busyTime(seconds);
  return t('machines.hours', { h: hours, m: minutes });
}
