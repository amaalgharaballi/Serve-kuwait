// Test-process preloader only. Never imported by the application.
if (typeof process.send !== "function") throw new Error("Mock delivery requires a test-owned IPC child process.");
let failNext = "";
process.on("message", message => { if (message?.type === "fail-next") failNext = message.method; });
globalThis.fetch = async (url, options = {}) => {
  const body = JSON.parse(options.body || "{}");
  let delivery;
  if (url === "https://api.resend.com/emails") {
    const authorizationKind = options.headers?.authorization === "Bearer mock-lowercase-key" ? "lowercase" :
      options.headers?.authorization === "Bearer mock-api-key" ? "uppercase" : "";
    if (!authorizationKind) throw new Error("Unexpected delivery authorization in mock test");
    delivery = { method: "email", authorizationKind, recipient: body.to?.[0], code: body.text?.match(/\d{6}/)?.[0], subject: body.subject, text: body.text };
  } else if (/^https:\/\/graph\.facebook\.com\/v\d+\.\d+\/[^/]+\/messages$/.test(url)) {
    delivery = { method: "phone", recipient: body.to, code: body.template?.components?.[0]?.parameters?.[0]?.text,
      template: body.template, messageType: body.type };
  } else throw new Error("Unexpected outbound request in delivery test");
  process.send({ type: "delivery", ...delivery });
  const failed = failNext === delivery.method;
  failNext = "";
  return new Response(JSON.stringify(failed ? { error: "mocked_failure" } : { id: "mocked-message" }), { status: failed ? 503 : 200, headers: { "content-type": "application/json" } });
};
