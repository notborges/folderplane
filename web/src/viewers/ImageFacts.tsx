import { readImageDetails } from "../api/images";
import { cameraName, exposureSummary, formatFocalLength, formatTaken } from "../files/photoFormat";
import { formatNumber } from "../files/format";
import type { Entry } from "../files/types";
import { useAsync } from "../lib/useAsync";
import { Fact } from "../ui/Facts";

/**
 * A picture's dimensions and camera details, as rows for a `Facts` list.
 * Nothing shows for formats the server can't read, or while loading.
 */
export function ImageFacts({ sourceId, entry }: { sourceId: string; entry: Entry }) {
  const details = useAsync(signal => readImageDetails(sourceId, entry.path, signal), [sourceId, entry.path, entry.modifiedAt]);
  if (details.status !== "ready") return null;
  const image = details.value;
  const camera = cameraName(image);
  const exposure = exposureSummary(image);
  const focal = formatFocalLength(image);
  return (
    <>
      <Fact label="Dimensions">{formatNumber(image.width)} × {formatNumber(image.height)}</Fact>
      {image.takenAt && <Fact label="Taken">{formatTaken(image.takenAt)}</Fact>}
      {camera && <Fact label="Camera">{camera}</Fact>}
      {image.lensModel && <Fact label="Lens">{image.lensModel}</Fact>}
      {exposure && <Fact label="Exposure">{exposure}</Fact>}
      {focal && <Fact label="Focal length">{focal}</Fact>}
    </>
  );
}
