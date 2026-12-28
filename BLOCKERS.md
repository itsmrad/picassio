# Blockers

What only the owner can clear. The app works without each of these, minus the part named.

| Blocker | What it stops | What clears it |
|---|---|---|
| The fal account has no balance | Pictures and video were never made with the real provider, only against a stand-in | Add about $2, then run `npm run test:live -- -t fal` in the project folder (stops at $2) |
| ElevenLabs music needs a paid plan | Music made to order. Voices and sound effects work | Upgrade the plan, or use the bundled music |
| No Gemini or OpenAI key yet | Their models are built from documentation and never called | Add a key on the server or under Settings > Your keys |
| Some video sites refuse servers | Importing by link from those sites. Uploading the file works | Run the app from a home or office connection, or upload |
| No sandbox account | Running code a model wrote | An account and key, after the design is approved |
| No domain, email sender, or host chosen | A public launch, and forgotten-password emails | The owner picks them; nothing is deployed without approval |
| Two decisions about accounts and terms | Asking for a confirmed email before the first sign-in (#118). Letting people use their own Claude Code or Codex from inside the app (#102, off by default): check that the terms of both allow it | The owner decides |
| No stock library accounts | Pexels and Pixabay search; Openverse allows 10 searches a day for the whole server without an account | Free keys from Pexels and Pixabay, and a free Openverse account |
