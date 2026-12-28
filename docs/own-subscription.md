# Let your own Claude Code or Codex answer in the chat

The chat can use a program you have installed and signed in to, with your own subscription, in place of
an AI provider key.

This is for **your own computer only**. It is off until you turn it on. Check first that your provider's
terms allow this use.

## Turn it on

1. Install Claude Code or Codex, and sign in.
2. Add `LOCAL_AGENTS=true` to `.env.local`. If the programs are not on your `PATH`, also set
   `CLAUDE_PATH` or `CODEX_PATH`.
3. Start with `npm run dev`. In the chat, choose the program in the list of models.

A program that is missing or signed out is grey, and the list says why. Edits and **Undo this turn**
work as usual. A finished answer says **on your subscription** instead of a price.

## Limits

- The server does not start with this on when it runs in production, or when `APP_URL` is not on this
  computer, so it does not work with Docker Compose. With it on, the server listens to this computer only.
- Do not open a tunnel to it (such as `ssh -R`): people who come through it look like this computer.
- It uses up your plan's allowance. The program takes its own default model; you cannot choose it here.
- Codex still reads your global `AGENTS.md`, and its text appears a paragraph at a time.
- Not tried on macOS or Windows.

To have the program in your terminal edit your videos instead, see
[connect your own program](connect.md).
