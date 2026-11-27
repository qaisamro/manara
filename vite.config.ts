import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

const target = process.env.MANARA_BACKEND_ORIGIN ?? "http://127.0.0.1:8000";

export default defineConfig({
  plugins: [
    tailwindcss(),
    {
      name: "manara-service-worker-version",
      apply: "build",
      closeBundle() {
        const html = readFileSync("dist/index.html");
        const file = "dist/sw.js";
        const script = readFileSync(file, "utf8");
        const digest = createHash("sha256").update(html).update(script).digest("hex");
        writeFileSync(file, script.replace("manara-shell-v3", "manara-shell-" + digest.slice(0, 12)));
      },
    },
  ],
  server: { host: "127.0.0.1", port: 5173, strictPort: true, proxy: { "/api": target } },
  preview: { port: 5173, strictPort: true, proxy: { "/api": target } },
});

