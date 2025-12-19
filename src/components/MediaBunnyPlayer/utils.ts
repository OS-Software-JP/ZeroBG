export const formatTimestamp = (
  seconds: number,
  { includeMilliseconds = false }: { includeMilliseconds?: boolean } = {}
) => {
  const safeSeconds = Math.max(0, seconds);
  const roundedSeconds = includeMilliseconds
    ? Math.round(safeSeconds * 1000) / 1000
    : Math.floor(safeSeconds);

  const hours = Math.floor(roundedSeconds / 3600);
  const minutes = Math.floor((roundedSeconds % 3600) / 60);
  const wholeSeconds = Math.floor(roundedSeconds % 60);
  const milliseconds = Math.floor((roundedSeconds * 1000) % 1000)
    .toString()
    .padStart(3, "0");

  const minutesPart = `${minutes.toString().padStart(2, "0")}`;
  const secondsPart = `${wholeSeconds.toString().padStart(2, "0")}`;
  const base =
    hours > 0
      ? `${hours}:${minutesPart}:${secondsPart}`
      : `${minutesPart}:${secondsPart}`;

  return includeMilliseconds ? `${base}.${milliseconds}` : base;
};

export const resolveVolumeIcon = (volume: number) => {
  if (volume <= 0.001) return "🔇";
  if (volume < 0.33) return "🔈";
  if (volume < 0.66) return "🔉";
  return "🔊";
};

