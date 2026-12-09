// lib/paic/reviewQueue.ts

import type { Conversation } from "@/lib/paic/conversation";
import type { MemoryCandidate } from "@/lib/paic/memoryCandidate";
import type { PAICProvider } from "@/types/paic";
import { extractMemoriesFromConversation } from "@/lib/paic/extractMemories";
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
  // "Con pruebas": de dónde sale el candidato.
  conversationTitle?: string;
  conversationDate: string;
  messageText: string;
  messageDate: string;
}

export interface ReviewQueue {
  // Solo los candidatos que el evaluador dejó en "review".
  items: ReviewItem[];
  totalCandidates: number;
  // Descartados automáticamente por el evaluador (confianza baja).
  autoRejected: number;
}

export type ReviewDecision = "approved" | "rejected";
// key del ReviewItem → decisión de la persona. Lo que no está, sigue pendiente.
export type ReviewDecisions = Record<string, ReviewDecision>;

export function buildReviewQueue(conversations: Conversation[]): ReviewQueue {
  const items: ReviewItem[] = [];
  let totalCandidates = 0;
  let autoRejected = 0;

  for (const conversation of conversations) {
    const messages = new Map(conversation.messages.map((message) => [message.id, message]));
    const evaluated = evaluateMemoryCandidates(
      extractMemoriesFromConversation(conversation).candidates
    );
    totalCandidates += evaluated.length;

    for (const candidate of evaluated) {
      if (candidate.status === "rejected") {
        autoRejected++;
        continue;
      }
      if (candidate.status !== "review") {
        continue;
      }
      const message = messages.get(candidate.sourceMessageId);
      items.push({
        key: `${conversation.id}:${candidate.id}`,
        candidate,
        ...(conversation.title && { conversationTitle: conversation.title }),
        conversationDate: conversation.createdAt,
        messageText: message?.content ?? "",
        messageDate: message?.timestamp ?? conversation.createdAt,
      });
    }
  }

  return { items, totalCandidates, autoRejected };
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
