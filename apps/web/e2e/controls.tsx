import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "../src/ui/button.tsx";
import { ColorField } from "../src/ui/color-field.tsx";
import { Dialog } from "../src/ui/dialog.tsx";
import { Input } from "../src/ui/input.tsx";
import { Menu } from "../src/ui/menu.tsx";
import { NumberField } from "../src/ui/number-field.tsx";
import { Popover } from "../src/ui/popover.tsx";
import { Shortcuts } from "../src/ui/shortcut-list.tsx";
import { useShortcut } from "../src/ui/shortcuts.ts";
import { Slider } from "../src/ui/slider.tsx";
import { TooltipProvider } from "../src/ui/tooltip.tsx";
import "../src/styles.css";

/** Shared controls on a page of their own. Writes down every call they make. */
function Controls() {
  const [log, setLog] = useState<string[]>([]);
  const [volume, setVolume] = useState(50);
  const [size, setSize] = useState(50);
  const [color, setColor] = useState("#00aaff");
  const [open, setOpen] = useState(false);
  const note = (text: string) => setLog((lines) => [...lines, text]);
  useShortcut("delete", "Delete", () => note("delete"));
  useShortcut("mod+z", "Undo", () => note("undo"));
  return (
    <main className="grid w-80 gap-4 p-6">
      <Slider
        label="Volume"
        value={volume}
        onDrag={(value) => note(`volume drag ${value}`)}
        onChange={(value) => {
          note(`volume ${value}`);
          setVolume(value);
        }}
      />
      <Button onClick={() => setVolume(10)}>Volume to 10</Button>
      <NumberField
        label="Size"
        max={60}
        value={size}
        onChange={(value) => {
          note(`size ${value}`);
          setSize(value);
        }}
      />
      <NumberField
        label="Scale"
        value={null}
        onDrag={(value) => note(`scale drag ${value}`)}
        onChange={(value) => note(`scale ${value}`)}
      />
      <ColorField
        label="Color"
        value={color}
        onDrag={(value) => note(`color drag ${value}`)}
        onChange={setColor}
      />
      <Button onClick={() => setColor("#ff0000")}>Color to red</Button>
      <Button onClick={() => setOpen(true)}>Open dialog</Button>
      <Menu items={[{ label: "Open from menu", onSelect: () => setOpen(true) }]}>
        <Button>Menu</Button>
      </Menu>
      <Dialog open={open} onClose={() => setOpen(false)} title="A dialog">
        <Input aria-label="Inside" autoFocus />
      </Dialog>
      <Popover label="A popover" trigger={<Button>Open popover</Button>}>
        <Button>Plain button</Button>
        <Input aria-label="In popover" />
      </Popover>
      <Input aria-label="Wrong" aria-invalid />
      <output aria-label="Calls">{log.join(", ")}</output>
      <button type="button" onClick={() => setLog([])}>
        Clear
      </button>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <Controls />
    <Shortcuts />
  </TooltipProvider>,
);
