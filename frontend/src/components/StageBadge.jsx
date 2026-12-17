import { stageLabel } from "../api/model";
import { Badge } from "./ui";

export default function StageBadge({ stage }) {
  return <Badge tone="mint">{stageLabel(stage)}</Badge>;
}
