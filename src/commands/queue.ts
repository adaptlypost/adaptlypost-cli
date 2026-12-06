import type { Command } from "commander";

import { listPostingQueues } from "../api/client.js";
import { POSTING_QUEUE_UPCOMING_SLOTS_MAX, type PostingQueue } from "../api/types.js";
import {
  PRODUCT,
  formatAbsolute,
  hint,
  isMachine,
  print,
  printResult,
  printTable,
  validateLimit,
  type Column,
} from "../core/index.js";

interface QueueListOptions {
  upcoming?: string;
}

const nextSlot = (queue: PostingQueue): string => {
  const [next] = queue.upcomingSlots;
  return next === undefined ? "—" : formatAbsolute(new Date(next), { timezone: queue.timezone, withZone: false });
};

const QUEUE_COLUMNS: Column<PostingQueue>[] = [
  { header: "QUEUE ID", value: (queue) => queue.id, align: "left" },
  { header: "NAME", value: (queue) => queue.name },
  { header: "STATUS", value: (queue) => queue.status },
  { header: "TIMEZONE", value: (queue) => queue.timezone },
  { header: "TIMES A WEEK", value: (queue) => queue.slots.length, align: "right" },
  { header: "QUEUED", value: (queue) => queue.queuedPostCount, align: "right" },
  { header: "NEXT FREE", value: nextSlot },
];

async function runList(options: QueueListOptions): Promise<void> {
  const query =
    options.upcoming === undefined
      ? {}
      : {
          upcomingSlotsLimit: validateLimit(options.upcoming, 0, POSTING_QUEUE_UPCOMING_SLOTS_MAX, "--upcoming"),
        };
  const { postingQueues } = await listPostingQueues(query);

  if (isMachine()) {
    printResult("queues.list", postingQueues, { total: postingQueues.length, hasMore: false });
    return;
  }

  if (postingQueues.length === 0) {
    print("No posting queues in this workspace.");
    hint(`Create one in the ${PRODUCT.displayName} app`);
    return;
  }

  printTable(postingQueues, QUEUE_COLUMNS);
  print();
  print(`${postingQueues.length} ${postingQueues.length === 1 ? "queue" : "queues"}`);
  hint(`Queue a post with: ${PRODUCT.binName} post create --queue <queueId> …`);
}

export function registerQueueCommands(program: Command): void {
  const queues = program.command("queues").alias("queue").description("Posting queues of this workspace");

  queues
    .command("list")
    .alias("ls")
    .description(
      "List the posting queues with their weekly times, queued posts and next free times. Queues are set up in the app",
    )
    .option(
      "--upcoming <n>",
      `Upcoming free times to return per queue, 0 to ${POSTING_QUEUE_UPCOMING_SLOTS_MAX}. Defaults to 14`,
    )
    .action(async (options: QueueListOptions) => {
      await runList(options);
    });
}
