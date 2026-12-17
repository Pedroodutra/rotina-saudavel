import { useCallback, useEffect, useState } from 'preact/hooks';
import type { DataLayer } from '../../data';
import { MAX_BACKUP_FILE_CHARS } from '../../data/backup-service';
import type { DayNotificationPrefs } from '../../data/db';
import { EventQueueClearError } from '../../data/delete-service';
import { buildAlarmLink, IOS_SHORTCUT_NAME, type AlarmPlatform } from '../../domain/alarm';
import { BackupError, type BackupErrorReason } from '../../domain/backup';
import { buildIcs, GENERIC_REMINDER_TEXT, scheduleFingerprint, type IcsSource } from '../../domain/ics';
import { CONSENT_TEXTS } from '../../domain/consent';
import { DEFAULT_NOTIFICATION_AMOUNTS_ML } from '../../domain/day-notification';
import { DEFAULT_WEIGH_IN_PROMPT, type WeighInPrompt } from '../../domain/post-workout';
import type { DataModule, LocalTime, RecurrencePlan, RecurrenceRule } from '../../domain/types';
import { waterWindowTimes } from '../../domain/water';
import { syncDayNotification } from '../../pwa/notification-sync';
import { closeDayNotification } from '../../pwa/notifications';
import { ConsentDialog } from '../components/consent-dialog';
import { SettingsConfirm } from '../components/settings-confirm';
import { deliverFile, type DeliveryResult } from '../share';
import type { ScreenProps } from '../tabs';
import './settings.css';

interface SettingsScreenProps extends ScreenProps {
  /** Plataforma para "Criar alarme". Sem ela, detecta pelo `navigator.userAgent`. */
  platform?: AlarmPlatform;
  /** Recarrega o app depois de "Excluir tudo" (reinicia a cifra). Padrão: `location.reload()`. */
  reload?: () => void;
  /** Avisa a casca depois de ligar, desligar ou excluir os dados de Ciclo/Balanço (ela relê o perfil). */
  onModulesChanged?: () => void;
}

const MIN_PASSWORD_LENGTH = 8;
const WATER_TITLE = 'Beber água';
const ICS_FILE_NAME = 'rotina-saudavel-lembretes.ics';
/**
 * Maior arquivo de backup aceito na importação, checado por `File.size` antes de ler o texto
 * (bytes ≥ caracteres, então o limite em bytes nunca deixa passar um texto maior que o do serviço).
 */
const MAX_BACKUP_FILE_BYTES = MAX_BACKUP_FILE_CHARS;
/** Quanto "Excluir tudo" espera o SW fechar a notificação antes de recarregar. */
const CLOSE_NOTIFICATION_TIMEOUT_MS = 1000;

/** Fecha a notificação do dia antes do reload; falha ou SW sem resposta não impedem o reload. */
async function closeNotificationBeforeReload(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, CLOSE_NOTIFICATION_TIMEOUT_MS);
  });
  try {
    await Promise.race([closeDayNotification(), timeout]);
  } catch {
    // A notificação é um extra; os dados já foram excluídos.
  } finally {
    clearTimeout(timer);
  }
}

const IMPORT_TOO_BIG = 'Este arquivo é grande demais para ser um backup do app (limite de 50 MB). Seus dados atuais não mudaram.';

interface MedicationAlarms {
  planId: string;
  name: string;
  times: LocalTime[];
}

interface Loaded {
  showDetails: boolean;
  lastIcsExportFingerprint: string | undefined;
  lastBackupAtUtc: string | undefined;
  fingerprint: string;
  icsSources: IcsSource[];
  medications: MedicationAlarms[];
  cycleEnabled: boolean;
  energyEnabled: boolean;
  // corte 3
  hasMeals: boolean;
  weighInPrompt: WeighInPrompt;
  streakEnabled: boolean;
  hideNotificationDetails: boolean;
}

const WEIGH_IN_OPTIONS: ReadonlyArray<{ value: WeighInPrompt; label: string }> = [
  { value: 'every_workout', label: 'Sempre' },
  { value: 'weekly', label: 'Uma vez por semana' },
  { value: 'off', label: 'Nunca' },
];

type OptionalModule = 'cycle' | 'energy';
type DeleteTarget = DataModule | 'all';
type Pending =
  | { kind: 'import' }
  | { kind: 'delete'; target: DeleteTarget }
  | { kind: 'consent'; module: OptionalModule }
  | null;

const DELETE_LABEL: Record<DeleteTarget, string> = {
  water: 'Água',
  medication: 'Remédios',
  training: 'Treino',
  nutrition: 'Alimentação',
  focus: 'Foco',
  cycle: 'Ciclo',
  energy: 'Balanço',
  all: 'tudo',
};
const DELETE_ORDER: readonly DataModule[] = ['water', 'medication', 'training', 'nutrition', 'focus', 'cycle', 'energy'];

/**
 * Explicação curta de cada módulo opcional (H12, H15). O texto de consentimento e a
 * versão vêm do domínio (`CONSENT_TEXTS`), para o texto mostrado ser sempre o da versão gravada.
 */
const OPTIONAL_MODULES: ReadonlyArray<{
  module: OptionalModule;
  name: string;
  summary: string;
  consent: string;
  policyVersion: string;
}> = [
  {
    module: 'cycle',
    name: 'Ciclo',
    summary:
      'Registro descritivo do ciclo menstrual: início do sangramento, sintomas, energia e observações. Não prevê ovulação nem fase e não recomenda nada.',
    consent: CONSENT_TEXTS.cycle.text,
    policyVersion: CONSENT_TEXTS.cycle.policyVersion,
  },
  {
    module: 'energy',
    name: 'Balanço',
    summary:
      'Gasto e balanço energético calculados a partir das suas medidas, refeições e treinos. É sempre uma estimativa, mostrada como faixa, com fonte, premissas e margem de erro.',
    consent: CONSENT_TEXTS.energy.text,
    policyVersion: CONSENT_TEXTS.energy.policyVersion,
  },
];

const MODULE_FLAG: Record<OptionalModule, 'cycleEnabled' | 'energyEnabled'> = {
  cycle: 'cycleEnabled',
  energy: 'energyEnabled',
};
const REFRESH_FAILED = 'mas não foi possível atualizar a tela.';

/** id do botão Ligar/Desligar de cada módulo opcional (o foco volta para ele). */
function toggleButtonId(module: OptionalModule): string {
  return `ajustes-modulo-${module}-botao`;
}

const DELETE_MODULE_MESSAGE = 'Apaga planos e registros deste módulo. Os outros módulos não mudam.';
const DELETE_OPTIONAL_MESSAGE =
  'Apaga os registros deste módulo e o consentimento dado ao ligar, e o módulo fica desligado. Para usar de novo, ligue e aceite outra vez. Os outros módulos não mudam.';

function deleteMessage(target: DeleteTarget): string {
  if (target === 'all') {
    return 'Apaga água, remédios, treino, alimentação, foco, ciclo, balanço, XP, preferências e a chave deste aparelho. O app volta ao início.';
  }
  return target === 'cycle' || target === 'energy' ? DELETE_OPTIONAL_MESSAGE : DELETE_MODULE_MESSAGE;
}

const IMPORT_ERROR: Record<BackupErrorReason, string> = {
  wrong_password_or_tampered: 'Senha errada ou arquivo alterado. Seus dados atuais não mudaram.',
  future_version: 'Este backup foi feito numa versão mais nova do app. Atualize o app e tente de novo.',
  invalid_format: 'Este arquivo não é um backup válido. Seus dados atuais não mudaram.',
};
const IMPORT_GENERIC_ERROR = 'Não foi possível importar o backup. Seus dados atuais não mudaram.';

/** Depois de quantos dias sem backup a tela sugere fazer um novo. */
export const BACKUP_REMINDER_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Lembrete neutro de backup: sem backup ou backup com mais de 30 dias. */
export function backupReminder(lastBackupAtUtc: string | undefined, nowMs: number = Date.now()): string | null {
  if (lastBackupAtUtc === undefined) {
    return 'Que tal salvar um backup? Se o aparelho for trocado ou o app for apagado, ele é a forma de recuperar seus dados.';
  }
  const last = Date.parse(lastBackupAtUtc);
  if (Number.isNaN(last) || nowMs - last > BACKUP_REMINDER_DAYS * DAY_MS) {
    return 'Faz tempo que você não salva um backup. Se quiser, gere um novo abaixo e guarde no Drive ou em Arquivos.';
  }
  return null;
}

const DATE_FMT = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });

export function detectPlatform(userAgent: string = navigator.userAgent): AlarmPlatform {
  if (/android/i.test(userAgent)) return 'android';
  if (/iphone|ipad|ipod/i.test(userAgent)) return 'ios';
  // iPadOS se apresenta como Mac; o toque denuncia.
  if (/macintosh/i.test(userAgent) && navigator.maxTouchPoints > 1) return 'ios';
  return 'other';
}

/** Os campos de `from` que aparecem em `keys` (para desfazer uma mudança otimista). */
function pick(from: Loaded, keys: Partial<Loaded>): Partial<Loaded> {
  return Object.fromEntries(Object.keys(keys).map((k) => [k, from[k as keyof Loaded]])) as Partial<Loaded>;
}

function ruleTimes(rule: RecurrenceRule): LocalTime[] {
  if (rule.type === 'once') return [rule.time];
  if (rule.type === 'daily_window') return waterWindowTimes(rule);
  return [...new Set(rule.times)].sort();
}

async function loadSettings(data: DataLayer): Promise<Loaded> {
  const [profile, water, medications, cycleEnabled, energyEnabled, meals] = await Promise.all([
    data.profile.get(),
    data.water.getConfig(),
    data.medication.listActive(),
    data.cycle.isEnabled(),
    data.energy.isEnabled(),
    data.mealSchedule.list(),
  ]);
  const plans: RecurrencePlan[] = [
    ...(water ? [water.plan] : []),
    ...medications.map((m) => m.recurrence),
    // Os lembretes da refeição também vão no arquivo: mudar só eles também pede "exporte de novo".
    ...meals.map(({ schedule, plan }) => ({ ...plan, id: `${plan.id}~${schedule.remindersMinutesBefore.join('.')}` })),
  ];
  const icsSources: IcsSource[] = [
    ...(water ? [{ plan: water.plan, title: WATER_TITLE }] : []),
    ...medications.map(({ plan, recurrence }) => ({ plan: recurrence, title: plan.name })),
    ...meals.map(({ schedule, plan }) => ({ plan, title: schedule.label, alarmsMinutesBefore: schedule.remindersMinutesBefore })),
  ];
  return {
    showDetails: profile?.showReminderDetails ?? false,
    lastIcsExportFingerprint: profile?.lastIcsExportFingerprint,
    lastBackupAtUtc: profile?.lastBackupAtUtc,
    fingerprint: scheduleFingerprint(plans),
    icsSources,
    medications: medications
      .filter(({ recurrence }) => recurrence.enabled)
      .map(({ plan, recurrence }) => ({ planId: plan.id, name: plan.name, times: ruleTimes(recurrence.rule) })),
    cycleEnabled,
    energyEnabled,
    hasMeals: meals.length > 0,
    weighInPrompt: profile?.weighInPrompt ?? DEFAULT_WEIGH_IN_PROMPT,
    streakEnabled: profile?.streakEnabled ?? false,
    hideNotificationDetails: profile?.dayNotification?.hideDetails ?? true,
  };
}

/** Ajustes (H7, H8, H9, H12, H15): Calendário, alarme, backup cifrado, módulos opcionais e exclusão de dados. */
export function SettingsScreen({ data, platform, reload = () => location.reload(), onModulesChanged }: SettingsScreenProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [alarmPlatform] = useState<AlarmPlatform>(() => platform ?? detectPlatform());

  const [icsStatus, setIcsStatus] = useState<string | null>(null);
  const [icsBusy, setIcsBusy] = useState(false);

  const [exportPassword, setExportPassword] = useState('');
  const [exportRepeat, setExportRepeat] = useState('');
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [pendingShare, setPendingShare] = useState<File | null>(null);

  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPassword, setImportPassword] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [importBusy, setImportBusy] = useState(false);

  const [deleteStatus, setDeleteStatus] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  /** "Excluir tudo" apagou o banco, mas a fila de eventos do SW ficou: oferece "Tentar de novo". */
  const [queueRetry, setQueueRetry] = useState(false);

  const [prefsError, setPrefsError] = useState<string | null>(null);

  const [moduleStatus, setModuleStatus] = useState<string | null>(null);
  const [moduleError, setModuleError] = useState<string | null>(null);
  const [moduleBusy, setModuleBusy] = useState(false);
  /** Depois de ligar/desligar, o foco vai para o novo botão do módulo (WCAG 2.4.3). */
  const [focusToggle, setFocusToggle] = useState<OptionalModule | null>(null);

  const [pending, setPending] = useState<Pending>(null);

  const refresh = useCallback(async () => {
    setLoaded(await loadSettings(data));
  }, [data]);

  useEffect(() => {
    let active = true;
    loadSettings(data)
      .then((next) => {
        if (active) setLoaded(next);
      })
      .catch(() => {
        if (active) setLoadError('Não foi possível carregar os ajustes. Tente abrir a aba de novo.');
      });
    return () => {
      active = false;
    };
  }, [data]);

  // Só depois de renderizar o botão novo e com ele já habilitado.
  useEffect(() => {
    if (!focusToggle || moduleBusy) return;
    setFocusToggle(null);
    document.getElementById(toggleButtonId(focusToggle))?.focus();
  }, [focusToggle, moduleBusy, loaded]);

  if (!loaded) {
    return (
      <section aria-labelledby="ajustes-titulo">
        <h1 id="ajustes-titulo">Ajustes</h1>
        {loadError ? <p role="alert">{loadError}</p> : <p class="muted">Carregando…</p>}
      </section>
    );
  }

  const state = loaded;
  const icsOutdated =
    state.lastIcsExportFingerprint !== undefined && state.lastIcsExportFingerprint !== state.fingerprint;

  async function toggleDetails(checked: boolean): Promise<void> {
    setLoaded({ ...state, showDetails: checked });
    try {
      await data.profile.update({ showReminderDetails: checked });
    } catch {
      setLoaded({ ...state, showDetails: !checked });
      setIcsStatus('Não foi possível salvar a preferência. Tente de novo.');
    }
  }

  /** Grava uma preferência do corte 3 já mostrada na tela; falha ⇒ aviso e o valor anterior volta. */
  async function savePreference(next: Partial<Loaded>, write: () => Promise<void>): Promise<void> {
    const previous = state;
    setPrefsError(null);
    setLoaded({ ...previous, ...next });
    try {
      await write();
    } catch {
      setLoaded((current) => (current ? { ...current, ...pick(previous, next) } : current));
      setPrefsError('Não foi possível salvar a preferência. Tente de novo.');
    }
  }

  function setWeighIn(value: WeighInPrompt): Promise<void> {
    return savePreference({ weighInPrompt: value }, () => data.profile.update({ weighInPrompt: value }));
  }

  function setStreak(enabled: boolean): Promise<void> {
    return savePreference({ streakEnabled: enabled }, () => data.profile.update({ streakEnabled: enabled }));
  }

  function setHideNotificationDetails(hideDetails: boolean): Promise<void> {
    return savePreference({ hideNotificationDetails: hideDetails }, async () => {
      const current = (await data.profile.get())?.dayNotification;
      const prefs: DayNotificationPrefs = {
        enabled: current?.enabled ?? false,
        amountsMl: current?.amountsMl ?? [DEFAULT_NOTIFICATION_AMOUNTS_ML[0], DEFAULT_NOTIFICATION_AMOUNTS_ML[1]],
        hideDetails,
      };
      await data.profile.update({ dayNotification: prefs });
      // Refaz a notificação já mostrada com o novo `hideDetails` (nunca lança).
      if (prefs.enabled) await syncDayNotification(data, new Date().toISOString());
    });
  }

  async function exportCalendar(): Promise<void> {
    if (state.icsSources.length === 0) {
      setIcsStatus('Nada para exportar ainda: configure a água, um remédio ou um horário de refeição primeiro.');
      return;
    }
    setIcsBusy(true);
    setIcsStatus(null);
    try {
      const text = buildIcs(state.icsSources, {
        showDetails: state.showDetails,
        alarmMinutesBefore: 0,
        generatedAtUtc: new Date().toISOString(),
      });
      const file = new File([text], ICS_FILE_NAME, { type: 'text/calendar;charset=utf-8' });
      const result = await deliverFile(file);
      if (result === 'canceled') return;
      await data.profile.update({ lastIcsExportFingerprint: state.fingerprint });
      await refresh();
      setIcsStatus('Arquivo gerado. Abra-o no Calendário para importar os lembretes.');
    } catch {
      setIcsStatus('Não foi possível gerar o arquivo do Calendário. Tente de novo.');
    } finally {
      setIcsBusy(false);
    }
  }

  async function exportBackup(event: Event): Promise<void> {
    event.preventDefault();
    setExportStatus(null);
    if (exportPassword.length < MIN_PASSWORD_LENGTH) {
      setExportError(`A senha precisa ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`);
      return;
    }
    if (exportPassword !== exportRepeat) {
      setExportError('As senhas não conferem.');
      return;
    }
    setExportError(null);
    setExportBusy(true);
    try {
      const file = await data.backup.exportFile(exportPassword);
      setExportPassword('');
      setExportRepeat('');
      await finishBackupDelivery(file, await deliverFile(file, { retryOnGesture: true }));
    } catch {
      setExportError('Não foi possível gerar o backup. Tente de novo.');
    } finally {
      setExportBusy(false);
    }
  }

  async function finishBackupDelivery(file: File, result: DeliveryResult): Promise<void> {
    if (result === 'needs_gesture') {
      setPendingShare(file);
      setExportStatus('Backup pronto. Toque em "Compartilhar backup" para escolher onde salvar.');
      return;
    }
    setPendingShare(null);
    if (result === 'canceled') return;
    await data.profile.update({ lastBackupAtUtc: new Date().toISOString() });
    await refresh();
    setExportStatus('Backup gerado. Guarde a senha: sem ela não é possível abrir o arquivo.');
  }

  async function sharePendingBackup(): Promise<void> {
    if (!pendingShare) return;
    try {
      await finishBackupDelivery(pendingShare, await deliverFile(pendingShare));
    } catch {
      setExportError('Não foi possível compartilhar o backup. Tente de novo.');
    }
  }

  function requestImport(event: Event): void {
    event.preventDefault();
    setImportStatus(null);
    if (!importFile) {
      setImportError('Escolha o arquivo de backup.');
      return;
    }
    if (importFile.size > MAX_BACKUP_FILE_BYTES) {
      setImportError(IMPORT_TOO_BIG);
      return;
    }
    if (importPassword === '') {
      setImportError('Digite a senha do arquivo.');
      return;
    }
    setImportError(null);
    setPending({ kind: 'import' });
  }

  async function confirmImport(): Promise<void> {
    if (!importFile) return;
    if (importFile.size > MAX_BACKUP_FILE_BYTES) {
      setImportError(IMPORT_TOO_BIG);
      setPending(null);
      return;
    }
    setImportBusy(true);
    try {
      await data.backup.importFile(await importFile.text(), importPassword);
      setImportPassword('');
      await refresh();
      setImportStatus('Backup importado. Os dados do arquivo substituíram os anteriores.');
    } catch (error) {
      // Só as mensagens conhecidas aparecem; qualquer outro erro vira texto genérico.
      setImportError(error instanceof BackupError ? IMPORT_ERROR[error.reason] : IMPORT_GENERIC_ERROR);
    } finally {
      setImportBusy(false);
      setPending(null);
    }
  }

  async function confirmDelete(target: DeleteTarget): Promise<void> {
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      if (target === 'all') {
        await data.deletion.deleteEverything();
        await closeNotificationBeforeReload();
        reload();
        return;
      }
      await data.deletion.deleteModule(target);
    } catch (error) {
      if (error instanceof EventQueueClearError) {
        showQueueRetry();
        return;
      }
      setDeleteError('Não foi possível excluir os dados. Nada foi alterado.');
      setDeleteBusy(false);
      setPending(null);
      return;
    }
    const done = `Dados de ${DELETE_LABEL[target]} excluídos`;
    if (target === 'cycle' || target === 'energy') onModulesChanged?.();
    try {
      await refresh();
      setDeleteStatus(`${done}.`);
    } catch {
      // A exclusão desliga o módulo opcional; a tela não pode continuar dizendo "ligado".
      if (target === 'cycle' || target === 'energy') {
        const flag = MODULE_FLAG[target];
        setLoaded((prev) => (prev ? { ...prev, [flag]: false } : prev));
      }
      setDeleteError(`${done}, ${REFRESH_FAILED}`);
    } finally {
      setDeleteBusy(false);
      setPending(null);
    }
  }

  function showQueueRetry(): void {
    setQueueRetry(true);
    setDeleteError(
      'Seus dados foram excluídos, mas os toques guardados da notificação ainda não foram apagados. Toque em “Tentar de novo”.',
    );
    setDeleteBusy(false);
    setPending(null);
  }

  async function retryQueue(): Promise<void> {
    setDeleteBusy(true);
    try {
      await data.deletion.clearEventQueue();
    } catch {
      showQueueRetry();
      return;
    }
    await closeNotificationBeforeReload();
    reload();
  }

  async function setModuleEnabled(module: OptionalModule, enabled: boolean): Promise<void> {
    const name = module === 'cycle' ? 'Ciclo' : 'Balanço';
    setModuleBusy(true);
    setModuleStatus(null);
    setModuleError(null);
    try {
      const repo = module === 'cycle' ? data.cycle : data.energy;
      if (enabled) await repo.enable(new Date().toISOString());
      else await repo.disable();
    } catch {
      setModuleError(`Não foi possível ${enabled ? 'ligar' : 'desligar'} o ${name}. Tente de novo.`);
      setModuleBusy(false);
      return;
    }
    // Deu certo: fecha o diálogo e, ao fim, o foco vai para o botão que trocou de rótulo.
    setPending(null);
    setFocusToggle(module);
    onModulesChanged?.();
    const done = enabled ? `${name} ligado` : `${name} desligado`;
    try {
      await refresh();
      setModuleStatus(enabled ? `${done}.` : `${done}. Os registros continuam guardados.`);
    } catch {
      // A mudança foi gravada: a tela mostra o estado certo do módulo mesmo sem reler o resto.
      const flag = MODULE_FLAG[module];
      setLoaded((prev) => (prev ? { ...prev, [flag]: enabled } : prev));
      setModuleError(`${done}, ${REFRESH_FAILED}`);
    } finally {
      setModuleBusy(false);
    }
  }

  function askEnable(module: OptionalModule): void {
    setModuleStatus(null);
    setModuleError(null);
    setPending({ kind: 'consent', module });
  }

  function askDelete(target: DeleteTarget): void {
    setDeleteStatus(null);
    setDeleteError(null);
    setPending({ kind: 'delete', target });
  }

  const alarmLabel = (name: string) => (state.showDetails ? name : GENERIC_REMINDER_TEXT);
  const alarmTimes = state.medications.filter((m) => m.times.length > 0);
  const pendingDelete = pending?.kind === 'delete' ? pending.target : null;
  const pendingConsent = pending?.kind === 'consent' ? OPTIONAL_MODULES.find((m) => m.module === pending.module) : undefined;
  const reminder = backupReminder(state.lastBackupAtUtc);

  return (
    <section aria-labelledby="ajustes-titulo" class="settings">
      <h1 id="ajustes-titulo">Ajustes</h1>

      <section class="settings__section" aria-labelledby="ajustes-lembretes">
        <h2 id="ajustes-lembretes">Lembretes no Calendário</h2>
        <p class="muted">
          Com o app fechado, quem avisa é o Calendário do celular. Exporte os horários de água, remédios e refeições e
          abra o arquivo no Calendário.
        </p>
        <label class="settings__check">
          <input
            type="checkbox"
            checked={state.showDetails}
            aria-describedby="ajustes-detalhes-dica"
            onChange={(e) => void toggleDetails(e.currentTarget.checked)}
          />
          <span>Mostrar detalhes nos lembretes</span>
        </label>
        <p id="ajustes-detalhes-dica" class="muted settings__hint">
          Desligado, o lembrete diz só “{GENERIC_REMINDER_TEXT}”. Ligado, mostra o nome do remédio para quem vir a
          tela do celular.
        </p>
        {state.hasMeals && (
          <p class="muted settings__hint">
            Cada refeição vai com os lembretes escolhidos no horário dela. Exporte de novo se mudar os horários.
          </p>
        )}
        {icsOutdated && (
          <p class="notice settings__warning" role="status">
            Os horários mudaram desde a última exportação: exporte de novo e importe no Calendário.
          </p>
        )}
        <button type="button" class="btn btn--primary" disabled={icsBusy} onClick={() => void exportCalendar()}>
          Exportar para o Calendário
        </button>
        <p role="status" class="settings__status">
          {icsStatus}
        </p>
      </section>

      <section class="settings__section" aria-labelledby="ajustes-notificacao">
        <h2 id="ajustes-notificacao">Notificação do dia</h2>
        <label class="settings__check">
          <input
            type="checkbox"
            checked={state.hideNotificationDetails}
            aria-describedby="ajustes-notificacao-dica"
            onChange={(e) => void setHideNotificationDetails(e.currentTarget.checked)}
          />
          <span>Esconder detalhes na tela bloqueada</span>
        </label>
        <p id="ajustes-notificacao-dica" class="muted settings__hint">
          O navegador não sabe se o celular está bloqueado. Por isso, ligado, a notificação mostra sempre só “Rotina”,
          sem quantidades nem nome de refeição; os botões continuam funcionando. Para ver a notificação na tela
          bloqueada do Android, abra Configurações › Notificações › Notificações na tela de bloqueio (o caminho pode
          variar conforme o fabricante) e escolha mostrar as notificações.
        </p>
      </section>

      <section class="settings__section" aria-labelledby="ajustes-acompanhamento">
        <h2 id="ajustes-acompanhamento">Acompanhamento</h2>
        <fieldset class="settings__fieldset">
          <legend>Pesagem no fim do treino</legend>
          {WEIGH_IN_OPTIONS.map(({ value, label }) => (
            <label key={value} class="settings__check">
              <input
                type="radio"
                name="ajustes-pesagem"
                value={value}
                checked={state.weighInPrompt === value}
                onChange={() => void setWeighIn(value)}
              />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
        <label class="settings__check">
          <input
            type="checkbox"
            checked={state.streakEnabled}
            aria-describedby="ajustes-dias-dica"
            onChange={(e) => void setStreak(e.currentTarget.checked)}
          />
          <span>Mostrar dias seguidos</span>
        </label>
        <p id="ajustes-dias-dica" class="muted settings__hint">
          Conta os dias seguidos com algum registro. Fica desligado até você ligar.
        </p>
        {prefsError && (
          <p role="alert" class="settings__error">
            {prefsError}
          </p>
        )}
      </section>

      <section class="settings__section" aria-labelledby="ajustes-alarme">
        <h2 id="ajustes-alarme">Alarme dos remédios</h2>
        {alarmPlatform === 'other' ? (
          <p class="muted">
            Criar alarme só está disponível no Android e no iPhone. Use a exportação para o Calendário.
          </p>
        ) : alarmTimes.length === 0 ? (
          <p class="muted">Cadastre um remédio para criar alarmes no relógio do celular.</p>
        ) : (
          <>
            {alarmPlatform === 'ios' && (
              <p class="notice">
                No iPhone, instale uma vez o Atalho “{IOS_SHORTCUT_NAME}” no app Atalhos. Depois, cada botão abaixo
                cria o alarme no horário escolhido.
              </p>
            )}
            <ul class="settings__list">
              {alarmTimes.map((med) => (
                <li key={med.planId} class="card">
                  <p class="card__title">{med.name}</p>
                  <div class="card__actions">
                    {med.times.map((time) => {
                      const link = buildAlarmLink(alarmPlatform, time, alarmLabel(med.name));
                      if (link.kind !== 'url') return null;
                      return (
                        <a key={time} class="btn settings__link" href={link.href}>
                          Criar alarme às {time}
                        </a>
                      );
                    })}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section class="settings__section" aria-labelledby="ajustes-backup">
        <h2 id="ajustes-backup">Backup</h2>
        <p class="muted">
          {state.lastBackupAtUtc
            ? `Último backup: ${DATE_FMT.format(new Date(state.lastBackupAtUtc))}.`
            : 'Você ainda não fez backup. Os dados ficam só neste aparelho.'}
        </p>
        {reminder && <p class="notice">{reminder}</p>}

        <form class="settings__form" onSubmit={(e) => void exportBackup(e)} noValidate>
          <h3>Exportar</h3>
          <p class="muted settings__hint">
            O arquivo sai cifrado com a senha. Salve no Drive ou em Arquivos pelo Compartilhar.
          </p>
          <div class="settings__field">
            <label for="backup-senha">Senha do backup</label>
            <input
              id="backup-senha"
              type="password"
              autocomplete="new-password"
              value={exportPassword}
              aria-invalid={exportError ? true : undefined}
              aria-describedby={exportError ? 'backup-erro' : undefined}
              onInput={(e) => setExportPassword(e.currentTarget.value)}
            />
          </div>
          <div class="settings__field">
            <label for="backup-repetir">Repita a senha</label>
            <input
              id="backup-repetir"
              type="password"
              autocomplete="new-password"
              value={exportRepeat}
              aria-invalid={exportError ? true : undefined}
              aria-describedby={exportError ? 'backup-erro' : undefined}
              onInput={(e) => setExportRepeat(e.currentTarget.value)}
            />
          </div>
          {exportError && (
            <p id="backup-erro" role="alert" class="settings__error">
              {exportError}
            </p>
          )}
          <button type="submit" class="btn btn--primary" disabled={exportBusy}>
            Exportar backup
          </button>
          {pendingShare && (
            <button type="button" class="btn" onClick={() => void sharePendingBackup()}>
              Compartilhar backup
            </button>
          )}
          <p role="status" class="settings__status">
            {exportBusy ? 'Gerando backup… isso pode levar alguns segundos.' : exportStatus}
          </p>
        </form>

        <form class="settings__form" onSubmit={requestImport} noValidate>
          <h3>Importar</h3>
          <p class="muted settings__hint">Importar substitui todos os dados deste aparelho pelos do arquivo.</p>
          <div class="settings__field">
            <label for="backup-arquivo">Arquivo de backup</label>
            <input
              id="backup-arquivo"
              type="file"
              accept="application/json,.json"
              onChange={(e) => setImportFile(e.currentTarget.files?.[0] ?? null)}
            />
          </div>
          <div class="settings__field">
            <label for="backup-senha-arquivo">Senha do arquivo</label>
            <input
              id="backup-senha-arquivo"
              type="password"
              autocomplete="current-password"
              value={importPassword}
              aria-invalid={importError ? true : undefined}
              aria-describedby={importError ? 'importar-erro' : undefined}
              onInput={(e) => setImportPassword(e.currentTarget.value)}
            />
          </div>
          {importError && (
            <p id="importar-erro" role="alert" class="settings__error">
              {importError}
            </p>
          )}
          <button type="submit" class="btn" disabled={importBusy || pending?.kind === 'import'}>
            Importar backup
          </button>
          {pending?.kind === 'import' && (
            <SettingsConfirm
              id="confirmar-importacao"
              title="Substituir os dados deste aparelho?"
              message="Tudo o que está no app agora será trocado pelo conteúdo do backup."
              confirmLabel="Substituir dados"
              busy={importBusy}
              onConfirm={() => void confirmImport()}
              onCancel={() => setPending(null)}
            />
          )}
          <p role="status" class="settings__status">
            {importBusy ? 'Abrindo o backup… isso pode levar alguns segundos.' : importStatus}
          </p>
        </form>
      </section>

      <section class="settings__section" aria-labelledby="ajustes-modulos">
        <h2 id="ajustes-modulos">Módulos opcionais</h2>
        <p class="muted">Ficam desligados até você ligar. Ao ligar, o app pede um consentimento separado.</p>
        <ul class="settings__list">
          {OPTIONAL_MODULES.map(({ module, name, summary }) => {
            const enabled = module === 'cycle' ? state.cycleEnabled : state.energyEnabled;
            const hintId = `ajustes-modulo-${module}`;
            return (
              <li key={module} class="card">
                <p class="card__title">
                  {name} <span class="muted">({enabled ? 'ligado' : 'desligado'})</span>
                </p>
                <p class="settings__hint">{summary}</p>
                {enabled && (
                  <p id={hintId} class="muted settings__hint">
                    Desligar esconde a área, mas não apaga os registros nem o consentimento.
                  </p>
                )}
                <div class="card__actions">
                  {enabled ? (
                    <button
                      type="button"
                      id={toggleButtonId(module)}
                      class="btn"
                      disabled={moduleBusy}
                      aria-describedby={hintId}
                      onClick={() => void setModuleEnabled(module, false)}
                    >
                      Desligar {name}
                    </button>
                  ) : (
                    <button
                      type="button"
                      id={toggleButtonId(module)}
                      class="btn btn--primary"
                      disabled={moduleBusy}
                      onClick={() => askEnable(module)}
                    >
                      Ligar {name}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        {pendingConsent && (
          <ConsentDialog
            id={`consentimento-${pendingConsent.module}`}
            title={`Ligar o ${pendingConsent.name}?`}
            policyVersion={pendingConsent.policyVersion}
            busy={moduleBusy}
            returnFocus={!moduleBusy}
            onAccept={() => void setModuleEnabled(pendingConsent.module, true)}
            onCancel={() => setPending(null)}
          >
            <p>{pendingConsent.consent}</p>
          </ConsentDialog>
        )}
        {moduleError && (
          <p role="alert" class="settings__error">
            {moduleError}
          </p>
        )}
        <p role="status" class="settings__status">
          {moduleStatus}
        </p>
      </section>

      <section class="settings__section" aria-labelledby="ajustes-excluir">
        <h2 id="ajustes-excluir">Excluir dados</h2>
        <p class="muted">A exclusão não pode ser desfeita. Faça um backup antes, se quiser guardar algo.</p>
        <div class="settings__delete">
          {DELETE_ORDER.map((target) => (
            <button key={target} type="button" class="btn" disabled={deleteBusy} onClick={() => askDelete(target)}>
              Excluir dados de {DELETE_LABEL[target]}
            </button>
          ))}
          <button type="button" class="btn btn--danger" disabled={deleteBusy} onClick={() => askDelete('all')}>
            Excluir tudo
          </button>
        </div>
        {pendingDelete && (
          <SettingsConfirm
            id="confirmar-exclusao"
            title={pendingDelete === 'all' ? 'Excluir todos os dados?' : `Excluir os dados de ${DELETE_LABEL[pendingDelete]}?`}
            message={deleteMessage(pendingDelete)}
            confirmLabel={pendingDelete === 'all' ? 'Sim, excluir tudo' : 'Sim, excluir'}
            busy={deleteBusy}
            onConfirm={() => void confirmDelete(pendingDelete)}
            onCancel={() => setPending(null)}
          />
        )}
        {deleteError && (
          <p role="alert" class="settings__error">
            {deleteError}
          </p>
        )}
        {queueRetry && (
          <button type="button" class="btn btn--primary" disabled={deleteBusy} onClick={() => void retryQueue()}>
            Tentar de novo
          </button>
        )}
        <p role="status" class="settings__status">
          {deleteStatus}
        </p>
      </section>
    </section>
  );
}
