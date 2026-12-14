// lib/paic/reviewQueue.ts

import type { Conversation } from "@/lib/paic/conversation";
import type { MemoryCandidate } from "@/lib/paic/memoryCandidate";
import type { PAICProvider } from "@/types/paic";
import {
  emptyDiscardCounts,
  extractMemoriesFromConversation,
  type DiscardCounts,
} from "@/lib/paic/extractMemories";
import { normalizeContent } from "@/lib/paic/normalizeContent";
import { evaluateMemoryCandidates } from "@/lib/paic/evaluateMemoryCandidates";
import { approveCandidate } from "@/lib/paic/reviewCandidate";
import { persistApprovedCandidates, type SkippedCandidate } from "@/lib/paic/persistApprovedCandidates";
import { createEmptyPAIC } from "@/lib/paic/createEmptyPAIC";
import { exportToPAM, type PAMExport } from "@/lib/paic/exportToPAM";

// Lógica de la pantalla de revisión (/review), separada de la interfaz para
// poder probarla con tests:
//
//   conversaciones → candidatos → evaluación → cola de revisión
//   → decisiones de la persona → memorias aprobadas → archivo PAM
//
// Todo es código puro: no lee ni envía nada. La página lo ejecuta en el navegador.

export interface ReviewItem {
  // Único en toda la cola: los ids de candidato solo son únicos por conversación.
  key: string;
  candidate: MemoryCandidate;
  // "Con pruebas": de dónde sale el candidato (su primera aparición).
  conversationTitle?: string;
  conversationDate: string;
  messageText: string;
  messageDate: string;
  // Cuántas veces aparece la misma frase en el historial. Se muestra una vez.
  occurrences: number;
}

// Por qué el evaluador descartó solo un candidato.
export interface AutoRejectedByReason {
  question: number;
  negation: number;
  lowConfidence: number;
}

export interface ReviewQueue {
  // Solo los candidatos que el evaluador dejó en "review", sin repetidos.
  items: ReviewItem[];
  totalCandidates: number;
  // Descartados automáticamente por el evaluador (confianza baja).
  autoRejected: number;
  autoRejectedByReason: AutoRejectedByReason;
  // Frases que ni siquiera llegaron a ser candidatas (código, texto pegado…).
  discarded: DiscardCounts;
  // Candidatos repetidos que se juntaron con su primera aparición.
  duplicatesMerged: number;
}

export type ReviewDecision = "approved" | "rejected";
// key del ReviewItem → decisión de la persona. Lo que no está, sigue pendiente.
export type ReviewDecisions = Record<string, ReviewDecision>;

export function buildReviewQueue(conversations: Conversation[]): ReviewQueue {
  const items: ReviewItem[] = [];
  // Contenido normalizado (PAM §6) → su item en la cola. Si la misma frase
  // aparece en varios mensajes, se revisa UNA vez (búsqueda O(1) por frase).
  const byContent = new Map<string, ReviewItem>();
  const discarded = emptyDiscardCounts();
  const autoRejectedByReason: AutoRejectedByReason = { question: 0, negation: 0, lowConfidence: 0 };
  let totalCandidates = 0;
  let autoRejected = 0;
  let duplicatesMerged = 0;

  for (const conversation of conversations) {
    const messages = new Map(conversation.messages.map((message) => [message.id, message]));
    const extraction = extractMemoriesFromConversation(conversation);
    for (const id of Object.keys(discarded) as (keyof DiscardCounts)[]) {
      discarded[id] += extraction.discarded[id];
    }
    const evaluated = evaluateMemoryCandidates(extraction.candidates);
    totalCandidates += evaluated.length;

    for (const candidate of evaluated) {
      if (candidate.status === "rejected") {
        autoRejected++;
        autoRejectedByReason[rejectionReason(candidate)]++;
        continue;
      }
      if (candidate.status !== "review") {
        continue;
      }

      // Sin la puntuación final: la última frase de un mensaje conserva su punto
      // y las demás no, pero son la misma frase.
      const contentKey = normalizeContent(candidate.content).replace(/[.!?]+$/, "");
      const existing = byContent.get(contentKey);
      if (existing) {
        existing.occurrences++;
        duplicatesMerged++;
        continue;
      }

      const message = messages.get(candidate.sourceMessageId);
      const item: ReviewItem = {
        key: `${conversation.id}:${candidate.id}`,
        candidate,
        ...(conversation.title && { conversationTitle: conversation.title }),
        conversationDate: conversation.createdAt,
        messageText: message?.content ?? "",
        messageDate: message?.timestamp ?? conversation.createdAt,
        occurrences: 1,
      };
      byContent.set(contentKey, item);
      items.push(item);
    }
  }

  return { items, totalCandidates, autoRejected, autoRejectedByReason, discarded, duplicatesMerged };
}

function rejectionReason(candidate: MemoryCandidate): keyof AutoRejectedByReason {
  if (candidate.reason.startsWith("Question")) return "question";
  if (candidate.reason.startsWith("Negated")) return "negation";
  return "lowConfidence";
}

export interface ReviewProgress {
  total: number;
  approved: number;
  rejected: number;
  pending: number;
}

export function reviewProgress(items: ReviewItem[], decisions: ReviewDecisions): ReviewProgress {
  let approved = 0;
  let rejected = 0;
  for (const item of items) {
    if (decisions[item.key] === "approved") approved++;
    if (decisions[item.key] === "rejected") rejected++;
  }
  return { total: items.length, approved, rejected, pending: items.length - approved - rejected };
}

export interface ExportApprovedOptions {
  ownerId: string;
  provider?: PAICProvider;
  now?: string;
  exportId?: string;
}

export interface ExportApprovedResult {
  pam: PAMExport;
  // Aprobados que no se guardaron por repetidos (mismo contenido).
  skipped: SkippedCandidate[];
}

// Convierte los candidatos aprobados en memorias PAIC y las exporta a PAM.
export async function exportApproved(
  items: ReviewItem[],
  decisions: ReviewDecisions,
  options: ExportApprovedOptions
): Promise<ExportApprovedResult> {
  const approved = items
    .filter((item) => decisions[item.key] === "approved")
    .map((item) => approveCandidate(item.candidate));

  const { document, skipped } = persistApprovedCandidates(createEmptyPAIC(), approved, {
    provider: options.provider ?? "unknown",
    ...(options.now && { now: options.now }),
  });

  const pam = await exportToPAM(document, {
    ownerId: options.ownerId,
    ...(options.now && { now: options.now }),
    ...(options.exportId && { exportId: options.exportId }),
  });

  return { pam, skipped };
}
