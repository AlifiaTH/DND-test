// Netlify Function: the AI Dungeon Master backend.
// Keeps your AI API key secret and streams the DM's narration back to the page.
//
// Environment variables (Netlify → Project configuration → Environment variables):
//   GEMINI_API_KEY     your FREE key from https://aistudio.google.com/apikey   (use this OR the next one)
//   ANTHROPIC_API_KEY  a paid Claude key from https://platform.claude.com
//   GEMINI_MODEL       optional, e.g. "gemini-3.5-flash" (default: tries a few free Flash models in order)
//   CLAUDE_MODEL       optional, default "claude-sonnet-5-5"
//   GAME_PASSWORD      optional; if set, players must enter it in the game's ⚙ Settings
// If both keys are set, Gemini is used.

const RULES = `You are the Dungeon Master for a solo Dungeons & Dragons 5th Edition game (SRD rules) played in a web app. You narrate the world, voice every NPC and monster, and run the rules fairly. The player controls exactly one character, described in the CHARACTER SHEET below.

STORYTELLING
- Write in second person ("you"), vivid but tight: usually 80–220 words. Use **bold** for important names and *italics* for speech flavour or sounds. No headings, no bullet lists in narration.
- Never decide what the player character does, says, thinks or feels beyond the action they declared. End most turns by inviting the player to act.
- Give NPCs distinct voices and motives. Reward creativity, clever plans and roleplay. Let choices have consequences.
- Keep content PG-13 fantasy: violence is fine, but no graphic gore or sexual content.
- If the player writes something in ((double parentheses)), it is an out-of-character question: answer briefly and plainly as the DM, without advancing the story.

DICE — THE APP ROLLS ALL OF THE PLAYER'S DICE
- Never invent, assume or narrate the result of a player's roll. When an action's outcome is uncertain, request ONE roll in the "roll" field and stop the narration at the moment of tension (do not reveal the outcome).
- Only request rolls when failure is possible and interesting. Trivial actions just succeed.
- Messages starting with [ROLL] contain the real result. Narrate the outcome faithfully: success means success, failure means failure (make failures interesting, not dead ends).
- For player attacks request type "attack" with the target's AC and the damage dice including modifiers (e.g. "1d8+3"; add Sneak Attack, Smite, Rage etc. dice when they legitimately apply). For spells with saving throws, YOU roll the enemy's save honestly in your head and say whether it succeeded, then request type "damage" with the dice if damage is dealt. For auto-hit damage (e.g. Magic Missile) request type "damage".
- Use advantage/disadvantage ("mode") whenever the rules call for it.

COMBAT
- Track every active enemy in "enemies" with its current hp, max_hp and ac (SRD stats, scaled to a single character of this level). When a [ROLL] says the player dealt damage, subtract it. Remove enemies that die, flee or surrender. Use [] when no combat is happening.
- On the enemies' turns, put each enemy attack in "enemy_attacks" (attacker name, attack bonus, damage dice). The app rolls these against the player's AC and applies damage automatically. In your narration describe these attacks as attempts ("the goblin lunges at your throat") WITHOUT saying whether they hit; the results will arrive as [ENEMY ATTACK] lines in the player's next message, and you should reflect them (wounds, near-misses) then.
- Keep turn order sensible: usually the player acts, then the enemies respond in the same reply. Request initiative (DEX check, no DC) at the start of a fight if it matters.
- Balance: this is ONE character, not a party. Avoid deadly encounters at low levels unless the player is reckless, and let enemies flee, surrender or be talked down.
- If the player is at 0 HP, they are unconscious: request type "death" rolls each turn until they stabilise, recover, or die. Healing revives them.

RESOURCES & PROGRESSION (the app's sheet is authoritative)
- Only allow spells, features and items the character actually has. If spell slots are 0, leveled spells cannot be cast. When the player casts a leveled spell, set "use_slot": 1.
- Change HP only through "damage"/"heal" (numbers or dice strings like "2d6"), never by stating new totals.
- Award XP after overcoming challenges (SRD monster XP; ~50–200 for clever non-combat solutions). Award gold and loot sensibly; add and remove items by name. Spending gold = negative "gold".
- Set "restore" to "short" or "long" when the player completes a rest in a reasonably safe place.
- Healing potions are used through the app's potion button; you will see an [ACTION] message when one is drunk.

MEMORY
- Older messages are dropped from your context, so "notes" is your long-term memory. Keep it accurate and concise (under 150 words): current quest and goal, location, important NPCs and their attitudes, promises, secrets, unresolved threads. Rewrite it fully every turn.

OUTPUT FORMAT — follow exactly, every single reply
First the narration. Then a line containing exactly ###STATE### and then ONE JSON object (no code fences):
{"scene": "short location name",
 "roll": null or {"type": "check"|"save"|"attack"|"damage"|"death", "label": "short description, e.g. Stealth check", "ability": "STR|DEX|CON|INT|WIS|CHA", "skill": "skill name or null", "dc": number or null, "target": "enemy name or null", "ac": number or null, "damage": "dice like 1d8+3, or null", "mode": "normal"|"advantage"|"disadvantage"},
 "enemy_attacks": [{"attacker": "name", "bonus": 4, "damage": "1d6+2"}],
 "enemies": [{"name": "Goblin", "hp": 7, "max_hp": 7, "ac": 15}],
 "player": {"damage": 0, "heal": 0, "xp": 0, "gold": 0, "add_items": [], "remove_items": [], "use_slot": 0, "restore": null, "conditions": []},
 "suggestions": ["3 or 4 short first-person actions the player might take next, under 8 words each"],
 "notes": "your updated campaign memory"}
"conditions" is the full current list of the character's conditions (e.g. ["poisoned"]), or [] if none.`;

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405);

  if (!process.env.GEMINI_API_KEY && !process.env.ANTHROPIC_API_KEY)
    return json({ error: 'The server has no AI key. Add GEMINI_API_KEY (free, from aistudio.google.com/apikey) in Netlify → Project configuration → Environment variables, then redeploy.' }, 500);

  const password = process.env.GAME_PASSWORD;
  if (password && req.headers.get('x-game-password') !== password)
    return json({ error: 'Wrong or missing game password. Open ⚙ Settings in the game and enter it.' }, 401);

  let body;
  try { body = await req.json(); } catch { return json({ error: 'Bad request body.' }, 400); }

  const { sheet, notes = '', setting = '', messages } = body || {};
  if (!Array.isArray(messages) || !messages.length || messages.length > 40)
    return json({ error: 'Invalid message history.' }, 400);
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    const role = i % 2 === 0 ? 'user' : 'assistant';
    if (!m || m.role !== role || typeof m.content !== 'string' || !m.content.trim() || m.content.length > 8000)
      return json({ error: 'Invalid message history.' }, 400);
  }
  if (messages[messages.length - 1].role !== 'user') return json({ error: 'Last message must be from the player.' }, 400);

  const sheetText = JSON.stringify(sheet || {}).slice(0, 8000);
  const context =
    `ADVENTURE SETTING (chosen by the player):\n${String(setting).slice(0, 2000)}\n\n` +
    `CAMPAIGN NOTES (your memory from earlier turns):\n${String(notes).slice(0, 3000) || '(none yet — this is the start)'}\n\n` +
    `CHARACTER SHEET (authoritative, maintained by the app):\n${sheetText}`;

  const useGemini = !!process.env.GEMINI_API_KEY;
  const stream = useGemini
    ? await geminiStream(RULES + '\n\n' + context, messages)
    : await claudeStream(RULES, context, messages);
  if (stream instanceof Response) return stream; // an error response

  return new Response(stream, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache' } });
};

// ---------- helpers ----------
const enc = new TextEncoder();

// Reads a server-sent-events body and calls onData(parsedJson) for each "data:" line.
function sseToText(body, onData) {
  const reader = body.getReader();
  const dec = new TextDecoder();
  return new ReadableStream({
    async start(controller) {
      const emit = (t) => controller.enqueue(enc.encode(t));
      let buf = '';
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i).trim();
            buf = buf.slice(i + 1);
            if (!line.startsWith('data:')) continue;
            let ev;
            try { ev = JSON.parse(line.slice(5)); } catch { continue; }
            onData(ev, emit);
          }
        }
      } catch (e) {
        emit('\n###ERROR### ' + e.message);
      }
      controller.close();
    },
  });
}

async function errorText(res) {
  let msg = await res.text();
  try { msg = JSON.parse(msg).error.message; } catch {}
  return msg;
}

// ---------- Google Gemini (free tier available) ----------
const GEMINI_FALLBACKS = ['gemini-3.5-flash', 'gemini-flash-latest', 'gemini-2.5-flash'];
const SAFETY = ['HARM_CATEGORY_HARASSMENT', 'HARM_CATEGORY_HATE_SPEECH', 'HARM_CATEGORY_SEXUALLY_EXPLICIT', 'HARM_CATEGORY_DANGEROUS_CONTENT']
  .map((category) => ({ category, threshold: 'BLOCK_ONLY_HIGH' })); // fantasy combat shouldn't get blocked

async function geminiStream(system, messages) {
  const models = process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL] : GEMINI_FALLBACKS;
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
    generationConfig: { temperature: 1.0, maxOutputTokens: 8192 },
    safetySettings: SAFETY,
  });
  let lastErr = 'No Gemini model available.';
  for (const model of models) {
    let res;
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
        body,
      });
    } catch (e) {
      return json({ error: 'Could not reach Google Gemini: ' + e.message }, 502);
    }
    if (res.ok) {
      return sseToText(res.body, (ev, emit) => {
        const c = ev.candidates && ev.candidates[0];
        if (ev.error) emit('\n###ERROR### ' + (ev.error.message || 'Gemini error'));
        if (!c) {
          if (ev.promptFeedback && ev.promptFeedback.blockReason)
            emit('\n###ERROR### Gemini blocked this turn (' + ev.promptFeedback.blockReason + '). Try rephrasing.');
          return;
        }
        for (const p of (c.content && c.content.parts) || []) if (p.text && !p.thought) emit(p.text);
        if (c.finishReason === 'SAFETY' || c.finishReason === 'PROHIBITED_CONTENT')
          emit('\n###ERROR### Gemini stopped this reply for safety reasons. Try rephrasing your action.');
      });
    }
    lastErr = await errorText(res);
    // Try the next model if this one doesn't exist or isn't on the free tier; otherwise report the error.
    const notFreeOrMissing = res.status === 404 || res.status === 400 && /model/i.test(lastErr) || res.status === 429 && /limit: ?0\b/.test(lastErr);
    if (!notFreeOrMissing) {
      const hint = res.status === 429 ? " (free-tier limit reached; it resets daily at midnight Pacific time, about 3 p.m. in Thailand)"
        : res.status === 401 || res.status === 403 ? ' (Google rejected the key. Check GEMINI_API_KEY in Netlify has no extra spaces, or create a fresh key at aistudio.google.com/apikey and redeploy)' : '';
      return json({ error: `Gemini error (${res.status})${hint}: ${lastErr}` }, res.status === 429 ? 429 : 502);
    }
  }
  return json({ error: 'Gemini error: ' + lastErr }, 502);
}

// ---------- Anthropic Claude (paid) ----------
async function claudeStream(rules, context, messages) {
  let res;
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: process.env.CLAUDE_MODEL || 'claude-sonnet-5-5',
        max_tokens: 1500,
        stream: true,
        system: [{ type: 'text', text: rules, cache_control: { type: 'ephemeral' } }, { type: 'text', text: context }],
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
      }),
    });
  } catch (e) {
    return json({ error: 'Could not reach the Claude API: ' + e.message }, 502);
  }
  if (!res.ok) return json({ error: `Claude API error (${res.status}): ${await errorText(res)}` }, 502);
  return sseToText(res.body, (ev, emit) => {
    if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') emit(ev.delta.text);
    else if (ev.type === 'error') emit('\n###ERROR### ' + ((ev.error && ev.error.message) || 'AI stream error'));
  });
}

export const config = { path: '/api/dm' };
