// lib/paic/extractMemories.es.test.ts
//
// Extractor de memorias en español. Los tests en inglés siguen en
// extractMemories.test.ts y no deben cambiar: el inglés funciona igual que antes.
import { describe, it, expect } from "vitest";
import {
  detectLanguage,
  extractMemories,
  extractMemoriesFromConversation,
} from "@/lib/paic/extractMemories";
import { evaluateMemoryCandidates } from "@/lib/paic/evaluateMemoryCandidates";
import type { Conversation } from "@/lib/paic/conversation";

// Resume cada candidato en lo que importa para comparar.
function summary(text: string) {
  return extractMemories({ text }).candidates.map((c) => ({
    content: c.content,
    category: c.category,
    confidence: c.confidence,
    shouldPersist: c.shouldPersist,
  }));
}

describe("detectLanguage", () => {
  it("reconoce frases en español", () => {
    expect(detectLanguage("Me llamo Atom")).toBe("es");
    expect(detectLanguage("Estudio TI y programación")).toBe("es");
    expect(detectLanguage("¿Cómo estás")).toBe("es");
    expect(detectLanguage("Prefiero respuestas cortas")).toBe("es");
  });

  it("reconoce frases en inglés, incluidas las del documento maestro", () => {
    expect(detectLanguage("My name is Atom")).toBe("en");
    expect(detectLanguage("I study IT and programming")).toBe("en");
    expect(detectLanguage("I am building a startup project")).toBe("en");
    expect(detectLanguage("I prefer detailed technical explanations")).toBe("en");
  });

  it("si no hay pistas, asume inglés para no cambiar el comportamiento anterior", () => {
    expect(detectLanguage("TypeScript")).toBe("en");
    expect(detectLanguage("")).toBe("en");
  });
});

describe("extractMemories en español", () => {
  it("equivalente en español de la salida del documento maestro (§12.3)", () => {
    const text = `
      Me llamo Atom.
      Estudio TI y programación.
      Estoy construyendo un proyecto de startup.
      Prefiero explicaciones técnicas detalladas.
      Quiero crear un estándar de identidad portable para IA.
    `;

    expect(summary(text)).toEqual([
      { content: "Me llamo Atom", category: "identity", confidence: 0.95, shouldPersist: true },
      { content: "Estudio TI y programación", category: "identity", confidence: 0.9, shouldPersist: true },
      { content: "Estoy construyendo un proyecto de startup", category: "project", confidence: 0.9, shouldPersist: true },
      { content: "Prefiero explicaciones técnicas detalladas", category: "preference", confidence: 0.85, shouldPersist: true },
      { content: "Quiero crear un estándar de identidad portable para IA.", category: "goal", confidence: 0.85, shouldPersist: true },
    ]);
  });

  it("no depende de los acentos ni de las mayúsculas", () => {
    const classification = (text: string) =>
      summary(text).map(({ category, confidence }) => ({ category, confidence }));

    expect(classification("ESTUDIO PROGRAMACION.")).toEqual(classification("Estudio programación."));
    expect(summary("Mi nombre es Lucía.")[0].category).toBe("identity");
    // Estas solo se reconocen si se quitan los acentos ("sueño" → "sueno", "sé" → "se").
    expect(classification("Mi sueño es viajar por el mundo.")).toEqual([{ category: "goal", confidence: 0.85 }]);
    expect(classification("Sé programar en Python.")).toEqual([{ category: "skill", confidence: 0.85 }]);
    expect(classification("SE PROGRAMAR EN PYTHON.")).toEqual(classification("Sé programar en Python."));
  });

  it("reconoce más formas de decir lo mismo", () => {
    const cases: [string, string][] = [
      ["Mi nombre es Lucía", "identity"],
      ["Soy enfermera", "identity"],
      ["Trabajo como desarrollador", "identity"],
      ["Vivo en Monterrey", "identity"],
      ["Me gustan las respuestas cortas", "preference"],
      ["Mi meta es aprender inglés", "goal"],
      ["Planeo lanzar el MVP en enero", "project"],
      ["Tengo experiencia con React", "skill"],
    ];

    for (const [text, category] of cases) {
      expect(extractMemories({ text }).candidates[0].category, text).toBe(category);
    }
  });

  it("explica por qué propone cada candidato", () => {
    const [name, project, preference] = extractMemories({
      text: "Me llamo Ana. Estoy creando una app. Prefiero ejemplos.",
    }).candidates;

    expect(name.reason).toBe("Explicit statement made by the user.");
    expect(project.reason).toBe("User explicitly describes an ongoing project.");
    expect(preference.reason).toBe("User explicitly describes a preference.");
  });

  it("deja con confianza baja lo que no reconoce (y aún más baja las preguntas)", () => {
    expect(summary("¿Cómo estás? Hace buen día hoy.")).toEqual([
      { content: "¿Cómo estás", category: "other", confidence: 0.3, shouldPersist: false },
      { content: "Hace buen día hoy.", category: "other", confidence: 0.6, shouldPersist: false },
    ]);
  });

  // Errores conocidos, ya resueltos en los dos idiomas (ver extractMemories.intent.test.ts).
  it("no toma 'No soy desarrollador' como afirmación: la manda a revisión con un aviso", () => {
    const [candidate] = extractMemories({ text: "No soy desarrollador." }).candidates;

    expect(candidate.confidence).toBe(0.75);
    expect(candidate.reason).toBe("Negative statement about the user: check its meaning before approving.");
  });

  it("no convierte preguntas como '¿Trabajas en Google?' en memoria", () => {
    const [question] = extractMemories({ text: "¿Trabajas en Google? Prefiero respuestas cortas." }).candidates;

    expect(question.category).toBe("other");
    expect(question.shouldPersist).toBe(false);
  });
});

describe("conversación en español de punta a punta", () => {
  it("extrae, evalúa y deja para revisión lo que dijo la persona", () => {
    const timestamp = "2026-12-02T00:00:00.000Z";
    const conversation: Conversation = {
      id: "conv-es",
      createdAt: timestamp,
      updatedAt: timestamp,
      messages: [
        { id: "m1", role: "user", content: "Hola. Me llamo Lucía y soy enfermera.", timestamp },
        { id: "m2", role: "assistant", content: "¡Mucho gusto, Lucía! Soy tu asistente.", timestamp },
        { id: "m3", role: "user", content: "Prefiero respuestas cortas y en español.", timestamp },
      ],
    };

    const evaluated = evaluateMemoryCandidates(extractMemoriesFromConversation(conversation).candidates);

    expect(evaluated.map((c) => [c.content, c.status, c.sourceMessageId])).toEqual([
      ["Hola", "rejected", "m1"],
      ["Me llamo Lucía y soy enfermera.", "review", "m1"],
      ["Prefiero respuestas cortas y en español.", "review", "m3"],
    ]);
  });
});
