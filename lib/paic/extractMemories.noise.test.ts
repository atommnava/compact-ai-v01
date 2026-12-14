// lib/paic/extractMemories.noise.test.ts
//
// Filtros de ruido del extractor: código y texto pegado no son declaraciones de
// la persona. Datos inventados.
import { describe, it, expect } from "vitest";
import {
  extractMemories,
  looksLikeCode,
  MAX_SENTENCE_LENGTH,
} from "@/lib/paic/extractMemories";

const contents = (text: string) => extractMemories({ text }).candidates.map((c) => c.content);

describe("filtros de ruido del extractor", () => {
  it("quita los bloques de código ``` … ```", () => {
    const text = [
      "Me llamo Ana.",
      "```js",
      "// quiero que mi proyecto compile",
      "const project = buildStartup();",
      "```",
      "Prefiero ejemplos cortos.",
    ].join("\n");

    expect(contents(text)).toEqual(["Me llamo Ana", "Prefiero ejemplos cortos."]);
  });

  it("quita también un bloque de código que nunca se cierra", () => {
    const text = "Soy desarrolladora. ```python\nmy_project = 'startup'\nprint(my_project)";

    // Queda como última frase, que conserva su punto final (comportamiento conocido).
    expect(contents(text)).toEqual(["Soy desarrolladora."]);
  });

  it(`descarta "frases" de más de ${MAX_SENTENCE_LENGTH} caracteres (texto pegado)`, () => {
    const pasted = `Este proyecto ${"incluye muchos detalles técnicos ".repeat(12)}`;
    expect(pasted.length).toBeGreaterThan(MAX_SENTENCE_LENGTH);

    expect(contents(`${pasted}. Me llamo Ana.`)).toEqual(["Me llamo Ana."]);
  });

  it("descarta frases que parecen código", () => {
    const text = [
      "import React from 'react'",
      "Quiero aprender React",
      "<div className=\"project\">Mi proyecto</div>",
      "npm install next",
    ].join(". ");

    expect(contents(text)).toEqual(["Quiero aprender React"]);
  });

  it("no descarta frases normales que mencionan palabras de programación", () => {
    expect(contents("I take a class about startups. I want to return to university.")).toEqual([
      "I take a class about startups",
      "I want to return to university.",
    ]);
  });
});

describe("looksLikeCode", () => {
  it("reconoce código", () => {
    for (const line of [
      "const x = 1",
      "function hello() {",
      "items.map((item) => item.id)",
      "SELECT * FROM users",
      "git commit -m 'fix'",
      "return result;",
      "<p>Hola</p>",
      "export default App",
    ]) {
      expect(looksLikeCode(line), line).toBe(true);
    }
  });

  it("no confunde frases normales con código", () => {
    for (const line of [
      "Me llamo Atom",
      "I prefer detailed answers",
      "Estoy construyendo un proyecto con React y Next.js",
      "My class starts at 8",
      "Quiero que me expliques: paso a paso",
    ]) {
      expect(looksLikeCode(line), line).toBe(false);
    }
  });
});

describe("cadena de filtros: cuenta cuánto descarta cada uno", () => {
  it("anota el motivo de cada frase descartada", () => {
    const pasted = `Este proyecto ${"incluye muchos detalles técnicos ".repeat(12)}`;
    const text = [
      "Me llamo Ana.",
      "```js\nconst a = 1;\n```",
      `${pasted}.`,
      "import React from 'react'.",
      "Prefiero ejemplos.",
    ].join(" ");

    const { candidates, discarded } = extractMemories({ text });

    expect(candidates.map((c) => c.content)).toEqual(["Me llamo Ana", "Prefiero ejemplos."]);
    expect(discarded).toEqual({ code_block: 1, too_long: 1, code: 1 });
  });

  it("sin ruido, todos los contadores quedan en cero", () => {
    expect(extractMemories({ text: "Me llamo Ana. Prefiero ejemplos." }).discarded).toEqual({
      code_block: 0,
      too_long: 0,
      code: 0,
    });
  });
});
