// lib/paic/reviewQueue.test.ts
import { describe, it, expect } from "vitest";
import {
  buildReviewQueue,
  exportApproved,
  reviewProgress,
  type ReviewDecisions,
} from "@/lib/paic/reviewQueue";
import { importChatGPTExport } from "@/lib/paic/importChatGPTExport";
import { createSampleChatGPTExport } from "@/lib/paic/sampleChatGPTExport";
import { validatePAM } from "@/lib/paic/pamSchemaValidator";
import type { Conversation } from "@/lib/paic/conversation";

const NOW = "2026-12-05T12:00:00.000Z";

function sampleQueue() {
  const { conversations } = importChatGPTExport(createSampleChatGPTExport());
  return buildReviewQueue(conversations);
}

describe("buildReviewQueue", () => {
  it("deja en la cola solo lo que la persona debe revisar", () => {
    const queue = sampleQueue();

    expect(queue.items.map((item) => [item.candidate.content, item.candidate.category])).toEqual([
      ["Me llamo Sofía y soy diseñadora.", "identity"],
      ["Estoy construyendo una app para aprender idiomas", "project"],
      ["Prefiero respuestas cortas y con ejemplos.", "preference"],
      ["Quiero lanzar la beta en marzo.", "goal"],
      ["I prefer detailed answers", "preference"],
      ["I want to learn to cook Italian food.", "goal"],
    ]);
    // "Hola" y el mensaje del código quedan descartados automáticamente.
    expect(queue.autoRejected).toBe(2);
    expect(queue.totalCandidates).toBe(8);
  });

  it("ignora lo que dijo el asistente, el código y las conversaciones 'no recordar'", () => {
    const contents = sampleQueue().items.map((item) => item.candidate.content).join(" | ");

    expect(contents).not.toContain("Soy tu asistente");
    expect(contents).not.toContain("const proyecto");
    expect(contents).not.toContain("Secreto");
  });

  it("guarda las pruebas: conversación, fecha y mensaje original", () => {
    const [first] = sampleQueue().items;

    expect(first).toMatchObject({
      key: "sample-app:candidate-2",
      conversationTitle: "Plan de mi app",
      conversationDate: "2026-11-27T10:00:00.000Z",
      messageText: "Hola. Me llamo Sofía y soy diseñadora.",
      messageDate: "2026-11-27T10:00:00.000Z",
    });
    expect(first.candidate.sourceConversationId).toBe("sample-app");
    expect(first.candidate.sourceMessageId).toBe("sample-app-m1");
  });

  it("usa claves únicas en toda la cola, aunque los ids de candidato se repitan", () => {
    const keys = sampleQueue().items.map((item) => item.key);

    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("buildReviewQueue: repetidos y motivos de descarte", () => {
  it("explica por qué se descartó cada cosa", () => {
    const queue = sampleQueue();

    // "Hola" no tiene tema; "Mira mi código: … ¿Qué opinas?" termina en pregunta.
    expect(queue.autoRejectedByReason).toEqual({ question: 1, negation: 0, lowConfidence: 1 });
    expect(queue.discarded).toEqual({ code_block: 1, too_long: 0, code: 0 });
    expect(queue.duplicatesMerged).toBe(0);
  });

  it("muestra una sola vez una frase repetida en varios mensajes", () => {
    const timestamp = "2026-12-14T00:00:00.000Z";
    const conversation = (id: string, text: string): Conversation => ({
      id,
      createdAt: timestamp,
      updatedAt: timestamp,
      messages: [{ id: `${id}-m1`, role: "user", content: text, timestamp }],
    });

    const queue = buildReviewQueue([
      conversation("c1", "Estoy construyendo una app de idiomas."),
      conversation("c2", "  estoy construyendo   una APP de idiomas."),
      conversation("c3", "Estoy construyendo una app de idiomas. Prefiero ejemplos."),
    ]);

    expect(queue.items.map((item) => [item.candidate.content, item.occurrences, item.key])).toEqual([
      ["Estoy construyendo una app de idiomas.", 3, "c1:candidate-1"],
      ["Prefiero ejemplos.", 1, "c3:candidate-2"],
    ]);
    expect(queue.duplicatesMerged).toBe(2);
  });
});

describe("reviewProgress", () => {
  it("cuenta aprobadas, rechazadas y pendientes", () => {
    const { items } = sampleQueue();
    const decisions: ReviewDecisions = {
      [items[0].key]: "approved",
      [items[1].key]: "approved",
      [items[2].key]: "rejected",
    };

    expect(reviewProgress(items, decisions)).toEqual({ total: 6, approved: 2, rejected: 1, pending: 3 });
  });
});

describe("exportApproved", () => {
  it("exporta solo lo aprobado, con su procedencia, como un archivo PAM válido", async () => {
    const { items } = sampleQueue();
    const decisions: ReviewDecisions = {
      [items[0].key]: "approved", // Me llamo Sofía…
      [items[2].key]: "approved", // Prefiero respuestas cortas…
      [items[3].key]: "rejected", // Quiero lanzar la beta…
    };

    const { pam, skipped } = await exportApproved(items, decisions, {
      ownerId: "sofia",
      provider: "chatgpt",
      now: NOW,
    });

    expect(validatePAM(pam).errors).toEqual([]);
    expect(skipped).toEqual([]);
    expect(pam.memories.map((m) => [m.type, m.content, m.provenance.conversation_ref, m.provenance.message_ref])).toEqual([
      ["identity", "Me llamo Sofía y soy diseñadora.", "sample-app", "sample-app-m1"],
      ["preference", "Prefiero respuestas cortas y con ejemplos.", "sample-app", "sample-app-m3"],
    ]);
    expect(pam.memories.every((m) => m.provenance.platform === "chatgpt")).toBe(true);
  });

  it("sin nada aprobado, exporta un archivo PAM válido sin memorias", async () => {
    const { pam } = await exportApproved(sampleQueue().items, {}, { ownerId: "sofia", now: NOW });

    expect(pam.memories).toEqual([]);
    expect(validatePAM(pam).isValid).toBe(true);
  });
});
