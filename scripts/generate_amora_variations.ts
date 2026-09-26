/**
 * Generate two fresh variations of Amora's photos using AI image edit.
 * Preserves the cat's identity (orange tabby, fur pattern) but changes
 * pose/scene so the site has new content.
 *
 * Strategy:
 *  1. Read each source JPEG, base64-encode it.
 *  2. Call zai.images.generations.edit() with the data URL.
 *  3. Decode the response to PNG.
 *  4. Use sharp to convert PNG -> JPEG at high quality (90).
 *  5. Replace the files in /home/z/my-project/public/ so the site
 *     picks them up automatically without code changes.
 */
import ZAI from "z-ai-web-dev-sdk";
import { readFileSync, writeFileSync } from "fs";
import sharp from "sharp";

interface EditTask {
  name: string;
  source: string;
  prompt: string;
  size: "1344x768" | "1024x1024" | "864x1152" | "768x1344";
}

const TASKS: EditTask[] = [
  {
    name: "amora_main",
    source: "/home/z/my-project/assets/amora_main.jpeg",
    prompt:
      "Orange tabby cat sitting calmly in soft warm window light, looking directly at camera " +
      "with a gentle peaceful expression, cozy home interior with soft pink and cream tones in " +
      "the background, professional portrait photography, same individual cat as in the reference " +
      "image with identical orange fur pattern and coloration, warm emotional mood, sharp focus " +
      "on eyes, shallow depth of field, photorealistic, high resolution",
    size: "1344x768",
  },
  {
    name: "amora_secondary",
    source: "/home/z/my-project/assets/amora_secondary.jpeg",
    prompt:
      "Orange tabby cat curled up sleeping peacefully on a soft pastel pink fleece blanket, " +
      "same individual cat with identical orange fur pattern as the reference image, intimate " +
      "close-up shot, warm soft natural lighting, emotional tender mood, shallow depth of " +
      "field, photorealistic, high resolution",
    size: "1024x1024",
  },
];

async function editOne(task: EditTask, zai: Awaited<ReturnType<typeof ZAI.create>>) {
  console.log(`\n[${task.name}] Reading source: ${task.source}`);
  const buf = readFileSync(task.source);
  const b64 = buf.toString("base64");
  const dataUrl = `data:image/jpeg;base64,${b64}`;

  console.log(`[${task.name}] Calling image edit API (size ${task.size})...`);
  const t0 = Date.now();
  const response = await zai.images.generations.edit({
    prompt: task.prompt,
    images: [{ url: dataUrl }],
    size: task.size,
  });
  console.log(`[${task.name}] API responded in ${Date.now() - t0}ms`);

  const outB64 = response.data?.[0]?.base64;
  if (!outB64) throw new Error(`[${task.name}] No base64 in response`);

  const pngBuf = Buffer.from(outB64, "base64");
  const pngPath = `/home/z/my-project/assets/${task.name}_v2.png`;
  writeFileSync(pngPath, pngBuf);
  console.log(`[${task.name}] PNG saved: ${pngPath} (${pngBuf.length} bytes)`);

  // Convert PNG -> JPEG at quality 92 for smaller file size
  const jpegPath = `/home/z/my-project/public/${task.name}.jpeg`;
  await sharp(pngBuf, { density: 300 })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 92, progressive: true, mozjpeg: true })
    .toFile(jpegPath);
  console.log(`[${task.name}] JPEG saved: ${jpegPath}`);
  return { pngPath, jpegPath, pngSize: pngBuf.length };
}

async function main() {
  console.log("Initializing Z-AI SDK...");
  const zai = await ZAI.create();
  const results = [];
  for (const task of TASKS) {
    try {
      const r = await editOne(task, zai);
      results.push({ ok: true, ...r, name: task.name });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`[${task.name}] FAILED: ${msg}`);
      results.push({ ok: false, name: task.name, error: msg });
    }
  }
  console.log("\n=== Summary ===");
  console.table(results);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
