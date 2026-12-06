// lib/paic/importChatGPTExport.ts

import type { Conversation, ConversationMessage } from "@/lib/paic/conversation";

// Lee el archivo conversations.json de la exportación de datos de ChatGPT
// (Settings → Data controls → Export data) y lo convierte en Conversation[].
//
// Formato verificado con un export real (diciembre de 2026). OpenAI no publica
// una especificación, así que puede cambiar: todo se lee con cuidado.
//
//   [
//     {
//       "id" / "conversation_id": "…",
//       "title": "…",
//       "create_time": 1732700000.123,        ← segundos Unix (con decimales)
//       "update_time": 1732700300.456,
//       "default_model_slug": "gpt-4o",
//       "current_node": "<id del último nodo visible>",
//       "is_do_not_remember": false | true | null,   ← "no recordar" → no se importa
//       "mapping": {
//         "<nodo>": {
//           "id": "<nodo>",
//           "parent": "<nodo padre>" | null,      ← exports antiguos traían también "children"
//           "message": {
//             "id": "…",
//             "author": { "role": "user" | "assistant" | "system" | "tool" },
//             "create_time": 1732700001.5 | null,
//             "content": { "content_type": "text" | "multimodal_text", "parts": ["…"] },
//                         // también "thoughts" y "reasoning_recap" (razonamiento
//                         // interno del asistente): se saltan
//             "metadata": { "is_visually_hidden_from_conversation": true? }
//           } | null
//         }
//       }
//     }
//   ]
//
// En exports grandes, conversations.json llega dividido en varios archivos: ver
// chatGPTConversationFiles e importChatGPTExportShards más abajo.
//
// Cada conversación es un ÁRBOL: si editas un mensaje o regeneras una respuesta,
// la versión anterior queda como otra rama. La conversación que ves en ChatGPT es
// el camino desde `current_node` hasta la raíz. Solo se importa ese camino.
//
// El archivo es entrada no confiable: nada se da por supuesto. Lo que no se
// entiende se salta y se informa en `warnings`.

export const CHATGPT_PROVIDER = "chatgpt";

export interface ChatGPTImportStats {
  conversations: number;
  userMessages: number;
  assistantMessages: number;
  // Mensajes del camino visible que no se importaron (ocultos, de herramientas,
  // sin texto, como imágenes o archivos).
  skippedMessages: number;
  // Conversaciones que la persona marcó en ChatGPT como "no recordar"
  // (is_do_not_remember). No se importan: PAIC respeta esa decisión.
  doNotRememberConversations: number;
}

export interface ChatGPTImportResult {
  conversations: Conversation[];
  stats: ChatGPTImportStats;
  warnings: string[];
}

export function importChatGPTExport(input: string | unknown): ChatGPTImportResult {
  let parsed: unknown = input;
  if (typeof input === "string") {
    try {
      parsed = JSON.parse(input);
    } catch {
      throw new Error("Invalid JSON format...");
    }
  }

  if (!Array.isArray(parsed)) {
    throw new Error("Invalid ChatGPT export: conversations.json must contain an array of conversations.");
  }

  const conversations: Conversation[] = [];
  const warnings: string[] = [];
  const stats: ChatGPTImportStats = {
    conversations: 0,
    userMessages: 0,
    assistantMessages: 0,
    skippedMessages: 0,
    doNotRememberConversations: 0,
  };

  parsed.forEach((raw, index) => {
    const conversation = readConversation(raw, index, stats, warnings);
    if (conversation) {
      conversations.push(conversation);
      stats.conversations++;
    }
  });

  return { conversations, stats, warnings };
}

// --- Exports divididos en varios archivos ---
//
// export_manifest.json describe cada archivo lógico del export. En exportaciones
// grandes, conversations.json llega "sharded" (dividido) en varios archivos:
//
//   { "logical_files": { "conversations.json": { "sharded": true, "files": ["…", "…"] } } }

// Nombres de los archivos que forman conversations.json, según el manifiesto.
// Solo acepta nombres de archivo simples terminados en .json: quien los use va a
// leerlos del disco, así que nunca se devuelve una ruta ("../", "/etc/…").
// Si el manifiesto no existe o no se entiende: ["conversations.json"].
export function chatGPTConversationFiles(manifest: unknown): string[] {
  const logical = isRecord(manifest) && isRecord(manifest.logical_files)
    ? manifest.logical_files["conversations.json"]
    : undefined;
  const files = isRecord(logical) && Array.isArray(logical.files) ? logical.files : [];
  const safe = files.filter(
    (file): file is string => typeof file === "string" && /^[A-Za-z0-9_-][A-Za-z0-9._-]*\.json$/.test(file) && !file.includes("..")
  );
  return safe.length > 0 ? safe : ["conversations.json"];
}

// Importa todas las partes de un conversations.json dividido como si fueran un
// solo archivo. Si una conversación aparece en dos partes, se queda la primera y
// se avisa. Las repeticiones se quitan ANTES de importar, para que las
// estadísticas no cuenten dos veces la misma conversación.
export function importChatGPTExportShards(shards: (string | unknown)[]): ChatGPTImportResult {
  const merged: unknown[] = [];
  const duplicates: string[] = [];
  const seen = new Set<string>();

  shards.forEach((shard, index) => {
    let parsed: unknown = shard;
    if (typeof shard === "string") {
      try {
        parsed = JSON.parse(shard);
      } catch {
        throw new Error(`Invalid JSON format in part ${index + 1}...`);
      }
    }
    if (!Array.isArray(parsed)) {
      throw new Error(`Invalid ChatGPT export: part ${index + 1} must contain an array of conversations.`);
    }

    for (const raw of parsed) {
      const id = isRecord(raw) ? stringOr(raw.conversation_id) ?? stringOr(raw.id) : undefined;
      if (id && seen.has(id)) {
        duplicates.push(`Part ${index + 1}: conversation ${id} was already imported from another part; skipped.`);
        continue;
      }
      if (id) {
        seen.add(id);
      }
      merged.push(raw);
    }
  });

  const result = importChatGPTExport(merged);
  return { ...result, warnings: [...duplicates, ...result.warnings] };
}

function readConversation(
  raw: unknown,
  index: number,
  stats: ChatGPTImportStats,
  warnings: string[]
): Conversation | undefined {
  if (!isRecord(raw) || !isRecord(raw.mapping)) {
    warnings.push(`Conversation #${index + 1}: skipped, it has no message tree ("mapping").`);
    return undefined;
  }

  const id = stringOr(raw.conversation_id) ?? stringOr(raw.id);
  if (!id) {
    warnings.push(`Conversation #${index + 1}: skipped, it has no id.`);
    return undefined;
  }

  // La persona pidió a ChatGPT que no recordara esta conversación: no se importa
  // (ni se extraen memorias de ella). No es un error, así que solo se cuenta.
  if (raw.is_do_not_remember === true) {
    stats.doNotRememberConversations++;
    return undefined;
  }

  const createdAt = toISO(raw.create_time);
  if (!createdAt) {
    warnings.push(`Conversation ${id}: skipped, it has no valid create_time.`);
    return undefined;
  }
  const updatedAt = toISO(raw.update_time) ?? createdAt;

  const path = visiblePath(raw.mapping, stringOr(raw.current_node), id, warnings);
  const messages: ConversationMessage[] = [];

  for (const node of path) {
    const message = readMessage(node, createdAt);
    if (!message) {
      // Nodos sin mensaje (p. ej. la raíz del árbol) no cuentan como saltados.
      if (isRecord(node.message)) {
        stats.skippedMessages++;
      }
      continue;
    }
    messages.push(message);
    if (message.role === "user") stats.userMessages++;
    if (message.role === "assistant") stats.assistantMessages++;
  }

  const title = stringOr(raw.title);
  const model = stringOr(raw.default_model_slug);

  return {
    id,
    ...(title && { title }),
    provider: CHATGPT_PROVIDER,
    ...(model && { model }),
    createdAt,
    updatedAt,
    messages,
  };
}

// Camino visible: de current_node hacia la raíz siguiendo `parent`, y luego al revés.
// Si no hay current_node válido, se usa la última hoja de la primera rama.
function visiblePath(
  mapping: Record<string, unknown>,
  currentNode: string | undefined,
  conversationId: string,
  warnings: string[]
): Record<string, unknown>[] {
  let nodeId = currentNode && isRecord(mapping[currentNode]) ? currentNode : findLastLeaf(mapping);
  if (currentNode && nodeId !== currentNode) {
    warnings.push(`Conversation ${conversationId}: current_node not found, used the first branch instead.`);
  }

  const path: Record<string, unknown>[] = [];
  const visited = new Set<string>();

  while (nodeId && !visited.has(nodeId)) {
    visited.add(nodeId);
    const node = mapping[nodeId];
    if (!isRecord(node)) {
      break;
    }
    path.push(node);
    nodeId = stringOr(node.parent);
  }

  if (nodeId && visited.has(nodeId)) {
    warnings.push(`Conversation ${conversationId}: the message tree has a cycle; stopped reading at it.`);
  }

  return path.reverse();
}

// Desde la raíz, baja siempre por el primer hijo hasta una hoja.
// Los hijos se calculan a partir de `parent`: los exports actuales de ChatGPT ya
// no incluyen el campo `children` (verificado con un export real, dic. 2026).
function findLastLeaf(mapping: Record<string, unknown>): string | undefined {
  const children = childrenByParent(mapping);
  const root = Object.entries(mapping).find(([, node]) => isRecord(node) && !node.parent)?.[0];
  let nodeId = root;
  const visited = new Set<string>();

  while (nodeId && !visited.has(nodeId)) {
    visited.add(nodeId);
    const next = children.get(nodeId)?.[0];
    if (!next) {
      return nodeId;
    }
    nodeId = next;
  }
  return nodeId;
}

// id del padre → ids de sus hijos, en el orden en que aparecen en el archivo.
function childrenByParent(mapping: Record<string, unknown>): Map<string, string[]> {
  const index = new Map<string, string[]>();
  for (const [id, node] of Object.entries(mapping)) {
    const parent = isRecord(node) ? stringOr(node.parent) : undefined;
    if (parent) {
      index.set(parent, [...(index.get(parent) ?? []), id]);
    }
  }
  return index;
}

// Convierte un nodo en mensaje. Devuelve undefined si no es un mensaje de texto
// visible de user, assistant o system.
function readMessage(node: Record<string, unknown>, fallbackTime: string): ConversationMessage | undefined {
  const message = node.message;
  if (!isRecord(message)) {
    return undefined;
  }

  const role = isRecord(message.author) ? message.author.role : undefined;
  if (role !== "user" && role !== "assistant" && role !== "system") {
    // "tool" y otros roles internos no son parte de la conversación con la persona.
    return undefined;
  }

  if (isRecord(message.metadata) && message.metadata.is_visually_hidden_from_conversation === true) {
    return undefined;
  }

  const content = readText(message.content);
  if (!content) {
    return undefined;
  }

  const id = stringOr(message.id) ?? stringOr(node.id);
  if (!id) {
    return undefined;
  }

  return {
    id,
    role,
    content,
    timestamp: toISO(message.create_time) ?? fallbackTime,
  };
}

// Solo el texto: en "text" y "multimodal_text" las partes de texto son strings;
// las imágenes y archivos llegan como objetos y se ignoran.
function readText(content: unknown): string | undefined {
  if (!isRecord(content)) {
    return undefined;
  }
  if (content.content_type !== "text" && content.content_type !== "multimodal_text") {
    return undefined;
  }
  const parts = Array.isArray(content.parts) ? content.parts : [];
  const text = parts
    .filter((part): part is string => typeof part === "string")
    .join("\n")
    .trim();
  return text || undefined;
}

// --- utilidades ---

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stringOr(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

// Segundos Unix (con decimales) → ISO 8601.
function toISO(seconds: unknown): string | undefined {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) {
    return undefined;
  }
  return new Date(Math.round(seconds * 1000)).toISOString();
}
