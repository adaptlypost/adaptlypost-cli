import type { Command } from "commander";

import { createLabel, listLabels } from "../api/client.js";
import {
  LABEL_COLOR_PATTERN,
  LABEL_NAME_MAX_LENGTH,
  type CreateLabelRequest,
  type Label,
} from "../api/types.js";
import {
  PRODUCT,
  hint,
  isMachine,
  print,
  printFieldHints,
  printKeyValues,
  printResult,
  printTable,
  success,
  usageError,
  type Column,
} from "../core/index.js";

interface LabelCreateOptions {
  name?: string;
  color?: string;
}

const LABEL_COLUMNS: Column<Label>[] = [
  { header: "LABEL ID", value: (label) => label.id, align: "left" },
  { header: "NAME", value: (label) => label.name },
  { header: "COLOR", value: (label) => label.color, align: "left" },
];

async function runList(): Promise<void> {
  const { labels } = await listLabels();

  if (isMachine()) {
    printResult("labels.list", labels, {
      total: labels.length,
      hasMore: false,
    });
    printFieldHints(labels);
    return;
  }

  if (labels.length === 0) {
    print("No labels in this workspace.");
    hint(
      `Create one with: ${PRODUCT.binName} labels create --name <name> --color <hex>`,
    );
    return;
  }

  printTable(labels, LABEL_COLUMNS);
  print();
  print(`${labels.length} ${labels.length === 1 ? "label" : "labels"}`);
  hint(
    `Put one on a post with: ${PRODUCT.binName} post create --label <labelId> …`,
  );
  hint(
    `Change the labels of any post, published ones too, with: ${PRODUCT.binName} post labels <postId> --label <labelId>`,
  );
}

function buildLabelCreate(options: LabelCreateOptions): CreateLabelRequest {
  if (options.name === undefined || options.color === undefined) {
    throw usageError(
      "--name and --color are required.",
      'labels create --name "Launch" --color "#EF4444"',
    );
  }
  const name = options.name.trim();
  if (name.length === 0) throw usageError("--name cannot be empty.");
  if (name.length > LABEL_NAME_MAX_LENGTH) {
    throw usageError(`--name must be at most ${LABEL_NAME_MAX_LENGTH} characters.`);
  }
  const color = options.color.trim();
  if (!LABEL_COLOR_PATTERN.test(color)) {
    throw usageError(`--color must be a hex color like #EF4444, got "${options.color}".`);
  }
  return { name, color };
}

async function runCreate(options: LabelCreateOptions): Promise<void> {
  const label = await createLabel(buildLabelCreate(options));

  if (isMachine()) {
    printResult("labels.create", label);
    return;
  }

  success(`Label created  ${label.id}`);
  printKeyValues([
    ["id", label.id],
    ["name", label.name],
    ["color", label.color],
  ]);
  hint(
    `Put it on a post with: ${PRODUCT.binName} post create --label ${label.id} …`,
  );
}

export function registerLabelCommands(program: Command): void {
  const labels = program
    .command("labels")
    .alias("label")
    .description("Labels that organise the posts of this workspace");

  labels
    .command("list")
    .alias("ls")
    .description(
      "List the labels of the workspace, sorted by name",
    )
    .action(async () => {
      await runList();
    });

  labels
    .command("create")
    .description(
      "Create a label in the workspace. Pass its id in --label when you create or update a post. Names are unique per workspace; up to 100 labels",
    )
    .option(
      "--name <name>",
      `label name, unique in the workspace, up to ${LABEL_NAME_MAX_LENGTH} characters`,
    )
    .option("--color <hex>", "hex color such as #EF4444")
    .action(async (options: LabelCreateOptions) => {
      await runCreate(options);
    });
}
