import type { SrcFormatHint, SrcType } from "./types";

const STILL_IMAGE_EXTENSION_REGEX =
  /\.(png|jpe?g|webp|bmp|ico|cur|avif|heic|heif|tiff?)$/i;

export type StillImageResult = {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
};

const stripUrlExtras = (url: string): string => {
  const hashIndex = url.indexOf("#");
  const queryIndex = url.indexOf("?");
  const cutIndex =
    hashIndex === -1
      ? queryIndex
      : queryIndex === -1
      ? hashIndex
      : Math.min(hashIndex, queryIndex);
  return cutIndex === -1 ? url : url.slice(0, cutIndex);
};

const isGifMime = (mime: string | null | undefined) =>
  typeof mime === "string" && mime.toLowerCase() === "image/gif";

const isLikelyStillImageUrl = (url: string): boolean => {
  if (!url) return false;
  if (/^data:image\//i.test(url)) {
    return !/^data:image\/gif/i.test(url);
  }
  if (/^blob:/i.test(url)) {
    return false;
  }
  const base = stripUrlExtras(url).toLowerCase();
  if (base.endsWith(".gif")) return false;
  return STILL_IMAGE_EXTENSION_REGEX.test(base);
};

const shouldHandleBlobAsImage = (resource: Blob): boolean => {
  if (isGifMime(resource.type)) {
    return false;
  }
  if (resource.type) {
    return resource.type.toLowerCase().startsWith("image/");
  }

  const maybeFile = resource as File;
  if (typeof maybeFile.name === "string") {
    const name = maybeFile.name.toLowerCase();
    if (name.endsWith(".gif")) return false;
    return STILL_IMAGE_EXTENSION_REGEX.test(name);
  }
  return false;
};

const loadImageElement = (src: string): Promise<HTMLImageElement> => {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.crossOrigin = "anonymous";
    img.onload = () => {
      img.onload = null;
      img.onerror = null;
      resolve(img);
    };
    img.onerror = (event) => {
      img.onload = null;
      img.onerror = null;
      reject(
        event instanceof ErrorEvent && event.error
          ? event.error
          : new Error("Failed to load image resource.")
      );
    };
    img.src = src;
  });
};

export const maybeLoadStillImage = async (
  resource: SrcType,
  formatHint?: SrcFormatHint
): Promise<StillImageResult | null> => {
  if (formatHint && formatHint !== "image") {
    return null;
  }

  const forced = formatHint === "image";

  let src: string | null = null;
  let cleanup: (() => void) | null = null;

  if (typeof resource === "string") {
    if (!forced && !isLikelyStillImageUrl(resource)) {
      return null;
    }
    src = resource;
  } else if (
    typeof Blob !== "undefined" &&
    resource instanceof Blob &&
    (forced || shouldHandleBlobAsImage(resource))
  ) {
    src = URL.createObjectURL(resource);
    cleanup = () => URL.revokeObjectURL(src!);
  } else {
    return null;
  }

  try {
    const imageEl = await loadImageElement(src);
    const width = imageEl.naturalWidth || imageEl.width;
    const height = imageEl.naturalHeight || imageEl.height;

    if (!width || !height) {
      throw new Error("Loaded image has invalid dimensions.");
    }

    return {
      source: imageEl,
      width,
      height,
      cleanup: () => {
        cleanup?.();
        // Clearing src helps some browsers release resources.
        imageEl.src = "";
      },
    };
  } catch (error) {
    cleanup?.();
    throw error;
  }
};
