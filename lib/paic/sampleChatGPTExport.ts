// lib/paic/sampleChatGPTExport.ts
//
// Export de ChatGPT INVENTADO (persona ficticia "Sofía") con el mismo formato
// que el conversations.json real. Sirve para probar la pantalla de revisión sin
// usar datos de nadie, y en los tests.
//
// Incluye a propósito: mensajes en español e inglés, respuestas del asistente
// (no deben generar memorias), un bloque de código (se ignora) y una
// conversación marcada como "no recordar" (no se importa).

const BASE = 1795773600; // 2026-11-27T10:00:00Z en segundos Unix

type Turn = ["user" | "assistant", string];

function conversation(id: string, title: string, startOffset: number, turns: Turn[], extra: Record<string, unknown> = {}) {
  const mapping: Record<string, unknown> = {
    [`${id}-root`]: { id: `${id}-root`, parent: null, message: null },
  };
  let parent = `${id}-root`;

  turns.forEach(([role, text], index) => {
    const nodeId = `${id}-n${index + 1}`;
    mapping[nodeId] = {
      id: nodeId,
      parent,
      message: {
        id: `${id}-m${index + 1}`,
        author: { role, name: null, metadata: {} },
        create_time: BASE + startOffset + index * 60,
        content: { content_type: "text", parts: [text] },
        metadata: {},
      },
    };
    parent = nodeId;
  });

  return {
    title,
    create_time: BASE + startOffset,
    update_time: BASE + startOffset + turns.length * 60,
    default_model_slug: "gpt-4o",
    conversation_id: id,
    id,
    current_node: parent,
    is_do_not_remember: false,
    mapping,
    ...extra,
  };
}

export function createSampleChatGPTExport(): unknown[] {
  return [
    conversation("sample-app", "Plan de mi app", 0, [
      ["user", "Hola. Me llamo Sofía y soy diseñadora."],
      ["assistant", "¡Mucho gusto, Sofía! Soy tu asistente. ¿En qué estás trabajando?"],
      ["user", "Estoy construyendo una app para aprender idiomas. Prefiero respuestas cortas y con ejemplos."],
      ["assistant", "Perfecto. Te daré respuestas breves con ejemplos."],
      ["user", "Mira mi código:\n```js\nconst proyecto = \"quiero lanzar\";\n```\n¿Qué opinas?"],
      ["user", "Quiero lanzar la beta en marzo."],
    ]),
    conversation("sample-weekend", "Weekend plans", 86400, [
      ["user", "I prefer detailed answers. I want to learn to cook Italian food."],
      ["assistant", "Great choice! I am happy to help you plan."],
    ]),
    conversation("sample-private", "Conversación privada", 172800, [
      ["user", "Mi nombre es Secreto y esto no debe recordarse."],
    ], { is_do_not_remember: true }),
  ];
}
