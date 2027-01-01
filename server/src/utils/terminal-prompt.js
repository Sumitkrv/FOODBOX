import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

// Asks questions in the terminal. Secret answers are not shown while they are typed.
export function createPrompt({ input = process.stdin, output = process.stdout } = {}) {
  let hidden = false;
  const visible = new Writable({
    write(chunk, encoding, done) {
      if (!hidden) output.write(chunk, encoding);
      done();
    },
  });
  const reader = createInterface({ input, output: visible, terminal: true });
  return {
    ask: async (question) => (await reader.question(`${question}: `)).trim(),
    async askSecret(question) {
      output.write(`${question}: `);
      hidden = true;
      try {
        return await reader.question("");
      } finally {
        hidden = false;
        output.write("\n");
      }
    },
    close: () => reader.close(),
  };
}
