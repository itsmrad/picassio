import {
  type CaptionLanguage,
  clipEnd,
  findClip,
  frameMs,
  projectDurationMs,
  translationName,
  translationOn,
} from "@picassio/core";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { clock } from "../dock/clock.ts";
import { ChoiceRow, NumberCell, Row } from "../dock/fields.tsx";
import { LostGraphics } from "../dock/lost-graphics.tsx";
import { MissingLetters } from "../dock/missing-letters.tsx";
import { UploadMedia } from "../dock/upload-media.tsx";
import { usePlayback } from "../editor/playback.ts";
import { useEditor } from "../editor/store.ts";
import { api, read } from "../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { Checkbox } from "../ui/checkbox.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { Menu } from "../ui/menu.tsx";
import { Segmented } from "../ui/segmented.tsx";
import { ExportList } from "./export-list.tsx";
import { projectDownloads } from "./project-downloads.ts";
import { PublishKit } from "./publish-kit.tsx";
import { saveFile } from "./save-file.ts";
import {
  type Choice,
  FORMATS,
  fileSize,
  hasQuality,
  isMoving,
  isSound,
  lastChoice,
  likelyBytes,
  PLACES,
  pixels,
  placeOf,
  type Quality,
  RATES,
  rememberChoice,
  sizesFor,
  usualSize,
  within,
} from "./settings.ts";

const QUALITIES: { value: Quality; label: string }[] = [
  { value: "small", label: "Small file" },
  { value: "standard", label: "Standard" },
  { value: "high", label: "High" },
];
const WAITS = {
  saving: "Saving your changes",
  offline: "No connection",
  "signed-out": "Sign in to export",
};
const OWN = "own";
const nothing = () => {};
const Hint = ({ children }: { children: string }) => (
  <p className="-mt-1 pl-21 text-sm text-text-3">{children}</p>
);

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const queries = useQueryClient();
  const projectId = useEditor((s) => s.projectId);
  const name = useEditor((s) => s.name);
  const doc = useEditor((s) => s.doc);
  const status = useEditor((s) => s.status);
  const selection = useEditor((s) => s.selection);
  const playheadMs = usePlayback((s) => s.timeMs);
  const [choice, setChoice] = useState<Choice>(lastChoice);
  const [chosenPart, setPart] = useState<[startMs: number, endMs: number] | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [startedId, setStartedId] = useState<string | null>(null);

  const change = (some: Partial<Choice>) => {
    setChoice({ ...choice, ...some });
    rememberChoice({ ...choice, ...some });
    setProblem(null);
  };
  const { format, quality, evenLoudness } = choice;
  const place = placeOf(choice);
  const { canvas } = doc;
  const lengthMs = projectDurationMs(doc);
  // A picture has no part. Someone else may have made the project shorter since it was chosen.
  const part = format === "png" ? null : chosenPart && within(chosenPart, lengthMs);
  const [startMs, endMs] = part ?? [0, lengthMs];
  const sizes = sizesFor(format, canvas);
  const short = sizes.find((s) => s === choice.resolution) ?? usualSize(format, canvas);
  const size = pixels(canvas, short);
  const fps = choice.fps ?? canvas.fps;
  const bytes = likelyBytes(choice, size, fps, (endMs - startMs) / 1000);
  const captions = doc.tracks.filter((t) => t.role === "captions" && !t.hidden && t.clips.length);
  const translated = [...new Set(captions.flatMap((t) => translationOn(t) ?? []))];
  // One file has one language: the original, if it is shown, and each translation.
  const files = captions.some((t) => !translationOn(t)) ? [undefined, ...translated] : translated;
  // After playing, the playhead rests at the very end, where there is no picture.
  const lastFrameMs = Math.max(0, lengthMs - frameMs(canvas));
  const stillMs = Math.round(Math.min(playheadMs, lastFrameMs));
  const [fromMs, toMs] = format === "png" ? [stillMs, stillMs + 1] : [startMs, endMs];
  const exported = doc.tracks
    .flatMap((t) => (t.hidden ? [] : t.clips))
    .filter((c) => c.startMs < toMs && clipEnd(c) > fromMs)
    .map((c) => c.id);
  const chosen = selection.flatMap((id) => findClip(doc, id)?.clip ?? []);

  const start = async () => {
    setBusy(true);
    setStartedId(null);
    try {
      const still = format === "png" ? { startMs: stillMs } : null;
      const { id } = await read(
        api.projects[":id"].exports.$post({
          param: { id: projectId },
          json: {
            format,
            quality,
            evenLoudness,
            ...(!isSound(format) && { resolution: short }),
            ...(isMoving(format) && format !== "gif" && { fps }),
            ...(still ?? (part && { startMs, endMs })),
          },
        }),
      );
      setStartedId(id);
      await queries.invalidateQueries({ queryKey: ["exports", projectId] });
    } catch (error) {
      setProblem((error as Error).message);
    }
    setBusy(false);
  };

  const saveCaptions = async (kind: "srt" | "vtt", language?: CaptionLanguage) => {
    try {
      const times = part ? { startMs: String(startMs), endMs: String(endMs) } : {};
      const query = { ...times, ...(language && { language }) };
      const param = { id: projectId, format: kind };
      const request = api.projects[":id"].captions[":format"].$get({ param, query });
      const file = await read(
        request.then((answer) => ({
          ok: answer.ok,
          status: answer.status,
          json: () => (answer.ok ? answer.blob() : answer.json()) as Promise<Blob>,
        })),
      );
      saveFile([name, language, kind].filter(Boolean).join("."), file);
    } catch (error) {
      setProblem((error as Error).message);
    }
  };

  const about = [
    !isSound(format) && `${size.width} x ${size.height}`,
    format !== "png" && clock(endMs - startMs),
    bytes && `about ${fileSize(bytes.usual)}`,
    bytes && !isSound(format) && `up to ${fileSize(bytes.busy)} with a lot of movement`,
  ].filter(Boolean);
  return (
    <Dialog open onClose={onClose} title="Export" width={480}>
      {lengthMs === 0 ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-text-2">
            The timeline is empty. Upload media, then add it to the timeline.
          </p>
          <UploadMedia onClick={onClose} />
        </div>
      ) : (
        <form
          aria-label="Export settings"
          className="flex flex-col gap-2"
          onSubmit={(event) => event.preventDefault()}
        >
          <ChoiceRow
            label="For"
            value={place?.value ?? OWN}
            options={[
              ...PLACES.map((p) => [p.value, p.label] as const),
              ...(place ? [] : [[OWN, "Your own settings"] as const]),
            ]}
            onSave={(value) => {
              const next = PLACES.find((p) => p.value === value);
              if (next) change({ fps: undefined, ...next.choice });
            }}
          />
          {place && <Hint>{place.hint}</Hint>}
          <ChoiceRow
            label="Format"
            value={format}
            options={FORMATS.map((f) => [f.value, f.label] as const)}
            onSave={(format) => change({ format })}
          />
          {!place && <Hint>{FORMATS.find((f) => f.value === format)!.hint}</Hint>}
          {!isSound(format) && (
            <ChoiceRow
              label="Size"
              value={String(short)}
              options={sizes.map((s) => {
                const { width, height } = pixels(canvas, s);
                return [String(s), `${width} x ${height}`] as const;
              })}
              onSave={(resolution) => change({ resolution: Number(resolution) })}
            />
          )}
          {isMoving(format) && format !== "gif" && (
            <ChoiceRow
              label="Frame rate"
              value={String(fps)}
              options={RATES.map((rate) => [String(rate), `${rate} fps`] as const)}
              onSave={(rate) => change({ fps: Number(rate) as (typeof RATES)[number] })}
            />
          )}
          {hasQuality(format) && (
            <Row label="Quality">
              <Segmented
                label="Quality"
                className="w-full"
                value={quality ?? "standard"}
                onChange={(quality) => change({ quality })}
                options={QUALITIES}
              />
            </Row>
          )}
          {format !== "png" && (
            <Row label="Part">
              <Segmented
                label="Part"
                className="w-full"
                value={part ? "part" : "all"}
                onChange={(next) => setPart(next === "all" ? null : [0, lengthMs])}
                options={[
                  { value: "all", label: "Everything" },
                  { value: "part", label: "Only a part" },
                ]}
              />
            </Row>
          )}
          {format !== "png" && part && (
            <Row label="">
              <NumberCell
                label="From"
                prefix="From"
                unit="s"
                min={0}
                max={(endMs - 100) / 1000}
                step={0.1}
                value={startMs / 1000}
                onShow={nothing}
                onSave={(s) => setPart([Math.round(s * 1000), endMs])}
              />
              <NumberCell
                label="To"
                prefix="To"
                unit="s"
                min={(startMs + 100) / 1000}
                max={lengthMs / 1000}
                step={0.1}
                value={endMs / 1000}
                onShow={nothing}
                onSave={(s) => setPart([startMs, Math.round(s * 1000)])}
              />
              {chosen.length > 0 && (
                <Button
                  size="sm"
                  onClick={() =>
                    setPart([
                      Math.min(...chosen.map((c) => c.startMs)),
                      Math.max(...chosen.map(clipEnd)),
                    ])
                  }
                >
                  Selected clips
                </Button>
              )}
            </Row>
          )}
          {format !== "png" && format !== "gif" && (
            <Checkbox
              label="Set the loudness that social apps play at"
              checked={evenLoudness}
              onChange={(evenLoudness) => change({ evenLoudness })}
            />
          )}
          {files.map((language) => (
            <Row
              key={language ?? "original"}
              label={language ? translationName(language) : "Captions file"}
            >
              {(["srt", "vtt"] as const).map((kind) => (
                <Button
                  key={kind}
                  size="sm"
                  aria-label={
                    language && `Download ${translationName(language)} as ${kind.toUpperCase()}`
                  }
                  onClick={() => saveCaptions(kind, language)}
                >
                  Download {kind.toUpperCase()}
                </Button>
              ))}
            </Row>
          ))}
          {!isSound(format) && <MissingLetters doc={doc} clipIds={exported} />}
          {!isSound(format) && <LostGraphics doc={doc} clipIds={exported} id="lost-graphics" />}
          <div className="mt-2 flex items-center gap-3">
            <p className="min-w-0 flex-1 text-sm text-text-2">{about.join(", ")}</p>
            <Button
              look="primary"
              busy={busy}
              disabled={status !== "saved"}
              aria-describedby="lost-graphics"
              onClick={start}
            >
              {status === "saved" || busy ? "Export" : WAITS[status]}
            </Button>
          </div>
          <p role="status" className="sr-only">
            {startedId && "Export started. It is in the list below."}
          </p>
          {problem && (
            <p role="alert" className="text-danger text-sm">
              {problem}
            </p>
          )}
          <div className="mt-2 border-line border-t pt-3">
            <Menu items={projectDownloads({ id: projectId, name })}>
              <Button size="sm" disabled={status !== "saved"}>
                Download project
              </Button>
            </Menu>
          </div>
        </form>
      )}
      {lengthMs > 0 && <PublishKit />}
      <ExportList projectId={projectId} startedId={startedId} />
    </Dialog>
  );
}
