import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  addContestEntries,
  createContest,
  grantEntryUploads,
  uploadEntryImage,
} from '../contest/api';
import { fileToJpegBlob, nameFromFile } from '../contest/images';
import { saveHostToken } from '../contest/tokens';
import { VOTING_SYSTEMS, type VotingSystem } from '../contest/types';
import {
  DURATION_MAX_MINUTES,
  DURATION_UNITS,
  bestUnit,
  clampDurationMinutes,
  formatDuration,
  unitMinutes,
  type DurationUnit,
} from '../contest/duration';
import { EditableName } from '../components/EditableName';
import { LightboxImage } from '../components/LightboxImage';

type DraftEntry = {
  id: string;
  name: string;
  file: File;
  previewUrl: string;
};

// In minutes.
const DURATION_PRESETS = [5, 10, 15, 30, 60, 24 * 60, 7 * 24 * 60];
const MAX_ENTRIES = 20;
const UPLOAD_CONCURRENCY = 4;

type CreatedContest = {
  id: string;
  slug: string;
  host_token: string;
};

type PendingCreate = {
  contest: CreatedContest;
  uploaded: Map<string, string>;
  entriesAdded: boolean;
};

function maxAmountFor(unit: DurationUnit): number {
  return Math.floor(DURATION_MAX_MINUTES / unitMinutes(unit));
}

function clampAmount(value: number, unit: DurationUnit): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(maxAmountFor(unit), Math.max(1, Math.trunc(value)));
}

function presetLabel(minutes: number): string {
  const unit = bestUnit(minutes);
  const amount = minutes / unitMinutes(unit);
  if (unit === 'days' && amount === 7) return '1 semana';
  const short = { minutes: 'min', hours: 'h', days: amount === 1 ? 'día' : 'días' };
  return `${amount} ${short[unit]}`;
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let nextIndex = 0;
  let firstError: unknown;
  async function run() {
    while (nextIndex < items.length) {
      if (firstError) return;
      const index = nextIndex;
      nextIndex += 1;
      try {
        await worker(items[index]);
      } catch (err) {
        firstError = err;
        return;
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => run()),
  );
  if (firstError) throw firstError;
}

export function CreateContestPage() {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingCreateRef = useRef<PendingCreate | null>(null);
  const [name, setName] = useState('Concurso de dibujos');
  const [system, setSystem] = useState<VotingSystem>('plurality');
  const [durationUnit, setDurationUnit] = useState<DurationUnit>('minutes');
  // Text, so the field can be cleared while typing a new number.
  const [durationAmount, setDurationAmount] = useState('10');
  const duration = clampDurationMinutes(
    clampAmount(Number(durationAmount) || 1, durationUnit) *
      unitMinutes(durationUnit),
  );
  const [entries, setEntries] = useState<DraftEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Once the contest row exists, its name, system and duration are fixed on the
  // server: a retry reuses that row, so stop offering edits that go nowhere.
  const [settingsLocked, setSettingsLocked] = useState(false);

  const canCreate = name.trim().length > 0 && entries.length >= 2 && !busy;
  // handleCreate reads `entries` from its closure, so edits made while a
  // request is in flight would be silently dropped from the saved contest.
  const entriesLocked = busy;
  const settingsDisabled = settingsLocked || busy;

  async function handleFiles(fileList: FileList | null) {
    const files = Array.from(fileList ?? []).filter((file) =>
      file.type.startsWith('image/'),
    );
    if (files.length === 0) return;
    const remaining = MAX_ENTRIES - entries.length;
    const next = files.slice(0, remaining).map((file) => ({
      id: crypto.randomUUID(),
      name: nameFromFile(file),
      file,
      previewUrl: URL.createObjectURL(file),
    }));
    setEntries((current) => [...current, ...next]);
    if (files.length > remaining) {
      setError(`Solo se pueden añadir ${MAX_ENTRIES} dibujos.`);
    } else {
      setError(null);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function removeEntry(id: string) {
    setEntries((current) => {
      const found = current.find((entry) => entry.id === id);
      if (found) URL.revokeObjectURL(found.previewUrl);
      return current.filter((entry) => entry.id !== id);
    });
  }

  async function handleCreate() {
    if (!canCreate) return;
    setBusy(true);
    setError(null);
    try {
      let pending = pendingCreateRef.current;
      if (!pending) {
        const created = await createContest({
          name: name.trim(),
          votingSystem: system,
          durationMinutes: duration,
        });
        saveHostToken(created.slug, created.host_token, name.trim());
        pending = {
          contest: created,
          uploaded: new Map(),
          entriesAdded: false,
        };
        pendingCreateRef.current = pending;
        setSettingsLocked(true);
      }

      if (pending.entriesAdded) {
        navigate(`/contest/${pending.contest.slug}`);
        return;
      }

      const contest = pending.contest;
      const pendingUploads = entries.filter((entry) => !pending.uploaded.has(entry.id));
      if (pendingUploads.length > 0) {
        await grantEntryUploads(
          contest.slug,
          contest.host_token,
          pendingUploads.map((entry) => entry.id),
        );
        await runWithConcurrency(pendingUploads, UPLOAD_CONCURRENCY, async (entry) => {
          const blob = await fileToJpegBlob(entry.file);
          const imagePath = await uploadEntryImage(contest.id, entry.id, blob);
          pending.uploaded.set(entry.id, imagePath);
        });
      }

      const uploaded = entries.map((entry, index) => {
        const imagePath = pending.uploaded.get(entry.id);
        if (!imagePath) {
          throw new Error('No se pudo subir este dibujo.');
        }
        return {
          id: entry.id,
          name: entry.name.trim() || `Dibujo ${index + 1}`,
          image_path: imagePath,
          sort_order: index,
        };
      });
      await addContestEntries(contest.slug, contest.host_token, uploaded);
      pending.entriesAdded = true;
      navigate(`/contest/${contest.slug}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear el concurso.');
      setBusy(false);
    }
  }

  return (
    <div className="setup create-page">
      <p className="crumb">
        <Link to="/">Inicio</Link>
      </p>
      <header className="setup-header">
        <p className="eyebrow">Nuevo concurso</p>
        <h1>Sube los dibujos y abre la votación</h1>
        <p className="lede">
          Elige cómo se vota y cuánto dura la ronda. Luego tendrás un enlace
          para compartir.
        </p>
      </header>

      <label className="field-label" htmlFor="contest-name">
        Nombre del concurso
      </label>
      <input
        id="contest-name"
        type="text"
        value={name}
        maxLength={80}
        disabled={settingsDisabled}
        onChange={(e) => setName(e.target.value)}
      />

      <h2 className="section-title">Sistema de votación</h2>
      <div className="system-grid">
        {VOTING_SYSTEMS.map((item) => (
          <label
            key={item.id}
            className={`system-card${system === item.id ? ' selected' : ''}`}
          >
            <input
              type="radio"
              name="voting-system"
              value={item.id}
              checked={system === item.id}
              disabled={settingsDisabled}
              onChange={() => setSystem(item.id)}
            />
            <strong>{item.label}</strong>
            <span>{item.summary}</span>
          </label>
        ))}
      </div>

      <h2 className="section-title">Tiempo de votación</h2>
      <p className="field-hint">
        La cuenta atrás empieza cuando abras la votación, no al crear el
        concurso.
      </p>
      <div className="duration-row">
        {DURATION_PRESETS.map((minutes) => (
          <button
            key={minutes}
            type="button"
            className={duration === minutes ? 'primary' : undefined}
            disabled={settingsDisabled}
            onClick={() => {
              const unit = bestUnit(minutes);
              setDurationUnit(unit);
              setDurationAmount(String(minutes / unitMinutes(unit)));
            }}
          >
            {presetLabel(minutes)}
          </button>
        ))}
      </div>
      <div className="duration-row duration-custom">
        <input
          type="number"
          aria-label="Duración"
          min={1}
          max={maxAmountFor(durationUnit)}
          step={1}
          value={durationAmount}
          disabled={settingsDisabled}
          onChange={(e) => {
            const raw = e.target.value;
            if (raw === '') {
              setDurationAmount('');
              return;
            }
            const next = Number(raw);
            if (!Number.isFinite(next)) return;
            setDurationAmount(String(clampAmount(next, durationUnit)));
          }}
          onBlur={() => {
            if (durationAmount === '') setDurationAmount('1');
          }}
        />
        <select
          aria-label="Unidad de tiempo"
          value={durationUnit}
          disabled={settingsDisabled}
          onChange={(e) => {
            const unit = e.target.value as DurationUnit;
            setDurationUnit(unit);
            setDurationAmount(
              String(clampAmount(Number(durationAmount) || 1, unit)),
            );
          }}
        >
          {DURATION_UNITS.map((u) => (
            <option key={u.id} value={u.id}>
              {u.plural}
            </option>
          ))}
        </select>
      </div>
      <p className="field-hint">
        Total: {formatDuration(duration)} · máximo 7 días.
      </p>

      <h2 className="section-title">Dibujos</h2>
      <div className="setup-form">
        <label className="file-label">
          Subir imagen(es)
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            multiple
            onChange={(e) => void handleFiles(e.target.files)}
            disabled={entriesLocked || entries.length >= MAX_ENTRIES}
          />
        </label>
        <p className="field-hint">
          {entries.length} / {MAX_ENTRIES} · JPG, PNG o WebP. Los nombres se
          pueden editar después de subir.
        </p>
      </div>

      <ul className="participant-list">
        {entries.map((entry, idx) => (
          <li key={entry.id}>
            <span className="idx">{idx + 1}.</span>
            <LightboxImage
              src={entry.previewUrl}
              alt={entry.name || 'Vista previa'}
              className="thumb"
            />
            <EditableName
              variant="participant"
              value={entry.name}
              onChange={(next) =>
                setEntries((current) =>
                  current.map((item) =>
                    item.id === entry.id ? { ...item, name: next } : item,
                  ),
                )
              }
              disabled={entriesLocked}
              ariaLabel={`Nombre del dibujo ${idx + 1}`}
            />
            <button
              type="button"
              className="link danger"
              disabled={entriesLocked}
              onClick={() => removeEntry(entry.id)}
            >
              Quitar
            </button>
          </li>
        ))}
      </ul>

      {settingsLocked && (
        <p className="field-hint">
          El concurso ya se creó con estos ajustes. Solo puedes cambiar los
          dibujos antes de reintentar.
        </p>
      )}

      {error && <div className="error">{error}</div>}

      <div className="setup-actions sticky-cta">
        <button
          type="button"
          className="primary"
          onClick={() => void handleCreate()}
          disabled={!canCreate}
        >
          {busy
            ? 'Subiendo…'
            : entries.length < 2
              ? 'Añade al menos 2 dibujos'
              : 'Crear concurso'}
        </button>
      </div>
    </div>
  );
}
