import { isLocalTime, toMinutes } from './local-time';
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
export function buildAlarmLink(platform: AlarmPlatform, time: LocalTime, label: string): AlarmLink {
  if (!isLocalTime(time)) {
    return { kind: 'unsupported', reason: `Horário inválido: "${time}" (use HH:MM).` };
  }
  switch (platform) {
    case 'android': {
      const minutes = toMinutes(time);
      const href = [
        'intent:#Intent',
        'action=android.intent.action.SET_ALARM',
        `i.android.intent.extra.alarm.HOUR=${Math.floor(minutes / 60)}`,
        `i.android.intent.extra.alarm.MINUTES=${minutes % 60}`,
        // encodeURIComponent cobre ; = # e espaço, que quebrariam o intent.
        `S.android.intent.extra.alarm.MESSAGE=${encodeURIComponent(label)}`,
        'end',
      ].join(';');
      return { kind: 'url', href };
    }
    case 'ios': {
      const href =
        `shortcuts://run-shortcut?name=${encodeURIComponent(IOS_SHORTCUT_NAME)}` +
        `&input=text&text=${encodeURIComponent(time)}`;
      return { kind: 'url', href };
    }
    case 'other':
      return {
        kind: 'unsupported',
        reason: 'Criar alarme só está disponível no Android e no iPhone. Use a exportação para o Calendário.',
      };
  }
}
