import { readAudioInfo } from "../api/audio";
import { createMetadataCache } from "../thumbnails/metadataCache";

/** An audio file's tags and format, asked of the server once per version of the file. */
// A track list and viewer share the request, independent of either's lifetime.
export const audioInfo = createMetadataCache((sourceId, path) => readAudioInfo(sourceId, path, new AbortController().signal));
