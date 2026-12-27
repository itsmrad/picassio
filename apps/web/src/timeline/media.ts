import { useQuery } from "@tanstack/react-query";
import { fileUrl, type PreviewFile, useAssets } from "../dock/assets.ts";
import { useEditor } from "../editor/store.ts";

/** Preview files that the timeline draws. They never change, so they are kept once loaded. */

/**
 * The first of these files that exists. An asset can be used before all its previews are made: the
 * list of assets then says when each one arrives. Assets that are not in it are from elsewhere, and
 * complete.
 */
function useFile<T>(
  assetId: string,
  wanted: PreviewFile[],
  load: (response: Response) => Promise<T>,
): T | undefined {
  const assets = useAssets(useEditor((s) => s.projectId));
  const listed = assets.data?.find((asset) => asset.id === assetId);
  const file = listed ? wanted.find((name) => listed.files.includes(name)) : wanted[0];
  return useQuery({
    queryKey: ["asset-file", assetId, file],
    queryFn: async () => {
      const response = await fetch(fileUrl(assetId, file!));
      if (!response.ok) throw new Error(`No ${file} for ${assetId}`);
      return load(response);
    },
    enabled: !assets.isPending && file !== undefined,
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
