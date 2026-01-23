import { Download, Image as ImageIcon, Loader2, Video, X } from "lucide-react";

import MediaBunnyPlayer from "@/components/MediaBunnyPlayer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { FileInfo } from "@/types";

interface MediaFileCardProps {
  info: FileInfo;
  onRemove: (id: string) => void;
  onPreview: (info: FileInfo) => void;
  disableActions?: boolean;
}

const CHECKER_BACKGROUND =
  'bg-[url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAABnRSTlMAAAAAAABupgeRAAAAJ0lEQVR42mNMS0tjwAaMjY2xijOOaqCJhpkzZ2KVOHv27KgG+mkAALrgL/mCZTAbAAAAAElFTkSuQmCC")]';

const typeBadge = (info: FileInfo) => {
  if (info.file.type === "image/gif") {
    return (
      <Badge variant="secondary" className="whitespace-nowrap">
        <ImageIcon className="mr-1 h-3.5 w-3.5" />
        GIF
      </Badge>
    );
  }

  if (info.file.type.startsWith("image/")) {
    return (
      <Badge variant="secondary" className="whitespace-nowrap">
        <ImageIcon className="mr-1 h-3.5 w-3.5" />
        IMAGE
      </Badge>
    );
  }

  if (info.file.type.startsWith("video/")) {
    return (
      <Badge variant="secondary" className="whitespace-nowrap">
        <Video className="mr-1 h-3.5 w-3.5" />
        VIDEO
      </Badge>
    );
  }

  return null;
};

export function MediaFileCard({
  info,
  disableActions,
  onRemove,
  onPreview,
}: MediaFileCardProps) {
  const handlePreview = () => {
    if (info.status === "completed") {
      onPreview(info);
    }
  };

  const cardBorderClass =
    info.status === "completed"
      ? "border-primary/40 hover:opacity-90"
      : "border-muted/40";

  return (
    <Card className="overflow-hidden border-muted/40 bg-card">
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-medium">{info.file.name}</p>
            {typeBadge(info)}
          </div>
        </div>
        <Button
          onClick={() => onRemove(info.id)}
          disabled={disableActions}
          variant="ghost"
          size="icon"
          className="shrink-0"
          aria-label="Remove"
        >
          <X className="h-4 w-4" />
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        <div
          className={`relative aspect-square w-full overflow-hidden rounded-lg border ${cardBorderClass} ${info.status === "completed" ? "cursor-pointer" : ""}`}
          onClick={handlePreview}
        >
          {info.status === "processing" ? (
            <>
              <MediaBunnyPlayer
                src={info.previewUrl}
                srcFormat={info.type}
                controls={false}
                className="h-full w-full blur-sm"
              />
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/80">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
                {info.progress && (
                  <p className="text-xs text-muted-foreground">
                    Frame {info.progress.current} / {info.progress.total}
                  </p>
                )}
              </div>
            </>
          ) : info.status === "completed" && info.result ? (
            <div className={`h-full w-full ${CHECKER_BACKGROUND}`}>
              <MediaBunnyPlayer
                src={info.result.transparentDataUrl}
                srcFormat={info.result.type}
                controls={false}
                className="h-full w-full"
              />
            </div>
          ) : info.status === "error" ? (
            <>
              <MediaBunnyPlayer
                src={info.previewUrl}
                srcFormat={info.type}
                controls={false}
                className="h-full w-full"
              />
              <div className="absolute inset-0 flex items-center justify-center bg-destructive/80 p-2 text-center text-xs text-destructive-foreground">
                {info.error || "Error"}
              </div>
            </>
          ) : (
            <MediaBunnyPlayer
              src={info.previewUrl}
              srcFormat={info.type}
              controls={false}
              className="h-full w-full"
            />
          )}
        </div>

        {info.result && (
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">
              {info.result.inferenceMs} ms
              {info.result.frameCount && ` (${info.result.frameCount} frames)`}
            </span>
            <Button asChild size="sm" variant="outline" className="h-7">
              <a
                href={info.result.transparentDataUrl}
                download={`${info.file.name.replace(/\.[^/.]+$/, "")}_rmbg.${
                  info.ext
                }`}
              >
                <Download className="mr-1.5 h-3.5 w-3.5" />
                Download
              </a>
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default MediaFileCard;
