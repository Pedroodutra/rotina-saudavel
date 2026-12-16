import { useCallback, useEffect, useState } from 'preact/hooks';
import type { DataLayer } from '../../data';
import { buildAlarmLink, IOS_SHORTCUT_NAME, type AlarmPlatform } from '../../domain/alarm';
import { BackupError, type BackupErrorReason } from '../../domain/backup';
import { buildIcs, GENERIC_REMINDER_TEXT, scheduleFingerprint, type IcsSource } from '../../domain/ics';
import type { LocalTime, ModuleType, RecurrencePlan, RecurrenceRule } from '../../domain/types';
import { waterWindowTimes } from '../../domain/water';
import { SettingsConfirm } from '../components/settings-confirm';
import { deliverFile, type DeliveryResult } from '../share';
import type { ScreenProps } from '../tabs';
import './settings.css';

interface SettingsScreenProps extends ScreenProps {
  /** Plataforma para "Criar alarme". Sem ela, detecta pelo `navigator.userAgent`. */
  platform?: AlarmPlatform;
  /** Recarrega o app depois de "Excluir tudo" (reinicia a cifra). Padrão: `location.reload()`. */
  reload?: () => void;
}

const MIN_PASSWORD_LENGTH = 8;
const WATER_TITLE = 'Beber água';
const ICS_FILE_NAME = 'rotina-saudavel-lembretes.ics';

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
}

type DeleteTarget = ModuleType | 'all';
type Pending = { kind: 'import' } | { kind: 'delete'; target: DeleteTarget } | null;

const DELETE_LABEL: Record<DeleteTarget, string> = {
  water: 'Água',
  medication: 'Remédios',
  training: 'Treino',
  all: 'tudo',
};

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

function ruleTimes(rule: RecurrenceRule): LocalTime[] {
  if (rule.type === 'once') return [rule.time];
  if (rule.type === 'daily_window') return waterWindowTimes(rule);
  return [...new Set(rule.times)].sort();
}

async function loadSettings(data: DataLayer): Promise<Loaded> {
  const [profile, water, medications] = await Promise.all([
    data.profile.get(),
    data.water.getConfig(),
    data.medication.listActive(),
  ]);
  const plans: RecurrencePlan[] = [...(water ? [water.plan] : []), ...medications.map((m) => m.recurrence)];
  const icsSources: IcsSource[] = [
    ...(water ? [{ plan: water.plan, title: WATER_TITLE }] : []),
    ...medications.map(({ plan, recurrence }) => ({ plan: recurrence, title: plan.name })),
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
  };
}

/** Ajustes (H7, H8, H9): Calendário, alarme, backup cifrado e exclusão de dados. */
export function SettingsScreen({ data, platform, reload = () => location.reload() }: SettingsScreenProps) {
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

  async function exportCalendar(): Promise<void> {
    if (state.icsSources.length === 0) {
      setIcsStatus('Nada para exportar ainda: configure a água ou um remédio primeiro.');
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
    if (importPassword === '') {
      setImportError('Digite a senha do arquivo.');
      return;
    }
    setImportError(null);
    setPending({ kind: 'import' });
  }

  async function confirmImport(): Promise<void> {
    if (!importFile) return;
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
        reload();
        return;
      }
      await data.deletion.deleteModule(target);
      await refresh();
      setDeleteStatus(`Dados de ${DELETE_LABEL[target]} excluídos.`);
    } catch {
      setDeleteError('Não foi possível excluir os dados. Nada foi alterado.');
    } finally {
      setDeleteBusy(false);
      setPending(null);
    }
  }

  function askDelete(target: DeleteTarget): void {
    setDeleteStatus(null);
    setDeleteError(null);
    setPending({ kind: 'delete', target });
  }

  const alarmLabel = (name: string) => (state.showDetails ? name : GENERIC_REMINDER_TEXT);
  const alarmTimes = state.medications.filter((m) => m.times.length > 0);
  const pendingDelete = pending?.kind === 'delete' ? pending.target : null;
  const reminder = backupReminder(state.lastBackupAtUtc);

  return (
    <section aria-labelledby="ajustes-titulo" class="settings">
      <h1 id="ajustes-titulo">Ajustes</h1>

      <section class="settings__section" aria-labelledby="ajustes-lembretes">
        <h2 id="ajustes-lembretes">Lembretes no Calendário</h2>
        <p class="muted">
          Com o app fechado, quem avisa é o Calendário do celular. Exporte os horários de água e remédios e abra o
          arquivo no Calendário.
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

      <section class="settings__section" aria-labelledby="ajustes-excluir">
        <h2 id="ajustes-excluir">Excluir dados</h2>
        <p class="muted">A exclusão não pode ser desfeita. Faça um backup antes, se quiser guardar algo.</p>
        <div class="settings__delete">
          {(['water', 'medication', 'training'] as const).map((target) => (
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
            message={
              pendingDelete === 'all'
                ? 'Apaga água, remédios, treino, preferências e a chave deste aparelho. O app volta ao início.'
                : 'Apaga planos e registros deste módulo. Os outros módulos não mudam.'
            }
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
        <p role="status" class="settings__status">
          {deleteStatus}
        </p>
      </section>
    </section>
  );
}
