import type { LocalTime } from './types';

/** Plataforma detectada pela UI (o domínio não lê `navigator`). */
export type AlarmPlatform = 'android' | 'ios' | 'other';

export type AlarmLink =
  | { kind: 'url'; href: string }
  | { kind: 'unsupported'; reason: string };

/** Nome do Atalho que a pessoa instala uma vez no iPhone. */
export const IOS_SHORTCUT_NAME = 'Rotina Criar Alarme';

/**
 * Link de "Criar alarme" (melhor esforço, validar em aparelho real):
 * - Android: `intent:#Intent;action=android.intent.action.SET_ALARM;i.android.intent.extra.alarm.HOUR=…;…;end`
 * - iPhone: `shortcuts://run-shortcut?name=<IOS_SHORTCUT_NAME>&input=text&text=HH:MM`
 * - outros: unsupported.
 */
export function buildAlarmLink(_platform: AlarmPlatform, _time: LocalTime, _label: string): AlarmLink {
  // SCAFFOLD: substituir em T-005
  throw new Error('não implementado');
}
