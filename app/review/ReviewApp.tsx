"use client";

// Pantalla de revisión: "lo que tu historial dice de ti, con pruebas".
//
// Privacidad: el archivo se lee y se procesa AQUÍ, en el navegador. No hay
// ninguna llamada a un servidor: tus conversaciones nunca salen de tu equipo.

import { useState, type ChangeEvent } from "react";
import {
  importChatGPTExport,
  importChatGPTExportShards,
  type ChatGPTImportResult,
} from "@/lib/paic/importChatGPTExport";
import {
  buildReviewQueue,
  exportApproved,
  reviewProgress,
  type ReviewDecision,
  type ReviewDecisions,
  type ReviewItem,
  type ReviewQueue,
} from "@/lib/paic/reviewQueue";
import { createSampleChatGPTExport } from "@/lib/paic/sampleChatGPTExport";
import { NOISE_FILTER_LABELS, type NoiseFilterId } from "@/lib/paic/extractMemories";

type Filter = "pending" | "approved" | "rejected" | "all";

interface Loaded {
  source: string;
  stats: ChatGPTImportResult["stats"];
  warnings: string[];
  queue: ReviewQueue;
}

interface ExportResult {
  url: string;
  count: number;
  skipped: number;
}

const CATEGORY_LABELS: Record<string, string> = {
  identity: "Identidad",
  project: "Proyecto",
  goal: "Meta",
  preference: "Preferencia",
  skill: "Habilidad",
  fact: "Hecho",
  context: "Contexto",
  relationship: "Relación",
  instruction: "Instrucción",
  environment: "Entorno",
  custom: "Otro",
  other: "Sin clasificar",
};

const REASON_LABELS: Record<string, string> = {
  "Explicit statement made by the user.": "Lo dijiste de forma explícita.",
  "User explicitly describes an ongoing project.": "Describes un proyecto en curso.",
  "User explicitly describes a preference.": "Expresas una preferencia.",
  "User explicitly describes a goal or intention.": "Expresas una meta o intención.",
  "User explicitly describes a skill.": "Describes una habilidad.",
  "Negative statement about the user: check its meaning before approving.":
    "Es una negación sobre ti: léela con cuidado antes de aprobar.",
};

const NEGATIVE_SELF_REASON = "Negative statement about the user: check its meaning before approving.";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "pending", label: "Pendientes" },
  { value: "approved", label: "Aprobadas" },
  { value: "rejected", label: "Rechazadas" },
  { value: "all", label: "Todas" },
];

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("es-MX", { year: "numeric", month: "short", day: "numeric" });
}

export default function ReviewApp() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [decisions, setDecisions] = useState<ReviewDecisions>({});
  const [filter, setFilter] = useState<Filter>("pending");
  const [ownerId, setOwnerId] = useState("");
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);
  const [exporting, setExporting] = useState(false);

  function load(result: ChatGPTImportResult, source: string) {
    if (exportResult) URL.revokeObjectURL(exportResult.url);
    setLoaded({
      source,
      stats: result.stats,
      warnings: result.warnings,
      queue: buildReviewQueue(result.conversations),
    });
    setDecisions({});
    setFilter("pending");
    setExportResult(null);
    setError(null);
  }

  async function handleFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = ""; // permite volver a elegir el mismo archivo
    if (files.length === 0) return;
    try {
      const texts = await Promise.all(files.map((file) => file.text()));
      const result = texts.length === 1 ? importChatGPTExport(texts[0]) : importChatGPTExportShards(texts);
      load(result, files.length === 1 ? files[0].name : `${files.length} archivos`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  function loadSample() {
    load(importChatGPTExport(createSampleChatGPTExport()), "ejemplo inventado (Sofía)");
  }

  function decide(key: string, decision: ReviewDecision | null) {
    setExportResult(null);
    setDecisions((current) => {
      const next = { ...current };
      if (decision) next[key] = decision;
      else delete next[key];
      return next;
    });
  }

  async function handleExport() {
    if (!loaded) return;
    setExporting(true);
    try {
      const { pam, skipped } = await exportApproved(loaded.queue.items, decisions, {
        ownerId: ownerId.trim(),
        provider: "chatgpt",
      });
      if (exportResult) URL.revokeObjectURL(exportResult.url);
      const blob = new Blob([JSON.stringify(pam, null, 2)], { type: "application/json" });
      setExportResult({ url: URL.createObjectURL(blob), count: pam.memories.length, skipped: skipped.length });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setExporting(false);
    }
  }

  const items = loaded?.queue.items ?? [];
  const progress = reviewProgress(items, decisions);
  const visible = items.filter((item) => {
    const decision = decisions[item.key];
    if (filter === "pending") return !decision;
    if (filter === "all") return true;
    return decision === filter;
  });

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6">
      <header className="mb-8">
        <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">PAIC</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Lo que tu historial dice de ti</h1>
        <p className="mt-3 text-zinc-600 dark:text-zinc-400">
          Elige el <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">conversations.json</code> de tu
          exportación de ChatGPT. PAIC propone memorias, cada una con la frase y la conversación de donde salió, y
          tú decides cuáles se quedan.
        </p>
        <p className="mt-3 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
          🔒 Todo se procesa en tu navegador. Tu archivo no se envía a ningún servidor.
        </p>
      </header>

      <section className="mb-8 flex flex-wrap items-center gap-3">
        <label className="cursor-pointer rounded-full bg-zinc-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300">
          Elegir conversations.json
          <input type="file" accept=".json,application/json" multiple className="sr-only" onChange={handleFiles} />
        </label>
        <button
          type="button"
          onClick={loadSample}
          className="rounded-full border border-zinc-300 px-5 py-2.5 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
        >
          Probar con un ejemplo inventado
        </button>
        <span className="text-xs text-zinc-500">Si tu export viene dividido, elige todas las partes a la vez.</span>
      </section>

      {error && (
        <p role="alert" className="mb-6 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-200">
          No se pudo leer el archivo: {error}
        </p>
      )}

      {loaded && (
        <>
          <section className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Conversaciones" value={loaded.stats.conversations} />
            <Stat label="Mensajes tuyos" value={loaded.stats.userMessages} />
            <Stat label="Para revisar" value={progress.total} />
            <Stat label="Descartados solos" value={loaded.queue.autoRejected} />
          </section>
          <p className="mb-6 text-sm text-zinc-500">
            Fuente: {loaded.source}
            {loaded.stats.doNotRememberConversations > 0 &&
              ` · ${loaded.stats.doNotRememberConversations} conversación(es) marcada(s) como "no recordar" no se importaron`}
            {loaded.warnings.length > 0 && ` · ${loaded.warnings.length} aviso(s) al importar`}
          </p>

          <details className="mb-6 rounded-xl border border-zinc-200 p-4 text-sm dark:border-zinc-800">
            <summary className="cursor-pointer font-medium">¿Qué descartó PAIC por su cuenta y por qué?</summary>
            <ul className="mt-3 space-y-1 text-zinc-600 dark:text-zinc-400">
              {(Object.keys(NOISE_FILTER_LABELS) as NoiseFilterId[]).map((id) => (
                <DiscardRow key={id} label={NOISE_FILTER_LABELS[id]} value={loaded.queue.discarded[id]} />
              ))}
              <DiscardRow label="Preguntas" value={loaded.queue.autoRejectedByReason.question} />
              <DiscardRow label="Quejas o negaciones sin tema (“no funciona”, “no sé”)" value={loaded.queue.autoRejectedByReason.negation} />
              <DiscardRow label="Frases sin un tema reconocible" value={loaded.queue.autoRejectedByReason.lowConfidence} />
              <DiscardRow label="Frases repetidas (se muestran una sola vez)" value={loaded.queue.duplicatesMerged} />
            </ul>
          </details>

          <section className="mb-4">
            <div className="mb-2 flex justify-between text-sm">
              <span>
                Revisadas {progress.approved + progress.rejected} de {progress.total}
              </span>
              <span className="text-zinc-500">
                ✓ {progress.approved} · ✕ {progress.rejected}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
              <div
                className="h-full bg-emerald-500 transition-all"
                style={{ width: `${progress.total ? ((progress.approved + progress.rejected) / progress.total) * 100 : 0}%` }}
              />
            </div>
          </section>

          <nav className="mb-4 flex flex-wrap gap-2" aria-label="Filtrar candidatos">
            {FILTERS.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
                className={`rounded-full px-3 py-1 text-sm ${
                  filter === value
                    ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                    : "border border-zinc-300 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <ul className="space-y-3">
            {visible.map((item) => (
              <ItemCard key={item.key} item={item} decision={decisions[item.key]} onDecide={decide} />
            ))}
          </ul>
          {visible.length === 0 && (
            <p className="rounded-lg border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-500 dark:border-zinc-700">
              {filter === "pending" && progress.total > 0
                ? "¡Revisaste todo! Ya puedes exportar tus memorias."
                : "No hay candidatos en esta vista."}
            </p>
          )}

          <section className="mt-10 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800">
            <h2 className="text-lg font-semibold">Exportar memorias aprobadas</h2>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              Genera un archivo PAM v1.0 con tus {progress.approved} memoria(s) aprobada(s), cada una con su
              procedencia (conversación y mensaje).
            </p>
            <div className="mt-4 flex flex-wrap items-end gap-3">
              <label className="flex flex-col text-sm">
                Tu identificador
                <input
                  value={ownerId}
                  onChange={(event) => setOwnerId(event.target.value)}
                  placeholder="por ejemplo, atom"
                  className="mt-1 rounded-lg border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700"
                />
              </label>
              <button
                type="button"
                onClick={handleExport}
                disabled={!ownerId.trim() || progress.approved === 0 || exporting}
                className="rounded-full bg-emerald-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {exporting ? "Generando…" : "Generar archivo PAM"}
              </button>
            </div>
            {exportResult && (
              <p className="mt-4 text-sm">
                Listo: {exportResult.count} memoria(s)
                {exportResult.skipped > 0 && ` (${exportResult.skipped} repetida(s) no se incluyeron)`}.{" "}
                <a href={exportResult.url} download="paic-memorias.pam.json" className="font-medium text-emerald-700 underline dark:text-emerald-400">
                  Descargar paic-memorias.pam.json
                </a>
              </p>
            )}
          </section>
        </>
      )}
    </main>
  );
}

function DiscardRow({ label, value }: { label: string; value: number }) {
  return (
    <li className="flex justify-between gap-4">
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </li>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      <p className="text-xs text-zinc-500">{label}</p>
    </div>
  );
}

function ItemCard({
  item,
  decision,
  onDecide,
}: {
  item: ReviewItem;
  decision: ReviewDecision | undefined;
  onDecide: (key: string, decision: ReviewDecision | null) => void;
}) {
  const { candidate } = item;
  const start = item.messageText.indexOf(candidate.content);

  return (
    <li
      className={`rounded-xl border p-4 ${
        decision === "approved"
          ? "border-emerald-400 bg-emerald-50/60 dark:border-emerald-700 dark:bg-emerald-950/40"
          : decision === "rejected"
            ? "border-zinc-200 opacity-60 dark:border-zinc-800"
            : "border-zinc-200 dark:border-zinc-800"
      }`}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-full bg-zinc-100 px-2 py-0.5 font-medium dark:bg-zinc-800">
          {CATEGORY_LABELS[candidate.category] ?? candidate.category}
        </span>
        <span className="text-zinc-500" title="Señal heurística de las reglas, no una probabilidad de que sea verdad.">
          confianza {candidate.confidence.toFixed(2)}
        </span>
        <span
          className={
            candidate.reason === NEGATIVE_SELF_REASON
              ? "rounded-full bg-amber-100 px-2 py-0.5 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200"
              : "text-zinc-500"
          }
        >
          {REASON_LABELS[candidate.reason] ?? candidate.reason}
        </span>
        {item.occurrences > 1 && (
          <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
            se repite {item.occurrences} veces
          </span>
        )}
      </div>

      <p className="mt-2 text-base">“{candidate.content}”</p>

      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-zinc-500">
          {item.conversationTitle ?? "Conversación sin título"} · {formatDate(item.messageDate)}
        </summary>
        <p className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-zinc-50 p-3 text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
          {start >= 0 ? (
            <>
              {item.messageText.slice(0, start)}
              <mark className="rounded bg-amber-200 px-0.5 dark:bg-amber-700/60 dark:text-white">
                {candidate.content}
              </mark>
              {item.messageText.slice(start + candidate.content.length)}
            </>
          ) : (
            item.messageText
          )}
        </p>
      </details>

      <div className="mt-3 flex gap-2">
        {decision ? (
          <button
            type="button"
            onClick={() => onDecide(item.key, null)}
            className="rounded-full border border-zinc-300 px-4 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
          >
            {decision === "approved" ? "✓ Aprobada" : "✕ Rechazada"} · Deshacer
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={() => onDecide(item.key, "approved")}
              className="rounded-full bg-emerald-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-500"
            >
              Aprobar
            </button>
            <button
              type="button"
              onClick={() => onDecide(item.key, "rejected")}
              className="rounded-full border border-zinc-300 px-4 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
            >
              Rechazar
            </button>
          </>
        )}
      </div>
    </li>
  );
}
