// lib/paic/extractMemories.ts

import type { CandidateCategory, MemoryCandidate } from "@/lib/paic/memoryCandidate";
import type { Conversation } from "@/lib/paic/conversation";

export interface ExtractedMemoryInput {
  text: string;
}

export interface ExtractedMemoryResult {
  candidates: MemoryCandidate[];
  // Cuántas frases quitó cada filtro de ruido antes de clasificar.
  discarded: DiscardCounts;
}

// Valor provisional cuando el texto no viene de una conversación real.
export const UNKNOWN_CONVERSATION_ID = "unknown-conversation";

interface CandidateSource {
  conversationId: string;
  messageId: string;
}

// Extrae candidatos de texto plano. No conoce roles ni mensajes reales,
// por eso la procedencia es provisional.
export function extractMemories(
  input: ExtractedMemoryInput
): ExtractedMemoryResult {
  const discarded = emptyDiscardCounts();
  const candidates = splitSentences(input.text, discarded).map((sentence, index) =>
    buildCandidate(sentence, `candidate-${index + 1}`, {
      conversationId: UNKNOWN_CONVERSATION_ID,
      messageId: `unknown-message-${index + 1}`,
    })
  );

  return { candidates, discarded };
}

// Extrae candidatos de una conversación con roles.
// Solo los mensajes del usuario generan memoria personal (documento maestro §12.4):
// el texto del asistente o del sistema no es un hecho sobre el usuario.
export function extractMemoriesFromConversation(
  conversation: Conversation
): ExtractedMemoryResult {
  const candidates: MemoryCandidate[] = [];
  const discarded = emptyDiscardCounts();

  for (const message of conversation.messages) {
    if (message.role !== "user") {
      continue;
    }

    for (const sentence of splitSentences(message.content, discarded)) {
      candidates.push(
        buildCandidate(sentence, `candidate-${candidates.length + 1}`, {
          conversationId: conversation.id,
          messageId: message.id,
        })
      );
    }
  }

  return { candidates, discarded };
}

// Una declaración personal ("Me llamo Ana", "Prefiero ejemplos") es corta.
// Lo que pasa de este largo es casi siempre texto pegado (un párrafo, un correo,
// un documento) y no una frase sobre la persona.
export const MAX_SENTENCE_LENGTH = 300;

// --- Cadena de filtros de ruido ---
//
// Una lista ordenada de filtros con nombre. Cada frase pasa por ellos en orden y
// el PRIMERO que coincide la descarta (los más baratos van primero). Así:
//   - cada descarte tiene un motivo que se puede mostrar ("parece código"),
//   - se cuenta cuánto quita cada filtro (para medir si un filtro sirve),
//   - añadir un filtro nuevo es añadir un elemento a la lista.
//
// Medido con un historial real de ChatGPT (30 conversaciones): los candidatos en
// revisión bajaron de 174 a 78. Se probó también cortar por saltos de línea y
// empeoró (227): cada texto pegado se volvía decenas de "frases".

// "code_block" no está en la cadena: los bloques ``` … ``` se quitan enteros
// antes de cortar en frases, y solo se cuentan.
export type NoiseFilterId = "code_block" | "too_long" | "code";
export type DiscardCounts = Record<NoiseFilterId, number>;

export interface NoiseFilter {
  id: Exclude<NoiseFilterId, "code_block">;
  test: (sentence: string) => boolean;
}

export const NOISE_FILTERS: readonly NoiseFilter[] = [
  { id: "too_long", test: (sentence) => sentence.length > MAX_SENTENCE_LENGTH },
  { id: "code", test: (sentence) => looksLikeCode(sentence) },
];

// Descripción legible de cada motivo de descarte.
export const NOISE_FILTER_LABELS: Record<NoiseFilterId, string> = {
  code_block: "Bloques de código (```)",
  too_long: `Frases de más de ${MAX_SENTENCE_LENGTH} caracteres (texto pegado)`,
  code: "Frases que parecen código",
};

export function emptyDiscardCounts(): DiscardCounts {
  return { code_block: 0, too_long: 0, code: 0 };
}

interface Sentence {
  text: string;
  // Terminaba en "?" (aunque el signo se pierda al cortar) o empieza como pregunta.
  isQuestion: boolean;
}

// Divide el texto en frases candidatas y quita el ruido, anotando en `discarded`
// qué filtro quitó cada frase.
function splitSentences(text: string, discarded: DiscardCounts): Sentence[] {
  const CODE_BLOCK = /```[\s\S]*?(?:```|$)/g;
  discarded.code_block += text.match(CODE_BLOCK)?.length ?? 0;

  // El paréntesis en la expresión conserva el signo que cerraba cada frase:
  // ["Hola", ".", "¿Trabajas en Google", "?", "Prefiero ejemplos."]
  const parts = text.replace(CODE_BLOCK, "\n").trim().split(/([.!?])\s+/);

  const sentences: Sentence[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const sentence = parts[i].trim();
    const closingMark = parts[i + 1];
    if (!sentence) {
      continue;
    }
    const filter = NOISE_FILTERS.find(({ test }) => test(sentence));
    if (filter) {
      discarded[filter.id]++;
      continue;
    }
    sentences.push({
      text: sentence,
      isQuestion: closingMark === "?" || sentence.endsWith("?") || startsLikeQuestion(sentence),
    });
  }
  return sentences;
}

// --- Preguntas y negaciones ---
//
// Fue el error más común al revisar un historial real (28 de 81 candidatos
// rechazados): "¿Trabajas en Google?" o "No soy desarrollador" contienen palabras
// de las reglas, pero no describen a la persona.

// Preguntas sin signo "?": "¿…", "Can you…", "Cómo hago…".
// En español solo cuentan los interrogativos CON acento ("Cuándo…?"), porque
// "Cuando termine el MVP…" es una afirmación.
function startsLikeQuestion(sentence: string): boolean {
  const lower = sentence.toLowerCase();
  return (
    lower.startsWith("¿") ||
    /^(do|does|did|can|could|would|will|should|are|is)\s+(you|i|we|it|this|that|there)\b/.test(lower) ||
    /^(qué|cómo|cuál|cuáles|dónde|cuándo|quién|quiénes|por qué|cuánto|cuánta|cuántos|cuántas|puedes|podrías|me puedes|me ayudas)(?=\s|$)/.test(lower)
  );
}

// "No soy…", "Ya no trabajo…", "Nunca…" / "I am not…", "I don't…", "never", "no longer".
// En inglés no cuenta un "No," suelto al inicio ("No, I am a developer").
function hasNegation(sentence: string, language: SentenceLanguage): boolean {
  const lower = sentence.toLowerCase();
  if (language === "es") {
    return /\b(no|nunca|jamas|tampoco)\b/.test(stripAccents(lower));
  }
  return /\b(not|never)\b|n't\b|\bno longer\b/.test(lower);
}

// Quejas sobre algo que falla: "no funciona", "no compila", "no entiendo",
// "it doesn't work", "this is not loading". Son la mayoría de las negaciones en un
// historial real (medido: 48 de 359) y nunca describen a la persona.
// Ojo: "I'm not working on that project" NO es queja (habla de la persona).
function isComplaint(sentence: string, language: SentenceLanguage): boolean {
  const lower = sentence.toLowerCase();
  if (language === "es") {
    return /\bno (me |te |se |le |lo |la )?(funciona|funcionan|compila|sirve|sirven|carga|cargan|sale|salen|aparece|aparecen|jala|corre|muestra|entiendo|entendi|se ve)\b/.test(
      stripAccents(lower)
    );
  }
  return (
    /\b(doesn't|does not|isn't|is not|won't|wont|didn't|did not|can't|cannot)\s+(work|load|compile|run|render|show|display|build|start)/.test(lower) ||
    /\b(it|this|that)('s| is)? not (working|loading|compiling|rendering|showing)\b/.test(lower) ||
    /\b(don't|do not) (understand|get it)\b/.test(lower)
  );
}

const QUESTION: Classification = {
  category: "other",
  confidence: 0.3,
  reason: "Question, not a statement about the user.",
};
// Negación sin tema reconocible, o queja: se descarta.
const NEGATION_CONFIDENCE = 0.5;
const NEGATION_REASON = "Negated statement: it may not describe the user.";
// Negación sobre la persona ("Ya no trabajo en Google", "No soy desarrollador"):
// es información valiosa (puede reemplazar una memoria vieja), así que va a
// revisión, con un motivo que pide leerla con cuidado.
const NEGATIVE_SELF_CONFIDENCE = 0.75;
const NEGATIVE_SELF_REASON = "Negative statement about the user: check its meaning before approving.";

// Señales claras de código: llaves, flechas =>, etiquetas HTML, un ";" al final
// de la línea o una palabra clave de programación al inicio.
// Ojo: no busca palabras como "class" o "return" en medio de una frase normal.
export function looksLikeCode(line: string): boolean {
  return (
    /[{}]|=>|;\s*$|<\/?[a-zA-Z][^>]*>/.test(line) ||
    /^\s*(import|export|const|let|var|function|def|class|return|if|for|while|SELECT|INSERT|UPDATE|npm|npx|git|cd|pip)\b/.test(line)
  );
}

function buildCandidate(
  sentence: Sentence,
  id: string,
  source: CandidateSource
): MemoryCandidate {
  const { category, confidence, reason } = classify(sentence);

  return {
    id,
    sourceConversationId: source.conversationId,
    sourceMessageId: source.messageId,
    content: sentence.text,
    category,
    confidence,
    reason,
    shouldPersist: confidence >= 0.70,
    status: "pending",
  };
}

interface Classification {
  category: CandidateCategory;
  confidence: number;
  reason: string;
}

// Cada frase se clasifica con las reglas de su idioma.
//  - Una pregunta nunca es una memoria.
//  - Negaciones:
//      · preferencias negativas ("No me gustan las respuestas largas") → sin cambios;
//      · quejas ("no funciona") o negaciones sin tema reconocible → descartadas;
//      · negaciones sobre la persona ("Ya no trabajo en Google") → a revisión,
//        con menos confianza y un motivo que pide leerlas con cuidado.
function classify(sentence: Sentence): Classification {
  if (sentence.isQuestion) {
    return QUESTION;
  }

  const language = detectLanguage(sentence.text);
  const base = language === "es" ? classifySpanish(sentence.text) : classifyEnglish(sentence.text);

  if (base.category === "preference" || !hasNegation(sentence.text, language)) {
    return base;
  }
  if (base.category === "other" || isComplaint(sentence.text, language)) {
    return { ...base, confidence: NEGATION_CONFIDENCE, reason: NEGATION_REASON };
  }
  return { ...base, confidence: NEGATIVE_SELF_CONFIDENCE, reason: NEGATIVE_SELF_REASON };
}

// Inglés: las reglas originales, sin cambios (las protegen los tests de §12.3).
function classifyEnglish(sentence: string): Classification {
  const category = detectCategory(sentence);
  return {
    category,
    confidence: detectConfidence(sentence),
    reason: generateReason(sentence, category),
  };
}

// --- Idioma de cada frase ---

export type SentenceLanguage = "en" | "es";

// Palabras muy frecuentes que casi solo aparecen en un idioma.
// ("me", "a" y "no" existen en los dos, por eso no están).
const SPANISH_WORDS = new Set([
  "el", "la", "los", "las", "de", "del", "que", "y", "en", "un", "una", "es",
  "soy", "estoy", "mi", "mis", "yo", "con", "para", "por", "se", "lo", "al",
  "como", "muy", "pero", "tengo", "quiero", "prefiero", "trabajo", "estudio",
  "llamo", "nombre", "hola", "vivo", "planeo", "gusta", "gustan", "meta",
]);
const ENGLISH_WORDS = new Set([
  "the", "an", "and", "of", "to", "in", "is", "i", "am", "i'm", "my", "with",
  "for", "on", "that", "it", "prefer", "want", "work", "study", "name",
  "building", "you", "are", "plan",
]);

// Heurística sencilla: cuenta palabras típicas de cada idioma. Las letras y
// signos propios del español (á, ñ, ¿, ¡…) suman a favor del español.
// Si hay empate, inglés: así las frases que ya funcionaban no cambian.
export function detectLanguage(sentence: string): SentenceLanguage {
  const lower = sentence.toLowerCase();
  const words = lower.split(/[^a-z'áéíóúüñ]+/).filter(Boolean);

  let spanish = /[áéíóúüñ¿¡]/.test(lower) ? 2 : 0;
  let english = 0;
  for (const word of words) {
    if (SPANISH_WORDS.has(word)) spanish++;
    if (ENGLISH_WORDS.has(word)) english++;
  }
  return spanish > english ? "es" : "en";
}

// --- Reglas en español ---
//
// Se comparan sin acentos y en minúsculas ("programación" → "programacion"),
// así da igual cómo esté escrita la frase. Se aplica la PRIMERA regla que
// coincide, así que el orden importa: "Planeo lanzar el MVP" es un proyecto
// antes que una meta.

const REASONS = {
  explicit: "Explicit statement made by the user.",
  project: "User explicitly describes an ongoing project.",
  preference: "User explicitly describes a preference.",
  goal: "User explicitly describes a goal or intention.",
  skill: "User explicitly describes a skill.",
};

interface Rule extends Classification {
  pattern: RegExp;
}

const SPANISH_RULES: Rule[] = [
  { category: "identity", confidence: 0.95, reason: REASONS.explicit, pattern: /\b(me llamo|mi nombre es)\b/ },
  {
    category: "project",
    confidence: 0.9,
    reason: REASONS.project,
    pattern: /\b(estoy (construyendo|creando|desarrollando|haciendo)|mi proyecto|proyecto|startup|emprendimiento|mvp)\b/,
  },
  { category: "preference", confidence: 0.85, reason: REASONS.preference, pattern: /\b(prefiero|me gustan?|me encantan?)\b/ },
  { category: "goal", confidence: 0.85, reason: REASONS.goal, pattern: /\b(quiero|planeo|pienso|voy a|mi (meta|objetivo|sueno))\b/ },
  {
    category: "identity",
    confidence: 0.9,
    reason: REASONS.explicit,
    pattern: /\b(soy|estudio|trabajo (como|en|de)|vivo en)\b/,
  },
  {
    category: "skill",
    confidence: 0.85,
    reason: REASONS.skill,
    pattern: /\b(programo|domino|se (programar|usar)|tengo experiencia (en|con))\b/,
  },
  {
    category: "skill",
    confidence: 0.6,
    reason: "Potential skill memory detected from the text.",
    pattern: /\b(typescript|javascript|react|next\.?js|python|programacion)\b/,
  },
];

function classifySpanish(sentence: string): Classification {
  const text = stripAccents(sentence.toLowerCase());
  const rule = SPANISH_RULES.find(({ pattern }) => pattern.test(text));
  if (rule) {
    return { category: rule.category, confidence: rule.confidence, reason: rule.reason };
  }
  return { category: "other", confidence: 0.6, reason: "Potential other memory detected from the text." };
}

// "programación" → "programacion", "sueño" → "sueno".
function stripAccents(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function detectCategory(
  sentence: string
): CandidateCategory {
  const lower = sentence.toLowerCase();

  if (
    lower.includes("building") ||
    lower.includes("project") ||
    lower.includes("startup") ||
    lower.includes("mvp")
  ) {
    return "project";
  }

  if (
    lower.includes("my name is") ||
    lower.includes("i am") ||
    lower.includes("i'm") ||
    lower.includes("study") ||
    lower.includes("work")
  ) {
    return "identity";
  }

  if (
    lower.includes("prefer") ||
    lower.includes("like responses") ||
    lower.includes("explain")
  ) {
    return "preference";
  }

  if (
    lower.includes("typescript") ||
    lower.includes("react") ||
    lower.includes("next.js") ||
    lower.includes("programming")
  ) {
    return "skill";
  }

  if (
    lower.includes("goal") ||
    lower.includes("want to") ||
    lower.includes("plan to")
  ) {
    return "goal";
  }

  return "other";
}

function detectConfidence(sentence: string): number {
  const lower = sentence.toLowerCase();

  if (
    lower.includes("my name is") ||
    lower.includes("i am") ||
    lower.includes("i'm")
  ) {
    return 0.95;
  }

  if (
    lower.includes("building") ||
    lower.includes("project") ||
    lower.includes("startup")
  ) {
    return 0.90;
  }

  if (
    lower.includes("prefer") ||
    lower.includes("want to") ||
    lower.includes("plan to")
  ) {
    return 0.85;
  }

  return 0.60;
}

function generateReason(
  sentence: string,
  category: CandidateCategory
): string {
  const lower = sentence.toLowerCase();

  if (
    lower.includes("my name is") ||
    lower.includes("i am") ||
    lower.includes("i'm")
  ) {
    return "Explicit statement made by the user.";
  }

  if (
    lower.includes("building") ||
    lower.includes("project") ||
    lower.includes("startup")
  ) {
    return "User explicitly describes an ongoing project.";
  }

  if (
    lower.includes("prefer")
  ) {
    return "User explicitly describes a preference.";
  }

  if (
    lower.includes("want to") ||
    lower.includes("plan to")
  ) {
    return "User explicitly describes a goal or intention.";
  }

  return `Potential ${category} memory detected from the text.`;
}