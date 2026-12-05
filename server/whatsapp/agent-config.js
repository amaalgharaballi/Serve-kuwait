export function agentConfig(env = process.env) {
  const mode = env.WHATSAPP_AGENT_MODE || "shadow";
  const cap = env.WHATSAPP_AGENT_DAILY_CAP ?? "200";
  return Object.freeze({
    mode: ["off","shadow","live"].includes(mode) ? mode : "off",
    apiKey: env.ANTHROPIC_API_KEY || "",
    model: "claude-sonnet-5-5",
    dailyCap: /^\d{1,7}$/.test(String(cap)) ? Number(cap) : 0
  });
}
