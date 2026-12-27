import { useQuery } from "@tanstack/react-query";
import { fileUrl, madeFile, type PreviewFile, useAssets } from "../dock/assets.ts";
import { useEditor } from "../editor/store.ts";

/** Preview files that the timeline draws. They never change, so they are kept once loaded. */

/** The first of these files that exists, as soon as it does. */
function useFile<T>(
  assetId: string,
  wanted: PreviewFile[],
  load: (response: Response) => Promise<T>,
): T | undefined {
  const assets = useAssets(useEditor((s) => s.projectId));
  const file = madeFile(assets, assetId, wanted);
  return useQuery({
    queryKey: ["asset-file", assetId, file],
    queryFn: async () => {
      const response = await fetch(fileUrl(assetId, file!));
      if (!response.ok) throw new Error(`No ${file} for ${assetId}`);
      return load(response);
    },
    enabled: file !== undefined,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 10 * 60_000,
  }).data;
}

const picture = async (response: Response) => createImageBitmap(await response.blob());

export const useStrip = (assetId: string) => useFile(assetId, ["strip"], picture);

/** One byte per bucket: the loudest sample in it. */
export const usePeaks = (assetId: string) =>
  useFile(assetId, ["peaks"], async (response) => new Uint8Array(await response.arrayBuffer()));

/** Pictures have no strip; the picture itself repeats along the clip. */
export const useStill = (assetId: string) => useFile(assetId, ["thumb", "original"], picture);
