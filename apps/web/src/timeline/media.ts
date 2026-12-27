import { useQuery } from "@tanstack/react-query";

/** Preview files that the timeline draws. They never change, so they are kept once loaded. */

const forever = { staleTime: Number.POSITIVE_INFINITY, gcTime: 10 * 60_000 };

async function assetFile(assetId: string, file: "strip" | "peaks") {
  const response = await fetch(`/api/assets/${assetId}/files/${file}`);
  if (!response.ok) throw new Error(`No ${file} for ${assetId}`);
  return response;
}

/** Still being made right after an upload, so ask again for a while. */
const patient = { retry: 20, retryDelay: 3000 };

export const useStrip = (assetId: string | null) =>
  useQuery({
    queryKey: ["asset-file", assetId, "strip"],
    queryFn: async () => createImageBitmap(await (await assetFile(assetId!, "strip")).blob()),
    enabled: assetId !== null,
    ...forever,
    ...patient,
  }).data;

/** One byte per bucket: the loudest sample in it. */
export const usePeaks = (assetId: string | null) =>
  useQuery({
    queryKey: ["asset-file", assetId, "peaks"],
    queryFn: async () => new Uint8Array(await (await assetFile(assetId!, "peaks")).arrayBuffer()),
    enabled: assetId !== null,
    ...forever,
    ...patient,
  }).data;

/** Pictures have no strip; the picture itself repeats along the clip. */
export const useStill = (assetId: string | null) =>
  useQuery({
    queryKey: ["asset-file", assetId, "thumb"],
    queryFn: async () => {
      for (const file of ["thumb", "original"]) {
        const response = await fetch(`/api/assets/${assetId}/files/${file}`);
        if (response.ok) return createImageBitmap(await response.blob());
      }
      throw new Error(`No picture for ${assetId}`);
    },
    enabled: assetId !== null,
    ...forever,
    ...patient,
  }).data;
