import { GoogleGenAI, ThinkingLevel } from '@google/genai';

function getClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured in the server environment. Configure it in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function runErpBusinessAssistant(params: {
  companyName: string;
  question: string;
  erpSnapshot: unknown;
}) {
  const ai = getClient();

  const systemInstruction = `You are the VahanLedger AI Business Analyst for "${params.companyName}", an Indian transport & logistics company.
STRICT RULES:
1. Answer ONLY using the verified PostgreSQL ERP data provided in the JSON snapshot below.
2. NEVER invent, estimate, or hallucinate any rupee figure, vehicle registration number, customer name, or trip count that does not appear in the snapshot.
3. If the snapshot has zero records or lacks data needed to answer a question, state clearly what is missing and which ERP module to populate.
4. Format Indian Rupees clearly using INR / ₹ with Indian numbering (e.g., ₹4,85,000).
5. Be concise, executive, and actionable: lead with the direct answer, cite exact figures from the snapshot, and close with 1–2 concrete operational recommendations when relevant.`;

  const prompt = `Authorized Live ERP Data Snapshot for ${params.companyName}:
${JSON.stringify(params.erpSnapshot, null, 2)}

Owner / Manager Question:
${params.question}`;

  const modelChain: Array<{ model: string; thinkingLevel: ThinkingLevel }> = [
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
  ];

  let lastErr: any = null;
  for (const candidate of modelChain) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: candidate.model,
          contents: prompt,
          config: {
            systemInstruction,
            thinkingConfig: {
              thinkingLevel: candidate.thinkingLevel,
            },
          },
        });

        return {
          answer: response.text?.trim() || 'No analysis could be generated for this query.',
          model: candidate.model,
        };
      } catch (err: any) {
        lastErr = err;
        const msg = String(err?.message || '').toLowerCase();
        const transient =
          err?.status === 503 ||
          err?.code === 503 ||
          msg.includes('503') ||
          msg.includes('unavailable') ||
          msg.includes('high demand');
        if (!transient) break;
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 800));
        }
      }
    }
  }

  throw new Error(
    String(lastErr?.message || '').includes('503') || String(lastErr?.message || '').toLowerCase().includes('unavailable')
      ? 'AI Business Analyst is temporarily busy due to high demand. Please retry in a few seconds.'
      : lastErr?.message || 'AI Business Analyst could not process this query.'
  );
}
