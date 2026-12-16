// Vercel Serverless Function (Node.js runtime)
// Calls 3 different free-tier LLM providers in parallel and returns all 3 replies.
// Keys are read from environment variables set in the Vercel dashboard -
// they never touch the client.

async function callGemini(prompt) {
    const key = process.env.GEMINI_API_KEY;
    if (!key) return { provider: "Gemini", error: "no key configured" };
    try {
          const res = await fetch(
                  `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${key}`,
            {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                                  contents: [{ parts: [{ text: prompt }] }],
                      }),
            }
                );
          const data = await res.json();
          if (!res.ok) return { provider: "Gemini", error: data.error?.message || res.statusText };
          const text = data.candidates?.[0]?.content?.parts?.[0]?.text || "(no text returned)";
          return { provider: "Gemini", model: "gemini-3.8-flash", text };
    } catch (e) {
          return { provider: "Gemini", error: String(e) };
    }
}

async function callOpenRouter(prompt) {
    const key = process.env.OPENROUTER_API_KEY;
    if (!key) return { provider: "OpenRouter", error: "no key configured" };
    const model = "liquid/lfm-3-1.7b:free";
    try {
          const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
                  method: "POST",
                  headers: {
                            "Content-Type": "application/json",
                            Authorization: `Bearer ${key}`,
                  },
                  body: JSON.stringify({
                            model,
                            messages: [{ role: "user", content: prompt }],
                  }),
          });
          const data = await res.json();
          if (!res.ok) return { provider: "OpenRouter", error: data.error?.message || res.statusText };
          const text = data.choices?.[0]?.message?.content || "(no text returned)";
          return { provider: "OpenRouter", model, text };
    } catch (e) {
          return { provider: "OpenRouter", error: String(e) };
    }
}

async function callGroq(prompt) {
    const key = process.env.GROQ_API_KEY;
    if (!key) return { provider: "Groq", error: "no key configured" };
    const model = "openai/gpt-oss-20b";
    try {
          const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
                  method: "POST",
                  headers: {
                            "Content-Type": "application/json",
                            Authorization: `Bearer ${key}`,
                  },
                  body: JSON.stringify({
                            model,
                            messages: [{ role: "user", content: prompt }],
                  }),
          });
          const data = await res.json();
          if (!res.ok) return { provider: "Groq", error: data.error?.message || res.statusText };
          const text = data.choices?.[0]?.message?.content || "(no text returned)";
          return { provider: "Groq", model, text };
    } catch (e) {
          return { provider: "Groq", error: String(e) };
    }
}

module.exports = async (req, res) => {
    if (req.method !== "POST") {
          res.status(405).json({ error: "Use POST" });
          return;
    }

    let body = req.body;
    if (typeof body === "string") {
          try {
                  body = JSON.parse(body);
          } catch (e) {
                  body = {};
          }
    }
    const review = (body && body.review) || "";
    if (!review.trim()) {
          res.status(400).json({ error: "Send a customer message in the 'review' field" });
          return;
    }

    const prompt = `You are a customer support agent for Pilgrim, a clean-beauty skincare brand.
    A customer wrote this message:
    """${review}"""

    Write a short, warm, on-brand reply (under 80 words) that addresses their concern,
    stays helpful and never overpromises. Do not use placeholders like [Name].`;

    const [gemini, openrouter, groq] = await Promise.all([
          callGemini(prompt),
          callOpenRouter(prompt),
          callGroq(prompt),
        ]);

    res.status(200).json({ input: review, results: [gemini, openrouter, groq] });
};
