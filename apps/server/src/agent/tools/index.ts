import { askedHere } from "../../access/current.ts";
import { makesFilms } from "../../env.ts";
import type { Services } from "../../services.ts";
import { addMedia, text } from "./adding.ts";
import { arrange, changeClips, transitions } from "./clips.ts";
import { cleanUpSpeech, cut, setLength } from "./cutting.ts";
import { filmMusic } from "./film-music.ts";
import { filmSound } from "./film-sound.ts";
import { filmGuide, filmLook, filmRender, filmWrite } from "./films.ts";
import { findSound } from "./find-sound.ts";
import { captions, markers, projectSettings, sound, undo } from "./finishing.ts";
import { graphic, graphicTemplates } from "./graphics.ts";
import { videoFromLink } from "./links.ts";
import { exportVideo, generateMedia, look, progress, transcribe } from "./making.ts";
import { makeClips } from "./many-clips.ts";
import { showPlan } from "./plan.ts";
import { readProject, readTranscript } from "./reading.ts";
import { script } from "./script.ts";
import { cleanVoice, reframe } from "./smart.ts";
import { cutsToMusic, librarySound } from "./sounds.ts";
import { studyFile } from "./study.ts";
import type { AgentTool } from "./tool.ts";

/** What helpers can do for the request or job in progress. The order is fixed, because prompt caches depend on it. */
export function agentTools({ config }: Pick<Services, "config">): AgentTool[] {
  return [
    readProject,
    readTranscript,
    transcribe,
    look,
    studyFile,
    cut,
    cleanUpSpeech,
    setLength,
    changeClips,
    arrange,
    addMedia,
    videoFromLink,
    librarySound,
    script,
    text,
    graphicTemplates,
    graphic,
    captions,
    transitions,
    sound,
    cleanVoice,
    projectSettings,
    reframe,
    markers,
    showPlan,
    generateMedia,
    ...(makesFilms(config) && askedHere()
      ? [filmGuide, filmWrite, filmLook, filmRender, filmSound, filmMusic]
      : []),
    makeClips,
    progress,
    exportVideo,
    undo,
    cutsToMusic,
    findSound,
  ];
}

export { type AgentTool, type ToolResult, withRevision } from "./tool.ts";
