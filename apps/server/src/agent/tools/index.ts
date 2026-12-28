import type { Services } from "../../services.ts";
import { addMedia, text } from "./adding.ts";
import { arrange, changeClips, transitions } from "./clips.ts";
import { cleanUpSpeech, cut, setLength } from "./cutting.ts";
import { captions, markers, projectSettings, sound, undo } from "./finishing.ts";
import { readProject, readTranscript } from "./reading.ts";
import { librarySound } from "./sounds.ts";
import type { AgentTool } from "./tool.ts";

/** What helpers can do on this server. The order is fixed, because prompt caches depend on it. */
export function agentTools(_services: Services): AgentTool[] {
  return [
    readProject,
    readTranscript,
    cut,
    cleanUpSpeech,
    setLength,
    changeClips,
    arrange,
    addMedia,
    librarySound,
    text,
    captions,
    transitions,
    sound,
    projectSettings,
    markers,
    undo,
  ];
}

export { type AgentTool, type ToolResult, withRevision } from "./tool.ts";
