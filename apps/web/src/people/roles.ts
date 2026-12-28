export type Role = "owner" | "editor" | "viewer";

export const ROLES = [
  { value: "editor", label: "Can edit", hint: "Changes, exports, and chats of their own" },
  { value: "viewer", label: "Can view", hint: "Watches the video, changes nothing" },
] as const;

export const VIEW_ONLY = "You can only view this. Ask the project's owner to let you edit.";
