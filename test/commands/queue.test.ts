import { Command } from "commander";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PostingQueue } from "../../src/api/types.js";

vi.mock("../../src/api/client.js", () => ({
  listPostingQueues: vi.fn(),
}));

const client = await import("../../src/api/client.js");
const { registerQueueCommands } = await import("../../src/commands/queue.js");
const { initOutput, setOutputMode } = await import("../../src/core/output.js");

const queues: PostingQueue[] = [
  {
    id: "q_weekdays",
    createdAt: "2026-12-01T09:00:00Z",
    name: "Weekdays",
    timezone: "Europe/Warsaw",
    status: "ACTIVE",
    slots: [
      { weekday: "MONDAY", minuteOfDay: 540 },
      { weekday: "THURSDAY", minuteOfDay: 540 },
    ],
    queuedPostCount: 3,
    upcomingSlots: ["2026-12-07T08:00:00Z"],
  },
];

let stdout: string[] = [];
let stderr: string[] = [];

const run = (argv: string[]): Promise<unknown> => {
  const program = new Command();
  program.exitOverride();
  program.configureOutput({ writeOut: () => {}, writeErr: () => {} });
  program.option("--json");
  registerQueueCommands(program);
  return program.parseAsync(argv, { from: "user" });
};

beforeEach(() => {
  stdout = [];
  stderr = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
    stdout.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
    stderr.push(String(chunk));
    return true;
  });
  initOutput({ json: true });
});

describe("queues list", () => {
  it("asks for the number of upcoming times only when --upcoming is given", async () => {
    vi.mocked(client.listPostingQueues).mockResolvedValue({ postingQueues: queues });

    await run(["queues", "list"]);
    await run(["queue", "ls", "--upcoming", "0"]);

    expect(vi.mocked(client.listPostingQueues).mock.calls).toEqual([[{}], [{ upcomingSlotsLimit: 0 }]]);
    expect(JSON.parse(stdout[0] ?? "")).toMatchObject({
      command: "queues.list",
      data: queues,
      meta: { total: 1, hasMore: false },
    });
  });

  it("refuses --upcoming outside 0 to 200 before calling the API", async () => {
    await expect(run(["queues", "list", "--upcoming", "201"])).rejects.toMatchObject({ exitCode: 2 });
    expect(client.listPostingQueues).not.toHaveBeenCalled();
  });

  it("prints the next free time in the queue's own timezone", async () => {
    vi.mocked(client.listPostingQueues).mockResolvedValue({ postingQueues: queues });
    setOutputMode("human");

    await run(["queues", "list"]);

    const lines = stdout.join("").split("\n");
    expect(lines[0]).toMatch(/^QUEUE ID\s+NAME\s+STATUS\s+TIMEZONE\s+TIMES A WEEK\s+QUEUED\s+NEXT FREE$/);
    expect(lines[1]).toMatch(/^q_weekdays\s+Weekdays\s+ACTIVE\s+Europe\/Warsaw\s+2\s+3\s+2026-12-07 09:00$/);
    expect(stderr.join("")).toContain("--queue <queueId>");
  });
});
