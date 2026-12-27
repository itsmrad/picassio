# Your first video

The steps in order, from an empty project to a finished edit. This page grows as the app does.

## 1. Start a project and add your files

[Make your account and a project](getting-started.md#3-make-your-account), then upload your media in
the **Library** and drag a file to the timeline.

## 2. Ask for changes in the chat

The chat is on the left. **Ctrl+J** (**⌘J** on a Mac) shows or hides it. Asking **costs money**: the
server needs a [key for Anthropic](keys-and-limits.md#keys-for-ai-providers). Without one the answer
fails, and the person who runs the server has to add it.

![The chat after one request: the steps it took, its answer, the list of changes, and Undo this turn](images/chat.png)

1. Write what you want, such as "Cut every pause longer than half a second". Press **Enter**.
   **Shift+Enter** makes a new line, and **/** puts the cursor in the message box.
2. Read the answer. Under it are the changes, and what it cost.
3. Not what you wanted? Choose **Undo this turn**. All its changes go back together.

Under the message box you can choose:

- **Edit** changes the project at once. **Suggest** shows the changes first: choose **Apply** or
  **Dismiss**.
- The model. Each shows its usual cost.
- The paperclip adds a file or a part of the timeline, so the request is about that. Clips you have
  selected are added by themselves.

**Stop** (or **Ctrl+.**) ends an answer. A message you send while one is running starts next.
**Past chats** at the top brings back earlier ones.

## 3. Finish the edit

Change anything by hand on the [timeline](timeline.md), and add [captions and text](captions-and-text.md).
The app cannot export a video file yet. With a program you [can](export-and-agent.md).
