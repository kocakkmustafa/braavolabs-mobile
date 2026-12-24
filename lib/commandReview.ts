// EK2-04 / DGR-04: the one ssh or docker command a computer runs after a yes (platform remote-input.ts,
// "Readable review" in execution-grant.md). A part of the execution grant like computerReview.ts, so the
// signed action hash covers every character of it.
export type CommandReview = Readonly<{ remote: "ssh" | "docker"; target: string; command: string }>;

/** ssh: a server. docker exec: a running container. docker run: a new container from an image. */
export function commandPlace({ remote, command }: CommandReview): "ssh" | "exec" | "run" {
  return remote === "ssh" ? "ssh" : /^ *docker +run /.test(command) ? "run" : "exec";
}

/** Null for anything but the exact shape, as the server builds it: printable ASCII, and a command that
 * names the target shown above it. */
export function parseCommandReview(input: unknown): CommandReview | null {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).sort().join(" ") !== "command kind remote target") return null;
  const { kind, remote, target, command } = input as Record<string, unknown>;
  const line = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max && /^[\x20-\x7e]+$/.test(value);
  if (kind !== "computer.command.v1" || (remote !== "ssh" && remote !== "docker") || !line(target, 300) || !line(command, 4000)) return null;
  const words = (text: string) => text.trim().split(/ +/).join(" ");
  const starts = remote === "ssh" ? [`ssh ${words(target)} `] : [`docker exec ${words(target)} `, `docker run ${words(target)} `];
  return starts.some(start => words(command).startsWith(start)) ? Object.freeze({ remote, target, command }) : null;
}
