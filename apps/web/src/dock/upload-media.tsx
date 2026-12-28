import { Button } from "../ui/button.tsx";
import { listActions, perform } from "../ui/shortcuts.ts";

/** Does what "Upload media" in Ctrl+K does: shows the Library and asks for files. */
export function UploadMedia({ onClick }: { onClick?(): void }) {
  const upload = () => {
    onClick?.();
    const action = listActions().find(({ label }) => label === "Upload media");
    if (action) perform(action);
  };
  return <Button onClick={upload}>Upload media</Button>;
}
