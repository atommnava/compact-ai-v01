// lib/paic/extractMemories.intent.test.ts
//
// Preguntas y negaciones: no describen a la persona, aunque contengan palabras
// como "proyecto" o "I am". Fue el error más común al revisar un historial real
// (28 rechazados de 81). Datos inventados.
import { describe, it, expect } from "vitest";
import { extractMemories } from "@/lib/paic/extractMemories";

function classify(text: string) {
  const [candidate] = extractMemories({ text }).candidates;
  return {
    category: candidate.category,
    confidence: candidate.confidence,
    shouldPersist: candidate.shouldPersist,
    reason: candidate.reason,
  };
}

const QUESTION = "Question, not a statement about the user.";
const NEGATION = "Negated statement: it may not describe the user.";
const NEGATIVE_SELF = "Negative statement about the user: check its meaning before approving.";

describe("preguntas", () => {
  it("con signos de interrogación, en los dos idiomas", () => {
    for (const text of [
      "¿Trabajas en Google?",
      "¿Puedes ayudarme con mi proyecto de startup?",
      "Do you work at Google?",
      "Are you building a startup project?",
    ]) {
      expect(classify(text), text).toEqual({ category: "other", confidence: 0.3, shouldPersist: false, reason: QUESTION });
    }
  });

  it("en medio de un mensaje: la pregunta se descarta y lo demás se conserva", () => {
    const candidates = extractMemories({
      text: "Do you know React? I am building a startup project. ¿Qué opinas? Prefiero ejemplos.",
    }).candidates.map((c) => [c.content, c.shouldPersist]);

    expect(candidates).toEqual([
      ["Do you know React", false],
      ["I am building a startup project", true],
      ["¿Qué opinas", false],
      ["Prefiero ejemplos.", true],
    ]);
  });

  it("sin signo de interrogación, cuando empiezan como pregunta", () => {
    for (const text of [
      "Can you help me with my startup project",
      "Could you explain my project",
      "Cómo hago un deploy de mi proyecto en Vercel",
      "Qué opinas de mi startup",
    ]) {
      expect(classify(text).reason, text).toBe(QUESTION);
    }
  });

  it("no confunde una frase normal que empieza parecido a una pregunta", () => {
    // "Cuando" sin acento es una afirmación, no "¿Cuándo…?".
    expect(classify("Cuando termine el MVP quiero lanzar la beta.")).toMatchObject({
      category: "project",
      shouldPersist: true,
    });
    expect(classify("I can build web apps with React.").reason).not.toBe(QUESTION);
  });
});

describe("negaciones", () => {
  // Regla menos estricta (después de revisar un historial real): una negación
  // sobre la persona es información útil ("Ya no trabajo en Google" puede
  // reemplazar una memoria vieja), así que va a revisión, con aviso.
  it("las negaciones sobre la persona van a revisión, con menos confianza y un aviso", () => {
    for (const text of [
      "I am not a developer.",
      "I'm not working on that project anymore.",
      "I never wanted to build a startup.",
      "No soy desarrollador.",
      "Ya no trabajo en ese proyecto.",
      "Nunca quise crear una startup.",
    ]) {
      const result = classify(text);
      expect(result.shouldPersist, text).toBe(true);
      expect(result.confidence, text).toBe(0.75);
      expect(result.reason, text).toBe(NEGATIVE_SELF);
    }
  });

  it("las quejas sobre algo que falla se descartan, aunque mencionen un proyecto", () => {
    for (const text of [
      "No funciona mi proyecto.",
      "No me sale el proyecto de React.",
      "No entiendo el proyecto.",
      "It doesn't work in my startup project.",
      "This is not loading in my project.",
      "I don't understand my project.",
    ]) {
      const result = classify(text);
      expect(result.shouldPersist, text).toBe(false);
      expect(result.confidence, text).toBe(0.5);
      expect(result.reason, text).toBe(NEGATION);
    }
  });

  it("las negaciones sin tema reconocible se descartan", () => {
    expect(classify("No sé.")).toMatchObject({ category: "other", shouldPersist: false, reason: NEGATION });
    expect(classify("Not really.")).toMatchObject({ category: "other", shouldPersist: false, reason: NEGATION });
  });

  it("conservan la categoría, para que se entienda de qué trataba la frase", () => {
    expect(classify("No soy desarrollador.").category).toBe("identity");
    expect(classify("I'm not working on that project anymore.").category).toBe("project");
  });

  it("las preferencias negativas sí son memorias valiosas y se quedan en revisión", () => {
    expect(classify("No me gustan las respuestas largas.")).toMatchObject({
      category: "preference",
      shouldPersist: true,
    });
    expect(classify("I prefer not to use bullet points.")).toMatchObject({
      category: "preference",
      shouldPersist: true,
    });
  });

  it("no confunde palabras que solo contienen 'no' o 'not'", () => {
    expect(classify("Me llamo Noelia.").shouldPersist).toBe(true);
    expect(classify("I am building a note taking app.").shouldPersist).toBe(true);
    expect(classify("Estoy creando una app de notas.").shouldPersist).toBe(true);
  });
});
