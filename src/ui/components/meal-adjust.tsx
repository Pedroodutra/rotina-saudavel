import { formatInTimeZone } from 'date-fns-tz';
import { useCallback, useEffect, useId, useRef, useState } from 'preact/hooks';
import type { DataLayer } from '../../data';
import { nextMealAfter, POSTPONE_OPTIONS_MINUTES, type EffectiveMeal } from '../../domain/meal-schedule';
import { deviceTimeZone, utcToLocalDate } from '../../domain/time';
import type { LocalDate, TimeZoneId } from '../../domain/types';
import type { ScreenProps } from '../tabs';

interface MealAdjustProps extends ScreenProps {
  /** Sessão de treino em andamento ("Deixar para depois" = fim deste treino). */
  sessionId: string;
}

/** "Do horário" = horário efetivo a até 60 min de agora (antes ou depois). */
const WINDOW_MS = 60 * 60_000;
/** A janela anda com o relógio: recalcula a cada minuto enquanto o treino está na tela. */
const REFRESH_MS = 60_000;

interface Day {
  date: LocalDate;
  timeZoneId: TimeZoneId;
  /** Todas as refeições do dia (o destino de "Juntar" pode estar fora da janela). */
  meals: EffectiveMeal[];
}

/** Hoje no fuso do perfil (o mesmo que o repositório usa para o plano das refeições). */
async function loadDay(data: DataLayer): Promise<Day> {
  const timeZoneId = (await data.profile.get())?.timeZoneId ?? deviceTimeZone();
  const date = utcToLocalDate(new Date().toISOString(), timeZoneId);
  return { date, timeZoneId, meals: await data.mealSchedule.day(date) };
}

function inWindow(meal: EffectiveMeal, nowMs: number): boolean {
  if (meal.state !== 'pending' && meal.state !== 'postponed') return false;
  if (meal.dueAtUtc === undefined) return false;
  return Math.abs(Date.parse(meal.dueAtUtc) - nowMs) <= WINDOW_MS;
}

function clock(utc: string, timeZoneId: TimeZoneId): string {
  return formatInTimeZone(new Date(utc), timeZoneId, 'HH:mm');
}

/** "12:30", "depois do treino", "já registrada"… */
function whenText(meal: EffectiveMeal, timeZoneId: TimeZoneId): string {
  switch (meal.state) {
    case 'eaten':
      return 'já registrada';
    case 'merged':
      return 'juntada com a próxima';
    default:
      if (meal.dueAtUtc === undefined) return 'depois do treino';
      return clock(meal.dueAtUtc, timeZoneId);
  }
}

type Adjust = { kind: 'after_workout' } | { kind: 'minutes'; minutes: number } | { kind: 'merge' };

/**
 * Durante o treino (H23): refeições do horário com "Deixar para depois" (fim do
 * treino, +30, +60 min) e "Juntar com a próxima".
 */
export function MealAdjust({ data, sessionId }: MealAdjustProps) {
  const baseId = useId();
  const [day, setDay] = useState<Day | null>(null);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  /** Refeições já mostradas continuam na lista depois de um ajuste (mesmo fora da janela). */
  const shownRef = useRef(new Set<string>());
  /** Trava síncrona contra toque duplo enquanto grava. */
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const regionRef = useRef<HTMLElement>(null);
  /** O que deve receber o foco depois do próximo render. */
  const focusRef = useRef<'title' | 'toggle' | 'title-if-lost' | null>(null);

  const reload = useCallback(async (): Promise<Day> => {
    const next = await loadDay(data);
    const nowMs = Date.now();
    for (const meal of next.meals) if (inWindow(meal, nowMs)) shownRef.current.add(meal.schedule.id);
    if (mountedRef.current) setDay(next);
    return next;
  }, [data]);

  useEffect(() => {
    mountedRef.current = true;
    // Falha ao ler: o ajuste é um atalho; sem dados, simplesmente não aparece.
    reload().catch(() => undefined);
    const timer = setInterval(() => {
      reload().catch(() => undefined);
    }, REFRESH_MS);
    return () => {
      mountedRef.current = false;
      clearInterval(timer);
    };
  }, [reload]);

  useEffect(() => {
    // Um efeito pendente de um render anterior pode rodar antes do novo: só consome o
    // pedido quando o elemento já está na tela.
    const target = focusRef.current;
    const element = target === 'toggle' ? toggleRef.current : titleRef.current;
    if (target === null || !element) return;
    focusRef.current = null;
    if (target !== 'title-if-lost' || !regionRef.current?.contains(document.activeElement)) element.focus();
  });

  if (!day) return null;
  const visible = day.meals.filter((m) => shownRef.current.has(m.schedule.id));
  if (visible.length === 0) return null;
  const { timeZoneId } = day;

  function toggle(): void {
    focusRef.current = open ? 'toggle' : 'title';
    // Ao abrir, a janela de ±60 min é recalculada com a hora de agora.
    if (!open) reload().catch(() => undefined);
    setOpen(!open);
  }

  async function adjust(meal: EffectiveMeal, how: Adjust): Promise<void> {
    if (busyRef.current || !day) return;
    busyRef.current = true;
    setError(null);
    const name = meal.displayLabel;
    const nowUtc = new Date().toISOString();
    const targetId = how.kind === 'merge' ? nextMealAfter(day.meals, meal.schedule.id)?.schedule.id : undefined;
    try {
      if (how.kind === 'after_workout') {
        await data.mealSchedule.postpone(meal.schedule.id, day.date, { afterWorkoutSessionId: sessionId }, nowUtc);
      } else if (how.kind === 'minutes') {
        await data.mealSchedule.postpone(meal.schedule.id, day.date, { minutes: how.minutes }, nowUtc);
      } else {
        await data.mealSchedule.mergeIntoNext(meal.schedule.id, day.date, nowUtc);
      }
    } catch {
      busyRef.current = false;
      if (mountedRef.current) {
        setStatus('');
        setError(`Não foi possível ajustar ${name}. Tente de novo.`);
      }
      return;
    }
    try {
      const next = await reload();
      const updated = next.meals.find((m) => m.schedule.id === meal.schedule.id);
      if (how.kind === 'merge') {
        const target = next.meals.find((m) => m.schedule.id === targetId);
        setStatus(`${name} foi junto com a próxima: ${target?.displayLabel ?? 'próxima refeição'}.`);
      } else if (updated?.dueAtUtc === undefined) {
        setStatus(`${name} fica para depois do treino.`);
      } else {
        setStatus(`${name} passa para ${clock(updated.dueAtUtc, next.timeZoneId)}.`);
      }
      // O botão tocado pode ter saído (ex.: refeição juntada): o foco volta ao título.
      focusRef.current = 'title-if-lost';
    } catch {
      if (mountedRef.current) setError('O ajuste foi salvo, mas não foi possível atualizar a lista.');
    } finally {
      busyRef.current = false;
    }
  }

  const regionId = `${baseId}-regiao`;
  const titleId = `${baseId}-titulo`;

  return (
    <div class="meal-adjust">
      <button
        ref={toggleRef}
        type="button"
        class="btn meal-adjust__toggle"
        aria-expanded={open ? 'true' : 'false'}
        aria-controls={open ? regionId : undefined}
        onClick={toggle}
      >
        Ajustar refeições
      </button>
      {open && (
        <section ref={regionRef} id={regionId} class="card meal-adjust__region" aria-labelledby={titleId}>
          <h3 ref={titleRef} id={titleId} class="meal-adjust__title" tabIndex={-1}>
            Refeições do horário
          </h3>
          {visible.map((meal) => {
            const nameId = `${baseId}-${meal.schedule.id}`;
            const actionable = meal.state === 'pending' || meal.state === 'postponed';
            const canMerge = actionable && nextMealAfter(day.meals, meal.schedule.id) !== undefined;
            return (
              <div key={meal.schedule.id} role="group" aria-labelledby={nameId} class="meal-adjust__meal">
                <p id={nameId} class="meal-adjust__name">
                  <strong>{meal.displayLabel}</strong>
                  {` · ${whenText(meal, timeZoneId)}`}
                </p>
                {actionable && (
                  <div class="card__actions">
                    {!meal.afterWorkout && (
                      <button type="button" class="btn" onClick={() => void adjust(meal, { kind: 'after_workout' })}>
                        Deixar para depois
                      </button>
                    )}
                    {POSTPONE_OPTIONS_MINUTES.map((minutes) => (
                      <button
                        key={minutes}
                        type="button"
                        class="btn"
                        onClick={() => void adjust(meal, { kind: 'minutes', minutes })}
                      >
                        {`+${minutes} min`}
                      </button>
                    ))}
                    {canMerge && (
                      <button type="button" class="btn" onClick={() => void adjust(meal, { kind: 'merge' })}>
                        Juntar com a próxima
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          <button type="button" class="btn" onClick={toggle}>
            Fechar
          </button>
        </section>
      )}
      <p role="status" class="muted meal-adjust__status">
        {status}
      </p>
      {error && (
        <p role="alert" class="notice">
          {error}
        </p>
      )}
    </div>
  );
}
