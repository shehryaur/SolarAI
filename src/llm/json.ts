/** Pull the first JSON object out of model text (handles ```json fences and leading prose). */
export function parseJsonObject(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = (fenced ? fenced[1] : text).trim();
  try {
    return JSON.parse(body);
  } catch {
    const start = body.indexOf("{");
    if (start < 0) throw new Error("no JSON object in model output");
    let depth = 0;
    let inStr = false;
    for (let i = start; i < body.length; i++) {
      const c = body[i];
      if (inStr) {
        if (c === "\\") i++;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') inStr = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) return JSON.parse(body.slice(start, i + 1));
    }
    throw new Error("unterminated JSON object in model output");
  }
}
