export function agentConfig(env = process.env) {
  const mode = env.WHATSAPP_AGENT_MODE || "shadow";
  return Object.freeze({
    mode: ["off","shadow","live"].includes(mode) ? mode : "off",
    apiKey: env.ANTHROPIC_API_KEY || "",
    model: "claude-sonnet-5-5"
  });
}
