import { existsSync } from "node:fs";
import { writeSamples } from "./samples.mjs";

export default async () => {
  if (!existsSync(".samples/heavy.pdf")) await writeSamples(".samples");
};
