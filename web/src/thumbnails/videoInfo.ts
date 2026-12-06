import { readVideoInfo } from "../api/video";
import { createMetadataCache } from "./metadataCache";

/** A video's details, asked of the server once per version of the file. */
export const videoInfo = createMetadataCache(readVideoInfo);
