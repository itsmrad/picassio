import { History as HistoryIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../ui/button.tsx";
import { Loading } from "../ui/loading.tsx";
import { loadEarly, part } from "../ui/part.tsx";
import { Popover } from "../ui/popover.tsx";
import { useActions } from "../ui/shortcuts.ts";
import { Tabs } from "../ui/tabs.tsx";

const load = () => import("./history-lists.tsx");
const waiting = <Loading className="px-4 py-1.5" />;
const Changes = part(async () => (await load()).Changes, waiting);
const Versions = part(async () => (await load()).Versions, waiting);

/** What was changed, and saved versions to go back to. */
export function History() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"changes" | "versions">("changes");
  const show = (next: typeof tab) => {
    setTab(next);
    setOpen(true);
  };
  useEffect(() => loadEarly(Changes, Versions), []);
  useActions([
    { label: "Show changes", group: "History", run: () => show("changes") },
    { label: "Show versions", group: "History", run: () => show("versions") },
  ]);
  return (
    <Popover
      label="History"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button look="quiet" aria-label="History" className="max-md:w-11 max-md:px-0">
          <HistoryIcon aria-hidden className="md:hidden" />
          <span className="max-md:hidden">History</span>
        </Button>
      }
      className="w-85 p-0!"
    >
      <Tabs
        label="History"
        value={tab}
        onChange={setTab}
        className="h-96!"
        tabs={[
          { value: "changes", label: "Changes", content: <Changes /> },
          { value: "versions", label: "Versions", content: <Versions /> },
        ]}
      />
    </Popover>
  );
}
