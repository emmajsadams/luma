const stateCheck = (_output: string, context: { providerResponse?: { metadata?: { pass: boolean; problems: string[] } } }) => {
  const m = context.providerResponse?.metadata;
  return { pass: m?.pass ?? false, score: m?.pass ? 1 : 0, reason: m?.pass ? "Exactly the expected changes" : (m?.problems.join("\n") ?? "No result") };
};
export default stateCheck;
