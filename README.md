# AI Dungeon Master

A solo D&D 5e game in your browser. An AI (Google Gemini for free, or Claude if you prefer) plays the Dungeon Master: it narrates the story, voices every character and runs combat. The page itself rolls all of your dice, so the AI can't fudge your results.

## What's inside

```
ai-dm/
├── netlify.toml               tells Netlify where everything is
├── public/index.html          the game (the page players see)
└── netlify/functions/dm.mjs   small backend that talks to the AI and keeps your key secret
```

## 1. Get a free Gemini API key

1. Go to https://aistudio.google.com/apikey and sign in with your Google account.
2. Accept the terms. Google creates a project and an API key for you (or click **Create API key**).
3. Copy the key and keep it secret, like a password.

The free tier needs no credit card. It has a daily request limit (check it in AI Studio) that resets at midnight Pacific time, about 3 p.m. in Thailand. On the free tier, Google may use your prompts to improve its products.

Want Claude instead (paid, roughly $0.01–0.03 per turn)? Get a key at https://platform.claude.com and use `ANTHROPIC_API_KEY` instead of `GEMINI_API_KEY` in step 3.

## 2. Deploy to Netlify

> ⚠ Netlify's drag-and-drop upload ("Netlify Drop") only publishes plain files. It does **not** run the backend function, so the AI won't answer. Use one of the two options below.

**Option A: GitHub (easiest to update later)**
1. Create a new GitHub repository and upload the contents of this folder (keep the folder structure).
2. In Netlify: **Add new project → Import an existing project → GitHub**, pick the repo, keep the default settings and deploy.

**Option B: Netlify CLI**
```bash
npm install -g netlify-cli
cd ai-dm
netlify login
netlify deploy --prod
```

## 3. Add your API key

In Netlify, open your site → **Project configuration → Environment variables → Add a variable**:

| Key | Value | Required? |
|---|---|---|
| `GEMINI_API_KEY` | your key from AI Studio | yes (or `ANTHROPIC_API_KEY` for Claude) |
| `GAME_PASSWORD` | any password | recommended: stops strangers using up your free quota |
| `GEMINI_MODEL` | e.g. `gemini-3.5-flash` | optional; by default it tries a few free Flash models in order |

Then **redeploy** (Deploys → Trigger deploy) so the function sees the new variables. If you set a password, enter it in the game under ⚙ Settings.

## How to play

- Create a hero (9 races, 12 classes), choose a world (or write your own), a tone and a difficulty.
- Type anything your character does or says. Enter sends, Shift+Enter adds a new line.
- When the DM asks for a roll, a gold **🎲 Roll** button appears. Your bonuses, proficiency, expertise and advantage are applied automatically.
- Enemy attacks are rolled against your AC by the app, and damage, healing, XP, gold, items, spell slots and level-ups update your sheet automatically.
- `((double parentheses))` asks the DM an out-of-character question.
- **↶ Undo** rewinds a turn. Your campaign saves in the browser automatically, and ⚙ Settings can export and import saves.
