import { useCallback, useRef, useState } from "react";
import { ImagePlus } from "lucide-react";

import { cn } from "@/lib/utils";

interface UploadDropzoneProps {
  disabled?: boolean;
  onFilesAdded: (files: File[]) => void;
  accept?: string;
  helperText?: string;
}

const DEFAULT_HELPER =
  "Supports images (JPG, PNG, GIF, WebP) and videos (MP4, WebM, GIF).";

export function UploadDropzone({
  disabled,
  onFilesAdded,
  accept = "image/*,video/*",
  helperText = DEFAULT_HELPER,
}: UploadDropzoneProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleFiles = useCallback(
    (fileList: FileList | File[]) => {
      if (disabled) return;
      const files = Array.from(fileList);
      if (files.length > 0) onFilesAdded(files);
    },
    [disabled, onFilesAdded]
  );

  const onDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();
      setIsDragging(false);
      handleFiles(event.dataTransfer.files);
    },
    [handleFiles]
  );

  const onDragEnter = useCallback((event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (disabled) return;
    setIsDragging(true);
  }, [disabled]);

  const onDragLeave = useCallback((event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.currentTarget.contains(event.relatedTarget as Node)) return;
    setIsDragging(false);
  }, []);

  const onDragOver = useCallback((event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
  }, []);

  const onClick = useCallback(() => {
    if (disabled) return;
    fileInputRef.current?.click();
  }, [disabled]);

  const onInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      handleFiles(event.target.files ?? []);
      event.target.value = "";
    },
    [handleFiles]
  );

  return (
    <div
      className={cn(
        "group relative flex min-h-[180px] cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-8 transition-all",
        {
          "border-primary/60 bg-primary/5": isDragging,
          "cursor-not-allowed border-muted bg-muted/20 opacity-70": disabled,
          "hover:border-primary/40 hover:bg-primary/5": !disabled && !isDragging,
        }
      )}
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onClick={onClick}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onClick();
        }
      }}
      aria-disabled={disabled}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept={accept}
        multiple
        onChange={onInputChange}
        className="hidden"
      />

      <ImagePlus
        className={cn("h-10 w-10", {
          "text-primary": isDragging,
          "text-muted-foreground/40": disabled,
          "text-muted-foreground": !disabled && !isDragging,
        })}
      />
      <div className="text-center">
        <p className="text-sm">
          {isDragging ? "Drop files here" : "Drop files here or click to select"}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">{helperText}</p>
      </div>
    </div>
  );
}

export default UploadDropzone;

