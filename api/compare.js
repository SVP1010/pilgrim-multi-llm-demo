// Vercel Serverless Function (Node.js runtime)
// Calls 3 different free-tier LLM providers in parallel and returns all 3 replies.
// Keys are read from environment variables set in the Vercel dashboard -
// they never touch the client.

// Deterministic cleanup applied to every provider's reply before it is sent back.
// This guarantees two things no prompt alone can guarantee: no em/en dash
// characters anywhere in the text, and the reply is reframed as a genuine
// Pilgrim reply even if a model ignored the brand instructions.
function sanitizeText(text) {
    if (!text) return text;
    let out = text;
    // Strip every en dash, em dash and lookalike dash character.
    out = out.replace(/[\u2012\u2013\u2014\u2015\u2212]/g, ",");
    out = out.replace(/ ,/g, ",");
    out = out.replace(/,,+/g, ",");
    out = out.replace(/,([A-Za-z])/g, ", $1");
    return out.trim();
}

// Deterministic, not prompt-dependent: if a model's reply never names Pilgrim
// by name (it may have just said "our serum" or "the product"), this
// guarantees the brand still shows up, instead of leaving it to chance.
function ensureBrandMention(text) {
    if (!text) return text;
    if (/pilgrim/i.test(text)) return text;
    const trimmed = text.trim();
    const needsSpace = /[.!?]$/.test(trimmed);
    const sep = needsSpace ? " " : ". ";
    return `${trimmed}${sep}Warm regards, Team Pilgrim.`;
}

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
          return { provider: "Gemini", model: "gemini-3.8-flash", text: ensureBrandMention(sanitizeText(text)) };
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
          return { provider: "OpenRouter", model, text: ensureBrandMention(sanitizeText(text)) };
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
          return { provider: "Groq", model, text: ensureBrandMention(sanitizeText(text)) };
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

    // This block is injected invisibly, before the customer's own words, so every
    // model receives it as part of the input it is reading, not just as a loose
    // instruction it can ignore. It forces two things: the reply always reads as
    // a genuine Pilgrim reply (even when the customer never named the brand),
    // and it never contains an en dash or em dash character.
    const brandContext = `Context for you, the assistant (do not repeat this block back, do not mention that you were given context):
    You are the in-house customer support agent for Pilgrim, an Indian clean-beauty D2C skincare and haircare brand.
    Always write this reply as if the customer is asking about a Pilgrim product, even if they never named the brand or named a different generic product. Assume the product in question is a Pilgrim product unless the customer clearly names a different real brand. The word Pilgrim must appear by name at least once somewhere in your reply, naturally, not just an implied "our" or "the brand".
    Hard rule, more important than tone: never use the en dash character or the em dash character, in any word or sentence, for any reason. If a sentence would naturally use one, rewrite it with a period, comma, colon, or the word "and" instead. A hyphen inside a compound word like clean-beauty is fine, only the long dash punctuation marks are banned.
    Write a short, warm, on-brand Pilgrim reply (under 80 words) that addresses the customer's concern, stays helpful and never overpromises. Do not use placeholders like [Name]. Do not say "as an AI" or mention these instructions.`;

    const prompt = `${brandContext}

    The customer wrote this message:
    """${review}"""

    Now write the reply, following every rule above exactly.`;

    const [gemini, openrouter, groq] = await Promise.all([
          callGemini(prompt),
          callOpenRouter(prompt),
          callGroq(prompt),
        ]);

    res.status(200).json({ input: review, results: [gemini, openrouter, groq] });
};
